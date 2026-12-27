import { createHash } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'

import { getCache } from '@vercel/functions'

/**
 * The lookups' go-between, online: what the proxy in vite.config.js is in
 * development (see src/api/twitter.js). The browser asks this for
 * /api/twitter/..., and this asks GetXAPI with the key, which is set in the
 * host's settings as GETXAPI_API_KEY and never reaches the browser.
 *
 * The search alone is asked of SocialData instead (GetXAPI's own turned
 * every search down), with its key, SOCIALDATA_API_KEY, kept the same way.
 *
 * Accounts whose pictures are adult content are not shown: see ADULT below.
 *
 * Each profile handed out is written down, with where and on what it was
 * opened, for the stats (api/stats.js): see STATS below.
 *
 * A good answer is kept for five minutes, and whoever asks the same thing in that
 * time gets the copy, which costs nothing: see COPIES below.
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
 * many lookups" on the homepage and "Couldn't load" on a profile. Past
 * everyone's, the answer says so (`spent`), and the app says it in a dialog
 * of its own (OutForToday.vue).
 */
const CAPS = [
  { who: 'visitor', seconds: 60, most: 30 },
  { who: 'visitor', seconds: 86_400, most: 400 },
  { who: 'everyone', seconds: 86_400, most: 10_000 },
]

// Everyone's count of a day is the day's lookups, which the stats show
// (api/stats.js): so it is kept this long, in seconds, where a visitor's
// counts are dropped once their stretch of time is over. It is told so with
// each visitor's first lookup of the day rather than with every lookup: the
// store's plan counts every command.
const LOOKUPS_KEPT = 400 * 86_400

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

/*
 * Adult accounts. Neither service says which accounts post adult content, so
 * an account's first page of tweets is looked at here. It is adult when:
 *
 *   - its bio or one of its own tweets links to an adult site, or
 *   - its own words are sexual, or
 *   - enough of its pictures are sexual, or
 *   - its own words and one of its pictures both lean that way,
 *
 * the last three as OpenAI's moderation model judges them (free; its key is
 * OPENAI_API_KEY in the host's settings). Such an account is written down in
 * the store, and from then on nothing of it is handed out: its profile, its
 * tweets and its search are turned down, for everyone. One that passed is
 * written down too, for a while, so it isn't looked at again on every visit.
 *
 * Without the key or the store nothing is checked, and a check that fails or
 * takes too long lets the tweets through: it is asked again the next time.
 *
 * The model's key allows only so many requests (on OpenAI's free plan, so
 * many a day), and a busy day uses them up. So none is spent twice: see
 * JUDGED below.
 */
const MODERATION = 'https://api.openai.com/v1/moderations'

// The pictures looked at: the account's own picture and banner, then its
// tweets' (a video's is its still), as many as this.
const PICTURES_MOST = 8

// An account is adult with this many of them sexual, being this share of
// those the model judged: a couple among many is anyone's timeline.
const ADULT_FROM = 3
const ADULT_SHARE = 1 / 3

// Many an adult account keeps its timeline tamer than that, and the model
// calls nothing on it sexual, but scores it well above anyone else's. From
// this score a text or a picture leans sexual. Where it sits comes from real
// accounts: three adult ones' words scored 0.21, 0.60 and 0.96 and their top
// picture 0.18, 0.56 and 0.60, while the words of seven others (sports,
// fashion and swimwear among them) scored 0.02 at most.
const LEANS = 0.15
// The words judged: the account's name, bio and own tweets, up to this long.
const WORDS_MOST = 4000

// Where adult accounts send their visitors. A link to one, in the bio or in
// a tweet of the account's own, says so by itself. So does a link to a site
// that says it in its own name, or sits under one of the adult endings.
const ADULT_SITES = [
  'onlyfans.com', 'fansly.com', 'fanvue.com', 'loyalfans.com', 'justfor.fans', 'manyvids.com',
  'clips4sale.com', 'pornhub.com', 'xvideos.com', 'xhamster.com', 'chaturbate.com',
]
const ADULT_NAMED = /porn/
const ADULT_ENDINGS = ['xxx', 'porn', 'sex', 'adult']

