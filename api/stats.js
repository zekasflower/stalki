import { createHash, timingSafeEqual } from 'node:crypto'

/**
 * The stats, read back: which accounts were looked up, from where, on what
 * and when, as api/twitter.js writes them down (see STATS there). For the
 * stats app only (the stalki-stats repo): it sends the key set in the
 * host's settings as STATS_KEY, and without that key set nothing is handed
 * out at all.
 *
 *   /api/stats?list=recent      accounts, the last opened first
 *   /api/stats?list=top         accounts, the most opened first
 *   /api/stats?list=countries   countries, the most visits first
 *   /api/stats?list=cities      cities, the most visits first
 *   /api/stats?list=days        days, the latest first, each with its
 *                               visits, visitors and lookups; and the
 *                               visits of every hour of the day
 *   /api/stats?list=devices     what profiles were opened on: a kind of
 *                               device, with its browser and system
 *   /api/stats?list=sources     where visitors came from
 *   /api/stats?list=used        what was opened, and how many times
 *   /api/stats?list=misses      the lookups that came to nothing
 *
 * Accounts come a page at a time (`offset`, `limit`), each as its Targets
 * row would need it, with how many times it was opened and when last. The
 * rest come whole, the most first.
 *
 * A POST with the same key adds older numbers to the stats, from before
 * Stalki wrote these down (see `add` below). Each batch goes in once.
 */
const STATS = {
  recent: 'stalki:stats:recent',
  visits: 'stalki:stats:visits',
  profiles: 'stalki:stats:profiles',
  countries: 'stalki:stats:countries',
  hours: 'stalki:stats:hours',
  visitors: 'stalki:stats:visitors',
  cities: 'stalki:stats:cities',
  devices: 'stalki:stats:devices',
  sources: 'stalki:stats:sources',
  used: 'stalki:stats:used',
  misses: 'stalki:stats:misses',
}

// The cap's own count of everyone's lookups in a day (api/twitter.js keeps
// it), by the day's number: days since 1970, as the cap counts them.
const lookupsOf = day => `stalki:cap:everyone:86400:${day}`

// How many days back are read, and the most cities and sources handed out.
const DAYS_MOST = 90
const ROWS_MOST = 100

// The same store as the lookups', read with its read-only token where the
// host gives one.
const STORE_URL = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL
const STORE_TOKEN = process.env.KV_REST_API_READ_ONLY_TOKEN ?? process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN
const STORE_MS = 3000

// Adding numbers writes, so it takes the store's full token, and a batch is
// given longer.
const WRITE_TOKEN = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN
const WRITE_MS = 10_000
const BATCH_MOST = 1000

// Accounts in a page: what is asked for, up to this many.
const PAGE = 50
const PAGE_MOST = 200

/**
 * Runs `commands` on the store in one go and hands back their results. With
 * `write`, they go with the full token and as one transaction, so a dropped
 * connection can't leave half of them done.
 */
