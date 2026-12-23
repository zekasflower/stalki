import { createHash } from 'node:crypto'

/**
 * The lookups' go-between, online: what the proxy in vite.config.js is in
 * development (see src/api/twitter.js). The browser asks this for
 * /api/twitter/..., and this asks GetXAPI with the key, which is set in the
 * host's settings as GETXAPI_API_KEY and never reaches the browser.
 *
 * The search alone is asked of SocialData instead (GetXAPI's own turned
 * every search down), with its key, SOCIALDATA_API_KEY, kept the same way.
 *
 * vercel.json sends every /api/twitter/... address here, with the part after
 * it as `endpoint`.
 */
const API = 'https://api.getxapi.com/twitter'
const SEARCH_API = 'https://api.socialdata.tools/twitter'

/*
 * The cap. Every lookup costs, and the address is open to anyone, so each
 * visitor gets so many a minute and a day, and everyone together so many a
 * day. Past any of them the answer is a 429, which the app shows as "Too
 * many lookups" on the homepage and "Couldn't load" on a profile.
 */
const CAPS = [
  { who: 'visitor', seconds: 60, most: 30 },
  { who: 'visitor', seconds: 86_400, most: 400 },
  { who: 'everyone', seconds: 86_400, most: 5000 },
]

// Only what the app itself asks for (src/api/twitter.js), and only to read.
// Anything else would be someone else spending the key.
// Each with the parameters the app sends it: nothing else is passed on.
const ENDPOINTS = {
  'user/info': ['userName'],
  'user/tweets': ['userId', 'cursor'],
  'user/tweets_and_replies': ['userName', 'cursor'],
  'user/media': ['userName', 'cursor'],
  'tweet/replies': ['id', 'cursor'],
  'tweet/thread': ['id'],
  'tweet/detail': ['id'],
  'tweet/batch_detail': ['tweet_ids'],
}

// The same for what is asked of SocialData.
const SEARCH_ENDPOINTS = {
  search: ['query', 'type', 'cursor'],
}

// The most tweets asked for by id at once. The app asks for what one page of
// replies answers, about twenty; a longer list would be one counted lookup
// spending many.
const IDS_MOST = 100

/*
 * The counts live in an Upstash Redis store, asked over its REST API: a
 * function keeps nothing between one request and the next. The host sets the
 * store's address and token when the store is connected to the project,
 * under either pair of names. Without them (in a preview with no store, say)
 * there is no cap, and a store that can't be reached doesn't stop a lookup.
 */
const STORE_URL = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL
const STORE_TOKEN = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN

// The store answers in well under a second. One that hangs counts as one
// that can't be reached, rather than holding the lookup up.
const STORE_MS = 3000

/*
 * The service answers within a second or two, but now and then a request
 * from here never gets through to it: the connection hangs, and ten seconds
 * later the lookup has failed, for a profile that loads fine a moment after.
 * So a try gets this long, the answer's body included, and one that didn't
 * get through gets another on a new connection. An answer from the service
 * is passed on whatever it says: only silence is tried again.
 */
const TRY_MS = 8000
const TRIES = 2

let warned = false

/**
 * Counts this lookup against every cap, and says how many seconds to wait
 * if one is passed, or nothing if it may go ahead.
 *
 * Each count is a key named for its stretch of time, so it starts again by
 * itself when the next stretch does, and the store drops the old one. A
 * visitor is their address, kept only as a hash of it.
 */