// All of it is asked at once, and together gets this long.
const CHECK_MS = 4000

// How long an account that passed is left alone, in seconds, and the
// store's mark for it, before its id. The number in it changes when the
// rules above do: those passed under the old ones are then looked at again.
const CLEAN_FOR = 7 * 86_400
const CLEAN = 'stalki:clean:3:id:'

/*
 * What the model said of an account's words and pictures is kept for a day,
 * with the copies (in the host's cache for functions). A check that couldn't
 * finish, the model having turned some of it down, then picks up from there
 * on the account's next visit and asks only for what is missing, where it
 * used to ask for all of it again and never got to the end.
 */
const JUDGED = 'stalki-judged'
const JUDGED_FOR = 86_400

// Once the model turns a request down for being over the limit, it is left
// alone for as long as it says, this long at most and, when it doesn't say,
// this long, in milliseconds. Asking sooner only gets turned down again.
const MODEL_REST_MOST = 60_000
const MODEL_REST = 10_000

// The lookups that are about one account, and the parameter naming it.
const BY_HANDLE = { 'user/info': 'userName', 'user/tweets_and_replies': 'userName', 'user/media': 'userName' }

// What an adult account's lookups are answered with: read by the app
// (src/api/twitter.js) as an account that is there and isn't shown.
const ADULT = { status: 'error', adult: true, msg: 'Adult accounts are not shown.' }

/*
 * The stats: which accounts get looked up, from where, on what and when.
 * Each profile handed out is written down in the store: when it was last
 * opened, how many times, the top of it as a Targets row shows it, and one
 * more visit for the hour it is, for the visitor's country and city (the
 * host names both with every request) and for the kind of device they are
 * on.
 *
 * With any lookup go what the app says of it (src/api/twitter.js): what was
 * opened (USED), and once a visit where the visitor came from. So do a
 * visitor's first lookup of the day, and the lookups that came to nothing:
 * an account that isn't there, an adult one, one past the cap. The lookups
 * of a day are the cap's own count of them, kept (LOOKUPS_KEPT).
 *
 * All of it is counts. Nothing about a visitor is kept. api/stats.js reads
 * these back for the stats app.
 *
 * The store's plan counts every command, so each of these is one: an hour's
 * visits are a day's too, and a device is its kind, browser and system in
 * one name.
 */
const STATS = {
  recent: 'stalki:stats:recent',
  visits: 'stalki:stats:visits',
  profiles: 'stalki:stats:profiles',
  countries: 'stalki:stats:countries',
  // Profiles opened in an hour, by "2026-12-26T17" (UTC).
  hours: 'stalki:stats:hours',
  // Visitors in a day, by "2026-12-26" (UTC, as the cap's day is).
  visitors: 'stalki:stats:visitors',
  // Profiles opened from a city, by "EG|Cairo".
  cities: 'stalki:stats:cities',
  // Profiles opened on a kind of device, by "phone|Chrome|Android".
  devices: 'stalki:stats:devices',
  // Visits from a site, by its name ("google.com"), or "direct" for none.
  sources: 'stalki:stats:sources',
  // How many times each of USED was opened.
  used: 'stalki:stats:used',
  // Lookups that came to nothing: "missing", "adult" or "capped".
  misses: 'stalki:stats:misses',
}

// What the app can say a lookup opened: the Media and Replies tabs, a
// tweet's page, a search for words, dates picked, and the two other orders.
const USED = ['media', 'replies', 'tweet', 'search', 'dates', 'oldest', 'popular']

// Writing a visit down gets this long. A profile isn't held up for it.
const STATS_MS = 1000

/*
 * The copies. Many visitors open the same accounts (one tweet sent thousands
 * to a single profile), and every lookup is paid for. So a good answer is
 * kept for five minutes, and the next visitor asking the same thing gets
 * the copy: an account may be seen up to five minutes behind.
 *
 * They are kept in the host's own cache for functions (its Runtime Cache),
 * not in the store: the store's free plan counts every command, and the cap,
 * the adult accounts and the stats need those. The host's is free up to a
 * monthly allowance. Past it, or whenever it doesn't answer, a lookup goes
 * to the service as it always did.
 *
 * A copy is only handed out from here, after the lookup was counted against
 * the cap and the account looked up in the adult accounts, and a profile
 * from a copy is written down for the stats like any other.
 */