async function store(commands, { write = false } = {}) {
  const answer = await fetch(`${STORE_URL}/${write ? 'multi-exec' : 'pipeline'}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${write ? WRITE_TOKEN : STORE_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(write ? WRITE_MS : STORE_MS),
  })

  if (!answer.ok) throw new Error(`HTTP ${answer.status}`)

  const results = await answer.json()
  if (!Array.isArray(results) || results.some(one => one?.error)) throw new Error('a command failed')

  return results.map(one => one?.result ?? null)
}

/** True when `given` is the key, compared without saying how close it was. */
function rightKey(given, key) {
  const hash = text => createHash('sha256').update(text).digest()

  return timingSafeEqual(hash(given), hash(key))
}

/** A sorted set's answer, "member, score, member, score", as pairs. */
function pairs(flat) {
  const found = []

  for (let index = 0; index < (flat?.length ?? 0); index += 2) {
    found.push([String(flat[index]), Number(flat[index + 1])])
  }

  return found
}

/** A page of accounts, in the order of `by`: 'recent' or 'visits'. */
async function accounts(by, offset, limit) {
  const [ranked, total] = await store([
    ['ZREVRANGE', STATS[by], offset, offset + limit - 1, 'WITHSCORES'],
    ['ZCARD', STATS[by]],
  ])

  const page = pairs(ranked)
  if (!page.length) return { total: Number(total) || 0, accounts: [] }

  const handles = page.map(([handle]) => handle)
  const other = by === 'recent' ? 'visits' : 'recent'

  const [profiles, others] = await store([
    ['HMGET', STATS.profiles, ...handles],
    ['ZMSCORE', STATS[other], ...handles],
  ])

  return {
    total: Number(total) || 0,
    accounts: page.map(([handle, score], index) => {
      let profile = {}

      try {
        profile = JSON.parse(profiles?.[index] ?? '{}') ?? {}
      } catch {
        // Shown by its handle alone.
      }

      const otherScore = Number(others?.[index]) || 0

      return {
        handle: profile.handle || handle,
        name: profile.name || '',
        picture: profile.picture || '',
        banner: profile.banner || '',
        bio: profile.bio || '',
        visits: by === 'visits' ? score : otherScore,
        // When it was last opened, in seconds.
        last: by === 'recent' ? score : otherScore,
      }
    }),
  }
}

/** Every country visited from, the most visits first. */
async function countries() {
  const [ranked] = await store([['ZREVRANGE', STATS.countries, 0, -1, 'WITHSCORES']])
  const found = pairs(ranked).map(([code, visits]) => ({ code, visits }))

  return { total: found.reduce((sum, country) => sum + country.visits, 0), countries: found }
}

/** A hash's answer, "field, value, field, value", as pairs, the most first. */
const most = flat => pairs(flat).sort((one, other) => other[1] - one[1])

/** Every city visited from, the most visits first, up to ROWS_MOST. */
async function cities() {
  const [ranked] = await store([['ZREVRANGE', STATS.cities, 0, ROWS_MOST - 1, 'WITHSCORES']])

  return {
    cities: pairs(ranked).map(([place, visits]) => {
      const [code, ...city] = place.split('|')

      return { code, city: city.join('|'), visits }
    }),
  }
}

/**
 * The days, the latest first: the profiles opened, the visitors and the
 * lookups of each (a day is UTC's, as the cap's is). And `hours`: the
 * profiles opened in each hour of the day (UTC), all days together.
 *
 * A day is listed once a visit or a visitor is written down for it: the
 * lookups alone, which the cap counted before these were, are no row.
 */
async function days() {
  const today = Math.floor(Date.now() / 86_400_000)
  const numbers = Array.from({ length: DAYS_MOST }, (_, back) => today - back)

  const [opened, visitors, lookups] = await store([
    ['HGETALL', STATS.hours],
    ['HGETALL', STATS.visitors],
    ['MGET', ...numbers.map(lookupsOf)],
  ])

  const found = new Map()
  const day = name => found.get(name) ?? found.set(name, { day: name, visits: 0, visitors: 0, lookups: 0 }).get(name)
  const hours = Array.from({ length: 24 }, () => 0)

  for (const [hour, visits] of pairs(opened)) {
    const at = /^(\d{4}-\d{2}-\d{2})T(\d{2})$/.exec(hour)
    if (!at || !(visits > 0)) continue

    day(at[1]).visits += visits
    hours[Number(at[2]) % 24] += visits
  }

  for (const [name, count] of pairs(visitors)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(name) && count > 0) day(name).visitors = count
  }

  numbers.forEach((number, index) => {
    const count = Number(lookups?.[index]) || 0
    if (count > 0) day(new Date(number * 86_400_000).toISOString().slice(0, 10)).lookups = count
  })

  return {
    days: [...found.values()]
      .filter(one => one.visits > 0 || one.visitors > 0)
      .sort((one, other) => (one.day < other.day ? 1 : -1))
      .slice(0, DAYS_MOST),
    hours,
  }
}

/**
 * What profiles were opened on, the most first: each kind of device with its
 * browser and system, as they are written down ("phone|Chrome|Android").
 */
async function devices() {
  const [counted] = await store([['HGETALL', STATS.devices]])

  return {
    devices: most(counted).filter(([, visits]) => visits > 0).map(([name, visits]) => {
      const [kind = '', browser = '', system = ''] = name.split('|')

      return { kind, browser, system, visits }
    }),
  }
}

/** Where visitors came from, the most first, up to ROWS_MOST: a site's name, or "direct". */
async function sources() {
  const [ranked] = await store([['ZREVRANGE', STATS.sources, 0, ROWS_MOST - 1, 'WITHSCORES']])

  return { sources: pairs(ranked).map(([from, visits]) => ({ from, visits })) }
}

/** What a hash of counts holds under `key`, the most first: each `name` and how many `times`. */
async function counts(key) {
  const [counted] = await store([['HGETALL', key]])

  return most(counted).filter(([, times]) => times > 0).map(([name, times]) => ({ name, times }))
}

/**
 * Adds a batch of older numbers, each to what is counted already:
 *
 *   { id,
 *     hours:    [{ hour: '2026-12-25T14', visits }],   profiles opened, UTC
 *     visitors: [{ day: '2026-12-25', visitors }],
 *     devices:  [{ name: 'phone|Chrome|Android', visits }],
 *     sources:  [{ from: 't.co', visits }],             or 'direct'
 *     used:     [{ name: 'tweet', times }],
 *     kept:     ['2026-12-25'] }
 *
 * written as api/twitter.js writes them. `kept` are days whose count of
 * lookups, the cap's own, is to be kept as the later days' are, where it
 * was about to be dropped; the answer says how many still had one. A batch is known by its `id` and
 * goes in once: sent again, it is turned down, so no number is counted
 * twice.
 */
async function add(batch) {
  const id = String(batch?.id ?? '')
  const whole = value => Number.isInteger(value) && value > 0 && value <= 1_000_000
  const rows = name => [batch?.[name] ?? []].flat()

  // A day, or an hour of one, that the calendar has.
  const day = text => /^\d{4}-\d{2}-\d{2}$/.test(text ?? '') && !Number.isNaN(Date.parse(`${text}T00:00:00Z`))
  const hour = text => /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3])$/.test(text ?? '') && day(text.slice(0, 10))

  const hours = rows('hours')
  const visitors = rows('visitors')
  const devices = rows('devices')
  const sources = rows('sources')
  const used = rows('used')
  const kept = rows('kept')
  const count = hours.length + visitors.length + devices.length + sources.length + used.length + kept.length

  const fine = /^[\w-]{1,48}$/.test(id)
    && count > 0
    && count <= BATCH_MOST
    && hours.every(one => hour(one?.hour) && whole(one.visits))
    && visitors.every(one => day(one?.day) && whole(one.visitors))
    && devices.every(one => /^(phone|tablet|desktop|bot)\|[A-Za-z ]{1,24}\|[A-Za-z ]{1,24}$/.test(one?.name ?? '') && whole(one.visits))
    && sources.every(one => (one?.from === 'direct' || /^(?=.*\.)[a-z0-9][a-z0-9.-]{0,60}[a-z0-9]$/.test(one?.from ?? '')) && whole(one.visits))
    && used.every(one => ['media', 'replies', 'tweet', 'search', 'dates', 'oldest', 'popular'].includes(one?.name) && whole(one.times))
    && kept.every(one => day(one))

  if (!fine) return { status: 400, body: { status: 'error', msg: 'Not a batch.' } }

  const [fresh] = await store([['SET', `stalki:stats:added:${id}`, '1', 'NX']], { write: true })

  if (!fresh) return { status: 409, body: { status: 'error', msg: 'This batch is in already.' } }

  // If this fails the batch stays marked as in: whether it reached the store
  // can't be told from here, and counting it twice is worse than a look at
  // the numbers before sending it again under another id.
  const done = await store([
    ...hours.map(one => ['HINCRBY', STATS.hours, one.hour, one.visits]),
    ...visitors.map(one => ['HINCRBY', STATS.visitors, one.day, one.visitors]),
    ...devices.map(one => ['HINCRBY', STATS.devices, one.name, one.visits]),
    ...sources.map(one => ['ZINCRBY', STATS.sources, one.visits, one.from]),
    ...used.map(one => ['HINCRBY', STATS.used, one.name, one.times]),
    // As long as api/twitter.js keeps a day's count (LOOKUPS_KEPT there).
    ...kept.map(one => ['EXPIRE', lookupsOf(Date.parse(`${one}T00:00:00Z`) / 86_400_000), 400 * 86_400]),
  ], { write: true })

  return {
    status: 200,
    body: {
      hours: hours.length,
      visitors: visitors.length,
      devices: devices.length,
      sources: sources.length,
      used: used.length,
      kept: done.slice(done.length - kept.length).filter(Boolean).length,
    },
  }
}

export default async function handler(request, response) {
  if (request.method !== 'GET' && request.method !== 'POST') {
    response.setHeader('Allow', 'GET, POST')
    return response.status(405).json({ status: 'error', msg: 'Method not allowed.' })
  }

  response.setHeader('Cache-Control', 'no-store')

  const key = (process.env.STATS_KEY ?? '').trim()
  const given = String(request.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim()

  // The same answer with no key set here, none sent, or the wrong one.
  if (!key || !given || !rightKey(given, key)) {
    return response.status(401).json({ status: 'error', msg: 'Not for you.' })
  }

  if (!STORE_URL || !STORE_TOKEN) {
    return response.status(503).json({ status: 'error', msg: 'No store is connected.' })
  }

  if (request.method === 'POST') {
    if (!WRITE_TOKEN) return response.status(503).json({ status: 'error', msg: 'No store is connected.' })

    try {
      const { status, body } = await add(request.body)
      return response.status(status).json(body)
    } catch (error) {
      console.warn(`[stalki] The stats' store didn't take the batch (${error.message}).`)
      return response.status(502).json({ status: 'error', msg: 'Could not reach the store.' })
    }
  }

  const one = name => String([request.query[name]].flat()[0] ?? '')
  const list = one('list') || 'recent'

  const offset = Math.max(0, Math.floor(Number(one('offset'))) || 0)
  const limit = Math.min(PAGE_MOST, Math.max(1, Math.floor(Number(one('limit'))) || PAGE))

  try {
    if (list === 'recent') return response.status(200).json(await accounts('recent', offset, limit))
    if (list === 'top') return response.status(200).json(await accounts('visits', offset, limit))
    if (list === 'countries') return response.status(200).json(await countries())
    if (list === 'cities') return response.status(200).json(await cities())
    if (list === 'days') return response.status(200).json(await days())
    if (list === 'devices') return response.status(200).json(await devices())
    if (list === 'sources') return response.status(200).json(await sources())
    if (list === 'used') return response.status(200).json({ used: await counts(STATS.used) })
    if (list === 'misses') return response.status(200).json({ misses: await counts(STATS.misses) })
  } catch (error) {
    console.warn(`[stalki] The stats' store didn't answer (${error.message}).`)
    return response.status(502).json({ status: 'error', msg: 'Could not reach the store.' })
  }

  return response.status(404).json({ status: 'error', msg: 'No such list.' })
}
