import { createHash, timingSafeEqual } from 'node:crypto'

/**
 * The stats, read back: which accounts were looked up, and from where, as
 * api/twitter.js writes them down (see STATS there). For the stats app only
 * (the stalki-stats repo): it sends the key set in the host's settings as
 * STATS_KEY, and without that key set nothing is handed out at all.
 *
 *   /api/stats?list=recent      accounts, the last opened first
 *   /api/stats?list=top         accounts, the most opened first
 *   /api/stats?list=countries   countries, the most visits first
 *
 * Accounts come a page at a time (`offset`, `limit`), each as its Targets
 * row would need it, with how many times it was opened and when last.
 *
 * A POST with the same key adds older numbers to the stats, from before
 * Stalki wrote any down (see `add` below). Each batch goes in once.
 */
const STATS = {
  recent: 'stalki:stats:recent',
  visits: 'stalki:stats:visits',
  profiles: 'stalki:stats:profiles',
  countries: 'stalki:stats:countries',
}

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

/**
 * Adds a batch of older numbers: `{ id, accounts: [{ handle, visits, last,
 * shown }], countries: [{ code, visits }] }`. Visits are added to what is
 * counted already, `last` (seconds) only stands where nothing later is known,
 * and `shown` is the handle as it was written, for an account with no row
 * yet. Accounts found adult stay out, as they do when Stalki counts.
 *
 * A batch is known by its `id` and goes in once: sent again, it is turned
 * down, so no number is counted twice.
 */
async function add(batch) {
  const id = String(batch?.id ?? '')
  const whole = value => Number.isInteger(value) && value > 0 && value <= 1_000_000
  // A time in seconds, not after now. None is fine.
  const when = value => value === undefined || (Number.isInteger(value) && value > 0 && value <= Date.now() / 1000)

  const accounts = [batch?.accounts ?? []].flat()
  const countries = [batch?.countries ?? []].flat()

  const fine = /^[\w-]{1,48}$/.test(id)
    && accounts.length + countries.length > 0
    && accounts.length <= BATCH_MOST
    && countries.length <= BATCH_MOST
    && accounts.every(one => /^\w{1,15}$/.test(one?.handle ?? '') && whole(one.visits) && when(one.last))
    && countries.every(one => /^[A-Z]{2}$/.test(one?.code ?? '') && whole(one.visits))

  if (!fine) return { status: 400, body: { status: 'error', msg: 'Not a batch.' } }

  const mark = `stalki:stats:added:${id}`
  const handles = accounts.map(one => one.handle.toLowerCase())

  const [fresh, ...adult] = await store([
    ['SET', mark, '1', 'NX'],
    ...handles.map(handle => ['GET', `stalki:adult:name:${handle}`]),
  ], { write: true })

  if (!fresh) return { status: 409, body: { status: 'error', msg: 'This batch is in already.' } }

  const kept = accounts.filter((one, index) => !adult[index])

  // If this fails the batch stays marked as in: whether it reached the store
  // can't be told from here, and counting it twice is worse than a look at
  // the numbers before sending it again under another id.
  await store([
    ...kept.flatMap((one) => {
      const handle = one.handle.toLowerCase()
      const shown = String(one.shown ?? '')

      return [
        ['ZINCRBY', STATS.visits, one.visits, handle],
        ...(one.last ? [['ZADD', STATS.recent, 'GT', one.last, handle]] : []),
        ...(shown.toLowerCase() === handle ? [['HSETNX', STATS.profiles, handle, JSON.stringify({ handle: shown })]] : []),
      ]
    }),
    ...countries.map(one => ['ZINCRBY', STATS.countries, one.visits, one.code]),
  ], { write: true })

  return { status: 200, body: { accounts: kept.length, left_out: accounts.length - kept.length, countries: countries.length } }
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
  } catch (error) {
    console.warn(`[stalki] The stats' store didn't answer (${error.message}).`)
    return response.status(502).json({ status: 'error', msg: 'Could not reach the store.' })
  }

  return response.status(404).json({ status: 'error', msg: 'No such list.' })
}