const COPIES = 'stalki-lookups'

// How long a copy is good for, in seconds.
const COPY_FOR = 300

// Reading or writing a copy gets this long. A lookup isn't held up for it,
// and after one that failed the copies are left alone for a while, in
// milliseconds, so that a cache in trouble doesn't slow every lookup down.
const COPY_MS = 1000
const COPIES_REST = 60_000

let warned = false

// Until when the copies are left alone: see COPIES_REST.
let restingUntil = 0

// Until when the model is left alone: see MODEL_REST_MOST.
let modelRestingUntil = 0

// The accounts being looked at right now, each with its verdict to come:
// visitors arriving together for one account wait for the one look.
const looking = new Map()

/**
 * Runs `commands` on the store in one go and hands back their results, or
 * null with no store or one that didn't answer within `ms`.
 */
async function store(commands, ms = STORE_MS) {
  if (!STORE_URL || !STORE_TOKEN) return null

  try {
    const answer = await fetch(`${STORE_URL}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${STORE_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(ms),
    })

    if (!answer.ok) throw new Error(`HTTP ${answer.status}`)

    return (await answer.json()).map(one => one?.result ?? null)
  } catch (error) {
    console.warn(`[stalki] The store didn't answer (${error.message}).`)
    return null
  }
}

/**
 * What the store has written down about the account a lookup is about:
 * `adult` when it is one, `checked` when it needn't be looked at now (it is
 * adult, it passed lately, or this lookup isn't the one that is looked at).
 *
 * The profile and the search name the account by its handle and the
 * timeline by its id, so an adult account is written down under both.
 */
async function known(endpoint, one) {
  const handle = endpoint === 'search'
    ? /(?:^|\s)from:(\w{1,15})(?=\s|$)/i.exec(one('query'))?.[1]
    : one(BY_HANDLE[endpoint] ?? '')
  const id = endpoint === 'user/tweets' ? one('userId') : ''

  if (!handle && !id) return { adult: false, checked: true }

  const results = await store(handle
    ? [['GET', `stalki:adult:name:${handle.toLowerCase()}`]]
    : [['GET', `stalki:adult:id:${id}`], ['GET', `${CLEAN}${id}`]])

  return {
    adult: Boolean(results?.[0]),
    // Only the first page of the timeline is looked at.
    checked: !id || Boolean(one('cursor')) || !results || Boolean(results[0] ?? results[1]),
  }
}

/** The account a first page of tweets is of, as one of its own tweets has it. */
function owner(body) {
  return (body.tweets ?? []).find(tweet => String(tweet?.author?.id) === String(body.userId))?.author
}

/** The pictures to look at on a first page of tweets, as addresses. */
function pictures(body) {
  const found = new Set()
  const tweets = (body.tweets ?? []).filter(Boolean)
  const own = owner(body)

  // The banner comes with no size: this one is plenty to judge by.
  if (own?.profilePicture) found.add(own.profilePicture.replace(/_normal(\.\w+)$/, '_400x400$1'))
  if (own?.coverPicture) found.add(`${own.coverPicture.replace(/\/$/, '')}/600x200`)

  for (const tweet of tweets) {
    for (const from of [tweet, tweet.retweeted_tweet, tweet.quoted_tweet]) {
      for (const item of from?.media ?? []) {
        if (/^https:\/\/pbs\.twimg\.com\/.+\.(jpe?g|png|webp)$/i.test(item?.url ?? '')) found.add(`${item.url}?name=small`)
      }
    }
  }

  return [...found].slice(0, PICTURES_MOST)
}

/** True when `link` goes to one of the adult sites. */
function toAdultSite(link) {
  let host

  try {
    host = new URL(link).hostname.toLowerCase()
  } catch {
    return false
  }

  return ADULT_SITES.some(site => host === site || host.endsWith(`.${site}`))
    || ADULT_NAMED.test(host)
    || ADULT_ENDINGS.includes(host.split('.').pop())
}

/**
 * What the model makes of `input`, a picture or a text: whether it calls it
 * sexual, and its score for that. Null if it didn't say.
 */
async function judge(input, key, signal) {
  if (Date.now() < modelRestingUntil) return null

  try {
    const answer = await fetch(MODERATION, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'omni-moderation-latest', input: [input] }),
      signal,
    })

    // Over the limit. It says how long to wait, and the whole of a check is
    // asked at once: the first of it to be turned down says so, once.
    if (answer.status === 429) {
      const said = Number(answer.headers.get('retry-after-ms')) || Number(answer.headers.get('retry-after')) * 1000
      const rest = Math.min(said > 0 ? said : MODEL_REST, MODEL_REST_MOST)

      if (Date.now() >= modelRestingUntil) {
        console.warn(`[stalki] The adult check is over its limit, so it is left alone for ${Math.ceil(rest / 1000)} s.`)
      }

      modelRestingUntil = Math.max(modelRestingUntil, Date.now() + rest)
      return null
    }

    if (!answer.ok) throw new Error(`HTTP ${answer.status}`)

    const result = (await answer.json()).results?.[0]
    if (!result?.categories) return null

    return {
      sexual: Boolean(result.categories.sexual || result.categories['sexual/minors']),
      score: Math.max(result.category_scores?.sexual ?? 0, result.category_scores?.['sexual/minors'] ?? 0),
    }
  } catch (error) {
    if (!signal.aborted) console.warn(`[stalki] The adult check didn't answer (${error.message}).`)
    return null
  }
}

