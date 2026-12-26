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
  } catch (error) {
    console.warn(`[stalki] The stats' store didn't answer (${error.message}).`)
    return response.status(502).json({ status: 'error', msg: 'Could not reach the store.' })
  }

  return response.status(404).json({ status: 'error', msg: 'No such list.' })
}
