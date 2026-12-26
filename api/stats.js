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

// Accounts in a page: what is asked for, up to this many.
const PAGE = 50
const PAGE_MOST = 200

/** Runs `commands` on the store in one go and hands back their results. */
async function store(commands) {
  const answer = await fetch(`${STORE_URL}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${STORE_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(STORE_MS),
  })

  if (!answer.ok) throw new Error(`HTTP ${answer.status}`)

  return (await answer.json()).map(one => one?.result ?? null)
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

export default async function handler(request, response) {
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET')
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