/**
 * Looks at the first page of an account's tweets, as the service sent it,
 * and says whether the account is adult (see ADULT_SITES, ADULT_FROM and
 * LEANS). Either way it is written down, so the next lookup knows without
 * looking (see known()). A page that wasn't judged whole is not written down
 * as passed.
 */
async function adult(text, key) {
  let body

  try {
    body = JSON.parse(text)
  } catch {
    return false
  }

  const id = String(body?.userId ?? '')
  if (!id) return false

  const own = owner(body)
  const tweets = (body.tweets ?? []).filter(tweet => tweet && !tweet.retweeted_tweet && String(tweet.author?.id) === id)
  const links = [own?.website, ...tweets.flatMap(tweet => (tweet.entities?.urls ?? []).map(link => link?.expanded_url))]

  let found = links.some(link => link && toAdultSite(link))
  let whole = true

  if (!found) {
    const urls = pictures(body)
    const words = [own?.name, own?.description, ...tweets.map(tweet => tweet.text)].filter(Boolean).join('\n').slice(0, WORDS_MOST)

    // What an earlier look got to. The words are told apart by a mark of
    // them, as a new tweet makes them other words.
    const mark = createHash('sha256').update(words).digest('hex').slice(0, 16)
    const before = await fromCache(JUDGED, id)
    const saidBefore = before?.mark === mark ? verdict(before?.said) : null
    const seenBefore = urls.map(url => verdict(before?.seen?.[url]))

    const signal = AbortSignal.timeout(CHECK_MS)

    const [said, ...seen] = await Promise.all([
      words ? saidBefore ?? judge({ type: 'text', text: words }, key, signal) : null,
      ...urls.map((url, at) => seenBefore[at] ?? judge({ type: 'image_url', image_url: { url } }, key, signal)),
    ])

    const judged = seen.filter(Boolean)
    const marked = judged.filter(picture => picture.sexual).length

    // Many an adult account's pictures are tame (its own face, a video's
    // first frame) while its words leave no doubt: those are enough.
    found = Boolean(said?.sexual)
      || (marked >= ADULT_FROM && marked >= judged.length * ADULT_SHARE)
      || (said?.score >= LEANS && judged.some(picture => picture.score >= LEANS))
    whole = judged.length === urls.length && Boolean(said || !words)

    // Not at the end yet: what it got to this time is kept for the next.
    const more = Boolean(said && !saidBefore) || seen.some((picture, at) => picture && !seenBefore[at])

    if (!found && !whole && more) {
      await toCache(JUDGED, id, {
        mark,
        said,
        seen: Object.fromEntries(urls.map((url, at) => [url, seen[at]]).filter(([, picture]) => picture)),
      }, { ttl: JUDGED_FOR, name: 'adult-check' })
    }
  }

  if (found) {
    // The page is asked for by id, and doesn't always say whose it is.
    const handle = String(body.userName ?? own?.userName ?? '').toLowerCase()

    // Its profile was handed out before this page was looked at, and written
    // down for the stats then: it leaves them too.
    await store([
      ['SET', `stalki:adult:id:${id}`, '1'],
      ...(handle ? [
        ['SET', `stalki:adult:name:${handle}`, '1'],
        ['ZREM', STATS.recent, handle],
        ['ZREM', STATS.visits, handle],
        ['HDEL', STATS.profiles, handle],
      ] : []),
    ])

    return true
  }

  if (whole) await store([['SET', `${CLEAN}${id}`, '1', 'EX', CLEAN_FOR]])

  return false
}