async function overCap(request) {
  if (!STORE_URL || !STORE_TOKEN) {
    if (!warned) console.warn('[stalki] No store for the lookup cap is connected, so lookups are not capped.')
    warned = true
    return null
  }

  const address = String(request.headers['x-forwarded-for'] ?? request.headers['x-real-ip'] ?? '')
    .split(',')[0].trim() || 'unknown'
  const visitor = createHash('sha256').update(address).digest('hex').slice(0, 16)
  const now = Math.floor(Date.now() / 1000)

  const keys = CAPS.map(cap => (
    `stalki:cap:${cap.who === 'visitor' ? visitor : 'everyone'}:${cap.seconds}:${Math.floor(now / cap.seconds)}`
  ))

  try {
    const answer = await fetch(`${STORE_URL}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${STORE_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(keys.flatMap((key, index) => [
        ['INCR', key],
        ['EXPIRE', key, CAPS[index].seconds],
      ])),
      signal: AbortSignal.timeout(STORE_MS),
    })

    if (!answer.ok) throw new Error(`HTTP ${answer.status}`)

    const results = await answer.json()
    let wait = 0

    CAPS.forEach((cap, index) => {
      if (results[index * 2]?.result > cap.most) {
        wait = Math.max(wait, cap.seconds - (now % cap.seconds))
      }
    })

    return wait || null
  } catch (error) {
    console.warn(`[stalki] The lookup cap's store didn't answer (${error.message}), so this lookup wasn't counted.`)
    return null
  }
}

/**
 * Asks the service for `url`, a second time if the first didn't get through
 * (see TRIES). The answer comes back read: its status, type and text. Why a
 * try failed goes to the host's log, where nothing else says.
 */
async function ask(url, key, endpoint) {
  for (let attempt = 1; ; attempt++) {
    try {
      const answer = await fetch(url, {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(TRY_MS),
      })

      return {
        status: answer.status,
        type: answer.headers.get('content-type') ?? 'application/json',
        text: await answer.text(),
      }
    } catch (error) {
      const why = error?.cause?.code ?? error?.cause?.name ?? error?.name ?? 'unknown'
      console.warn(`[stalki] The lookup service didn't answer ${endpoint} (${why}), try ${attempt} of ${TRIES}.`)

      if (attempt === TRIES) throw error
    }
  }
}

export default async function handler(request, response) {
  if (request.method !== 'GET') {
    response.setHeader('Allow', 'GET')
    return response.status(405).json({ status: 'error', msg: 'Method not allowed.' })
  }

  // Browsers say when a request was set off by another website (an image or
  // a script on someone else's page), which would spend the visitor's lookups
  // and everyone's. The app's own are same-origin. A request that doesn't say
  // (an older browser) is let through. Turned down before it is counted.
  if (request.headers['sec-fetch-site'] === 'cross-site') {
    return response.status(403).json({ status: 'error', msg: 'Not from this site.' })
  }

  const { endpoint: given, ...query } = request.query
  const endpoint = [given].flat().filter(Boolean).join('/').replace(/^\/+|\/+$/g, '')

  // hasOwn, so that "constructor" and the like are not taken for endpoints.
  const searching = Object.hasOwn(SEARCH_ENDPOINTS, endpoint)

  if (!searching && !Object.hasOwn(ENDPOINTS, endpoint)) {
    return response.status(404).json({ status: 'error', msg: 'No such lookup.' })
  }

  // A parameter given twice counts once, as its first value: the app never
  // repeats one, and a second list of ids could otherwise pass the check below.
  const one = name => String([query[name]].flat()[0] ?? '')

  if (endpoint === 'tweet/batch_detail' && one('tweet_ids').split(',').length > IDS_MOST) {
    return response.status(400).json({ status: 'error', msg: 'Too many tweets asked for.' })
  }

  // As it was pasted into the host's settings: spaces, quotes or a "Bearer "
  // in front of it are not part of the key.
  const key = ((searching ? process.env.SOCIALDATA_API_KEY : process.env.GETXAPI_API_KEY) ?? '').trim().replace(/^Bearer\s+/i, '').replace(/^["']|["']$/g, '').trim()

  // Read by the app as the service turning our credentials down.
  if (!key) {
    return response.status(401).json({ status: 'error', msg: 'The lookup key is not set.' })
  }

  const wait = await overCap(request)

  // Read by the app as too many lookups.
  if (wait) {
    response.setHeader('Retry-After', String(wait))
    return response.status(429).json({ status: 'error', msg: 'Too many lookups.' })
  }

  const url = new URL(`${searching ? SEARCH_API : API}/${endpoint}`)

  for (const name of (searching ? SEARCH_ENDPOINTS : ENDPOINTS)[endpoint]) {
    if (query[name] != null) url.searchParams.set(name, one(name))
  }

  let answer

  try {
    answer = await ask(url, key, endpoint)
  } catch {
    return response.status(502).json({ status: 'error', msg: 'Could not reach the lookup service.' })
  }

  // Passed on as it came, status and all: the app reads both.
  response.status(answer.status)
  response.setHeader('Content-Type', answer.type)
  response.setHeader('Cache-Control', 'no-store')

  return response.send(answer.text)
}