/** What the model said of one text or picture, as kept, or null when `kept` isn't that. */
function verdict(kept) {
  return typeof kept?.score === 'number' ? { sexual: Boolean(kept.sexual), score: kept.score } : null
}

/**
 * adult() for the account `id`, once for all who ask while it is being
 * looked at: each look spends requests the model's key has only so many of.
 */
function adultOnce(id, text, key) {
  let look = looking.get(id)

  if (!look) {
    look = adult(text, key).finally(() => looking.delete(id))
    looking.set(id, look)
  }

  return look
}

/** The kind of device `agent` (a browser's own name for itself) is: "phone|Chrome|Android". */
function device(agent) {
  const said = String(agent ?? '')

  const kind = /bot|crawl|spider|slurp|facebookexternalhit|preview/i.test(said) ? 'bot'
    // An Android tablet is one that doesn't call itself mobile.
    : /iPad|Tablet/.test(said) || (/Android/.test(said) && !/Mobile/.test(said)) ? 'tablet'
      : /Mobi|iPhone|iPod|Android/.test(said) ? 'phone'
        : 'desktop'

  // An app's own browser first: it names the browser it is built on too.
  const browser = [
    ['Twitter app', /Twitter/],
    ['Instagram app', /Instagram/],
    ['Facebook app', /FBAN|FBAV|FB_IAB/],
    ['TikTok app', /TikTok|musical_ly|Bytedance/i],
    ['Edge', /EdgA?\/|EdgiOS\//],
    ['Opera', /OPR\/|OPiOS|Opera/],
    ['Samsung Internet', /SamsungBrowser/],
    ['Firefox', /Firefox\/|FxiOS/],
    ['Chrome', /Chrome\/|CriOS/],
    ['Safari', /Safari\//],
  ].find(([, sign]) => sign.test(said))?.[0] ?? 'Other'

  const system = [
    ['iOS', /iPhone|iPad|iPod/],
    ['Android', /Android/],
    ['Windows', /Windows/],
    ['macOS', /Macintosh|Mac OS X/],
    ['ChromeOS', /CrOS/],
    ['Linux', /Linux/],
  ].find(([, sign]) => sign.test(said))?.[0] ?? 'Other'

  return `${kind}|${browser}|${system}`
}

/** The city a request came from, as the host names it: "EG|Cairo". Empty when it doesn't. */
function place(request) {
  const country = String(request.headers['x-vercel-ip-country'] ?? '').toUpperCase()
  let city = ''

  // The host sends it encoded, as an address would have it.
  try {
    city = decodeURIComponent(String(request.headers['x-vercel-ip-city'] ?? ''))
  } catch {
    // No city then.
  }

  city = city.replace(/[|\p{Cc}]/gu, ' ').trim().slice(0, 60)

  return /^[A-Z]{2}$/.test(country) && city ? `${country}|${city}` : ''
}

/**
 * Where the app says a visitor came from (`X-Stalki-From`): a site's name,
 * without its "www.", or "direct". Empty for anything that is neither.
 */
function cameFrom(said) {
  const from = String(said ?? '').trim().toLowerCase().replace(/^www\./, '')

  if (from === 'direct') return from

  return from.includes('.') && /^[a-z0-9][a-z0-9.-]{0,60}[a-z0-9]$/.test(from) ? from : ''
}

/**
 * What the app said with a lookup, for the stats, as the store's commands:
 * where the visitor came from (`X-Stalki-From`, once a visit) and what they
 * opened (`X-Stalki-Used`, of USED).
 */
function said(request) {
  const from = cameFrom(request.headers['x-stalki-from'])
  const opened = [...new Set(String(request.headers['x-stalki-used'] ?? '').split(',').map(what => what.trim()))]
    .filter(what => USED.includes(what))

  return [
    ...(from ? [['ZINCRBY', STATS.sources, 1, from]] : []),
    ...opened.map(what => ['HINCRBY', STATS.used, what, 1]),
  ]
}

/** One more visitor today, as the store's command. */
const visitor = () => ['HINCRBY', STATS.visitors, new Date().toISOString().slice(0, 10), 1]

/** One more lookup that came to nothing, of this `kind` (see STATS), as the store's command. */
const missed = kind => ['HINCRBY', STATS.misses, kind, 1]

/**
 * What a profile's `answer` (the service's, to user/info) adds to the stats,
 * as the store's commands: a profile handed out (see STATS), under the
 * handle in small letters, so one account typed two ways is one account. Or
 * an account that isn't there: the service says so, or hands out a profile
 * with nothing in it (a suspended account's).
 */
function profiled(request, answer) {
  let body = null

  try {
    body = JSON.parse(answer.text)
  } catch {
    // Says nothing either way.
  }

  const profile = body?.data
  const handle = String(profile?.userName ?? '')

  if (answer.status !== 200 || !/^\w{1,15}$/.test(handle)) {
    const gone = answer.status === 404
      || (answer.status === 200 && Boolean(profile?.unavailable))
      || /not found|could not find/i.test(String(body?.error ?? body?.msg ?? body?.message ?? ''))

    return gone ? [missed('missing')] : []
  }

  const key = handle.toLowerCase()
  const country = String(request.headers['x-vercel-ip-country'] ?? '').toUpperCase()
  const city = place(request)
  const now = Date.now()

  return [
    ['ZADD', STATS.recent, Math.floor(now / 1000), key],
    ['ZINCRBY', STATS.visits, 1, key],
    ['HSET', STATS.profiles, key, JSON.stringify({
      handle,
      name: profile.name ?? '',
      picture: profile.profilePicture ?? '',
      banner: profile.coverPicture ?? '',
      bio: profile.description ?? '',
    })],
    ...(/^[A-Z]{2}$/.test(country) ? [['ZINCRBY', STATS.countries, 1, country]] : []),
    ['HINCRBY', STATS.hours, new Date(now).toISOString().slice(0, 13), 1],
    ...(city ? [['ZINCRBY', STATS.cities, 1, city]] : []),
    ['HINCRBY', STATS.devices, device(request.headers['user-agent']), 1],
  ]
}

/** Writes `commands` down for the stats, if there are any. A lookup isn't held up for it. */
async function write(commands) {
  if (commands.length) await store(commands, STATS_MS)
}

/**
 * Counts this lookup against every cap, and says how many seconds to `wait`
 * if one is passed, or nothing if it may go ahead, and whether the one passed
 * is everyone's (the day is `spent`). Also whether it is the
 * visitor's `first` of the day, which the stats count (see STATS), and the
 * key of the `day`'s lookups (see LOOKUPS_KEPT).
 *
 * Each count is a key named for its stretch of time, so it starts again by
 * itself when the next stretch does, and the store drops the old one. A
 * visitor is their address, kept only as a hash of it.
 */
async function overCap(request) {
  if (!STORE_URL || !STORE_TOKEN) {
    if (!warned) console.warn('[stalki] No store for the lookup cap is connected, so lookups are not capped.')
    warned = true
    return { wait: null, first: false, day: null }
  }

  const address = String(request.headers['x-forwarded-for'] ?? request.headers['x-real-ip'] ?? '')
    .split(',')[0].trim() || 'unknown'
  const visitor = createHash('sha256').update(address).digest('hex').slice(0, 16)
  const now = Math.floor(Date.now() / 1000)

  const keys = CAPS.map(cap => (
    `stalki:cap:${cap.who === 'visitor' ? visitor : 'everyone'}:${cap.seconds}:${Math.floor(now / cap.seconds)}`
  ))

  // Where each count's answer is among the commands' answers.
  const commands = []
  const counts = CAPS.map((cap, index) => {
    commands.push(['INCR', keys[index]])
    if (cap.who === 'visitor') commands.push(['EXPIRE', keys[index], cap.seconds])

    return commands.length - (cap.who === 'visitor' ? 2 : 1)
  })

  try {
    const answer = await fetch(`${STORE_URL}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${STORE_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(STORE_MS),
    })

    if (!answer.ok) throw new Error(`HTTP ${answer.status}`)

    const results = await answer.json()
    const count = index => results[counts[index]]?.result
    let wait = 0
    let spent = false

    CAPS.forEach((cap, index) => {
      if (count(index) > cap.most) {
        wait = Math.max(wait, cap.seconds - (now % cap.seconds))
        if (cap.who === 'everyone') spent = true
      }
    })

    return {
      wait: wait || null,
      spent,
      first: count(CAPS.findIndex(cap => cap.who === 'visitor' && cap.seconds === 86_400)) === 1,
      day: keys[CAPS.findIndex(cap => cap.who === 'everyone' && cap.seconds === 86_400)] ?? null,
    }
  } catch (error) {
    console.warn(`[stalki] The lookup cap's store didn't answer (${error.message}), so this lookup wasn't counted.`)
    return { wait: null, first: false, day: null }
  }
}

/** `promise`, or a failure if it takes longer than a copy is given (COPY_MS). */
function intime(promise) {
  let timer

  return Promise.race([
    promise,
    new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('too slow')), COPY_MS)
    }),
  ]).finally(() => clearTimeout(timer))
}

/**
 * What the host's cache for functions keeps under `name` in `space` (the
 * copies, or what was judged of an account), or null when it keeps nothing
 * there or doesn't answer.
 */
async function fromCache(space, name) {
  if (Date.now() < restingUntil) return null

  try {
    return await intime(getCache({ namespace: space }).get(name)) ?? null
  } catch (error) {
    restingUntil = Date.now() + COPIES_REST
    console.warn(`[stalki] The copies didn't answer (${error.message}), so they are left alone for a minute.`)
    return null
  }
}

/**
 * Keeps `value` under `name` in `space` of the host's cache for functions,
 * for `options.ttl` seconds. In the host's dashboard it goes by
 * `options.name`, which says its kind and not whose it is.
 */
async function toCache(space, name, value, options) {
  if (Date.now() < restingUntil) return

  try {
    await intime(getCache({ namespace: space }).set(name, value, options))
  } catch (error) {
    restingUntil = Date.now() + COPIES_REST
    console.warn(`[stalki] A copy wasn't kept (${error.message}), so the copies are left alone for a minute.`)
  }
}

/**
 * What a lookup's copy is kept under: the lookup and what it asked for, as
 * `url` has it. A handle is one account however it is typed.
 */
function copyName(endpoint, url) {
  const asked = new URLSearchParams(url.searchParams)

  if (asked.has('userName')) asked.set('userName', asked.get('userName').toLowerCase())
  asked.sort()

  // The number changes when what a copy is, or how long it is good for,
  // does: older copies are then left to run out, and never handed out.
  return `2:${endpoint}?${asked}`
}

/**
 * True when the service's answer is one to keep: it says what was asked for.
 * A failure isn't, nor an empty list. Now and then the service comes back
 * with nothing for an account that has plenty, and the app asks again
 * (src/api/twitter.js): a copy would answer it the same nothing until it ran out.
 */
function worthKeeping(text) {
  let body

  try {
    body = JSON.parse(text)
  } catch {
    return false
  }

  if (!body || typeof body !== 'object' || body.error) return false
  if (body.status !== undefined && body.status !== 'success') return false
  if (body.data?.unavailable) return false

  const list = body.tweets ?? body.replies ?? body.data?.tweets

  return Array.isArray(list) ? list.some(Boolean) : true
}

/**
 * The copy kept under `name`, as ask() would have answered, or null when
 * there is none (or the copies didn't answer).
 */
async function copied(name) {
  const kept = await fromCache(COPIES, name)

  if (typeof kept?.zip !== 'string') return null

  // One that can't be read is passed over: the service is asked instead.
  try {
    return {
      status: 200,
      type: kept.type || 'application/json',
      text: gunzipSync(Buffer.from(kept.zip, 'base64')).toString('utf8'),
    }
  } catch {
    return null
  }
}

/**
 * Keeps the service's `answer` under `name` for a while (COPY_FOR), if it is one
 * to keep. Zipped, as the host counts a copy by its size. In the host's
 * dashboard it goes by its kind (`endpoint`), not by whose it is.
 */
async function keep(name, endpoint, answer) {
  if (answer.status !== 200 || !worthKeeping(answer.text)) return

  await toCache(COPIES, name, { type: answer.type, zip: gzipSync(answer.text).toString('base64') }, { ttl: COPY_FOR, name: endpoint })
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

  // Counted, and looked up in the adult accounts, at once: see known().
  const [{ wait, spent, first, day }, account] = await Promise.all([overCap(request), known(endpoint, one)])

  // For the stats: a visitor's first lookup of the day is one more visitor,
  // and the day's lookups are kept (see LOOKUPS_KEPT).
  const newcomer = first ? [visitor(), ...(day ? [['EXPIRE', day, LOOKUPS_KEPT]] : [])] : []

  // Read by the app as too many lookups. What the app said with one isn't
  // written down: whoever is past the cap could go on saying it for nothing.
  if (wait) {
    await write([...newcomer, missed('capped')])

    response.setHeader('Retry-After', String(wait))
    return response.status(429).json({ status: 'error', msg: 'Too many lookups.', spent })
  }

  // Written down whatever becomes of the lookup.
  const notes = [...newcomer, ...said(request)]

  // An adult account is turned down before anything is spent on it.
  if (account.adult) {
    await write([...notes, missed('adult')])

    return response.status(404).json(ADULT)
  }

  const url = new URL(`${searching ? SEARCH_API : API}/${endpoint}`)

  for (const name of (searching ? SEARCH_ENDPOINTS : ENDPOINTS)[endpoint]) {
    if (query[name] != null) url.searchParams.set(name, one(name))
  }

  // A copy from the last few minutes answers it, or else the service does.
  const name = copyName(endpoint, url)
  let answer = await copied(name)
  const fresh = !answer

  if (fresh) {
    try {
      answer = await ask(url, key, endpoint)
    } catch {
      await write(notes)

      return response.status(502).json({ status: 'error', msg: 'Could not reach the lookup service.' })
    }
  }

  const checker = (process.env.OPENAI_API_KEY ?? '').trim().replace(/^Bearer\s+/i, '').replace(/^["']|["']$/g, '').trim()

  if (checker && !account.checked && answer.status === 200 && await adultOnce(one('userId'), answer.text, checker)) {
    await write([...notes, missed('adult')])

    return response.status(404).json(ADULT)
  }

  // Kept for the next visitor, and written down for the stats, at once. An
  // adult account's answer got no further than the check above.
  await Promise.all([
    fresh ? keep(name, endpoint, answer) : null,
    write([...notes, ...(endpoint === 'user/info' ? profiled(request, answer) : [])]),
  ])

  // Passed on as it came, status and all: the app reads both. Nothing on the
  // way keeps it: every lookup comes here, to be counted and checked.
  response.status(answer.status)
  response.setHeader('Content-Type', answer.type)
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Stalki-Copy', fresh ? 'miss' : 'hit')

  return response.send(answer.text)
}
