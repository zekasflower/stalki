/**
 * twitterapi.io client.
 *
 * This never talks to twitterapi.io directly, for two reasons:
 *
 *   1. That API sends no CORS headers, so a browser request to it always
 *      fails the preflight check.
 *   2. Any key the browser holds is readable by every visitor.
 *
 * Both are solved by the same thing: requests go to /api/twitter on our own
 * origin, and whatever serves that path attaches the key. In development
 * that is the proxy in vite.config.js; online it is the function in
 * api/twitter.js, which vercel.json sends that path to.
 */
const BASE_URL = import.meta.env.VITE_TWITTER_API_BASE || '/api/twitter'

export class TwitterApiError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'TwitterApiError'
    this.code = code
  }
}

/**
 * X escapes &, < and > in everything people write (tweets, names, bios), a
 * leftover from when that text went straight into HTML. Vue escapes on
 * render already, so left alone they show up as a literal "&amp;".
 *
 * One pass, so "&amp;lt;" comes out as the "&lt;" its author typed.
 */
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }

function decodeEntities(text) {
  return (text ?? '').replace(/&(?:amp|lt|gt|quot|#39);/g, entity => ENTITIES[entity])
}

/**
 * An account that never set a picture gets X's grey silhouette. That counts
 * as having none, so the profile shows the app's own stand-in instead.
 * Otherwise the API returns the 48px avatar; the same path also serves a
 * 400px one.
 */
function profileAvatar(url) {
  if (!url || url.includes('/default_profile_images/')) return null

  return url.replace('_normal.', '_400x400.')
}

/** Map the API payload onto the shape the app renders. */
function normalizeProfile(data) {
  const website = data.entities?.url?.urls?.[0] ?? null

  // Bios arrive with links shortened to t.co; the entities carry the readable
  // form of each. X lists no mentions or hashtags for a bio, so any @handle
  // or #tag in it is linked, as X does.
  const bioEntities = data.entities?.description ?? data.profile_bio?.entities?.description
  const bioParts = linkParts(decodeEntities(data.description), { urls: bioEntities?.urls ?? [] })

  return {
    id: data.id,
    name: decodeEntities(data.name),
    handle: data.userName,
    avatar: profileAvatar(data.profilePicture),
    // Banner URLs come back without a size; this is the one X itself uses.
    banner: data.coverPicture ? `${data.coverPicture}/1500x500` : null,
    bioParts,
    location: decodeEntities(data.location),
    website: website
      ? { href: website.expanded_url, label: website.display_url }
      : null,
    isVerified: Boolean(data.isBlueVerified),
    isProtected: Boolean(data.protected),
    followers: data.followers ?? 0,
    following: data.following ?? 0,
    tweets: data.statusesCount ?? 0,
    joinedAt: data.createdAt || null,
    // The timeline leaves the pinned tweet out, so it is fetched on its own
    // by this id. X allows one pin, though the API hands back a list.
    pinnedTweetId: data.pinnedTweetIds?.[0] ?? null,
    // Note: this API exposes no birth date, so the profile card has no
    // "Born ..." row.
  }
}

// The media column is about 600px wide, so 720p is as much as anyone sees.
// X's top variants run to 4K at 25 Mbps, which would be wasted on it.
const MAX_VIDEO_BITRATE = 2_500_000

/**
 * X offers an HLS playlist plus a ladder of mp4s. Browsers can't play HLS
 * natively without a library, so take the richest mp4 under the ceiling, or
 * the lightest one if they all exceed it.
 */
function pickVideoSource(info) {
  const mp4s = (info?.variants ?? [])
    .filter(variant => variant.content_type === 'video/mp4' && variant.url)
    .sort((a, b) => (a.bitrate ?? 0) - (b.bitrate ?? 0))

  if (!mp4s.length) return null

  const affordable = mp4s.filter(variant => (variant.bitrate ?? 0) <= MAX_VIDEO_BITRATE)
  const chosen = affordable.at(-1) ?? mp4s[0]

  // `best` is the richest there is, whatever its size: what a download saves.
  return { src: chosen.url, best: mp4s.at(-1).url }
}

/**
 * photo | video | animated_gif. Every item has a still at media_url_https,
 * which doubles as the poster for the moving ones. Dimensions let a row of
 * several items be laid out before any of them load.
 */
function normalizeMedia(raw) {
  return (raw.extendedEntities?.media ?? [])
    .filter(item => item.media_url_https)
    .map(item => ({
      id: item.media_key ?? item.id_str,
      type: item.type,
      src: item.media_url_https,
      // What the author wrote to describe it, when they did.
      alt: item.ext_alt_text || '',
      width: item.original_info?.width ?? item.sizes?.large?.w ?? null,
      height: item.original_info?.height ?? item.sizes?.large?.h ?? null,
      video: item.type === 'photo' ? null : pickVideoSource(item.video_info),
    }))
}

/*
 * Tweet text (and bios), split into the plain runs and the bits that link
 * somewhere:
 *
 *   { text }                       plain text
 *   { text, href }                 a web address, opened in a new tab
 *   { text, to }                   an @mention, opened as a profile here
 *
 * Links arrive as t.co short links: one per attachment, which renders as the
 * media and so is dropped, plus any the author wrote, shown in the readable
 * form X gives and pointing straight at the real address. Some endpoints
 * send the full address instead of the t.co one, so plain addresses are
 * picked up too.
 *
 * A t.co link ends where its code does, whatever follows it: Arabic and CJK
 * text often runs straight on with no space. A mention can follow a letter of
 * another script the same way ("و@jack"), but not a Latin one, which would be
 * an email address, and a longer @word isn't a handle at all.
 *
 * In a tweet, mentions and hashtags are linked when the API lists them, so a
 * stray "#1" stays text. A bio comes with no lists, so anything shaped like
 * one is linked.
 */
const TOKEN = /(https?:\/\/t\.co\/\w+|https?:\/\/\S+)|(?<![\w@])@(\w{1,15})(?!\w)|(?<![\p{L}\p{N}_&])#([\p{L}\p{M}\p{N}_]*[\p{L}\p{M}][\p{L}\p{M}\p{N}_]*)/gu

// A full address in running text often ends at a full stop or bracket that
// belongs to the sentence.
const TRAILING_PUNCTUATION = /[.,!?;:'")\]}…]+$/

/** "https://www.example.com/a/long/path" -> "example.com/a/long/pa…", as X does. */
function displayUrl(url) {
  const bare = url.replace(/^https?:\/\/(www\.)?/, '')
  return bare.length > 26 ? `${bare.slice(0, 25)}…` : bare
}

/** The names in an entity list, lowercased. The API leaves out a list that
 *  would be empty. */
function listed(list, key) {
  return new Set((list ?? []).map(item => String(item[key]).toLowerCase()))
}

/**
 * Split already-decoded text into parts (see above).
 *
 *   urls      the API's url entities, for each link's readable form
 *   mentions  handles to link, lowercased; null links any @handle
 *   hashtags  tags to link, lowercased; null links any #tag
 *   drop      links to leave out entirely (a tweet's attachments)
 */
function linkParts(text, { urls: urlEntities = [], mentions = null, hashtags = null, drop = new Set() } = {}) {
  const urls = new Map()
  for (const item of urlEntities) {
    if (item.url) urls.set(item.url, item)
    if (item.expanded_url) urls.set(item.expanded_url, item)
  }

  const parts = []
  const addText = (value) => {
    if (!value) return
    const last = parts.at(-1)
    if (last && !last.href && !last.to) last.text += value
    else parts.push({ text: value })
  }

  let at = 0
  for (const match of text.matchAll(TOKEN)) {
    const [whole, address, handle, tag] = match
    addText(text.slice(at, match.index))
    at = match.index + whole.length

    if (address) {
      // An address the API lists is whole as it stands, closing bracket and
      // all, so the sentence's punctuation comes off only down to one it lists.
      let url = address
      while (!urls.has(url) && !drop.has(url) && TRAILING_PUNCTUATION.test(url)) url = url.slice(0, -1)
      const tail = address.slice(url.length)

      if (!drop.has(url)) {
        const entity = urls.get(url)
        parts.push({
          text: entity?.display_url ?? displayUrl(url),
          href: entity?.expanded_url ?? url,
        })
      }

      addText(tail)
    } else if (handle && (!mentions || mentions.has(handle.toLowerCase()))) {
      parts.push({ text: whole, to: { name: 'target', params: { username: handle } } })
    } else if (tag && (!hashtags || hashtags.has(tag.toLowerCase()))) {
      parts.push({ text: whole, href: `https://x.com/hashtag/${encodeURIComponent(tag)}` })
    } else {
      addText(whole)
    }
  }
  addText(text.slice(at))

  // Dropping an attachment link at the end leaves the space before it.
  if (parts[0] && !parts[0].href && !parts[0].to) parts[0].text = parts[0].text.trimStart()
  const last = parts.at(-1)
  if (last && !last.href && !last.to) last.text = last.text.trimEnd()

  return parts.filter(part => part.text)
}

/**
 * A reply's text starts with the handles it answers ("@jack @sam thanks!").
 * X tucks them into a "Replying to" line; there is none here, so they stay,
 * linked like any other mention, and show who the reply was to.
 */
function tweetParts(raw) {
  const entities = raw.entities ?? {}

  return linkParts(decodeEntities(raw.text), {
    urls: entities.urls ?? [],
    mentions: listed(entities.user_mentions, 'screen_name'),
    hashtags: listed(entities.hashtags, 'text'),
    drop: new Set((raw.extendedEntities?.media ?? []).map(item => item.url).filter(Boolean)),
  })
}

function normalizeAuthor(author) {
  return {
    name: decodeEntities(author?.name),
    handle: author?.userName ?? '',
    // Shown at 28px, so X's 73px file is plenty.
    avatar: author?.profilePicture?.replace('_normal.', '_bigger.') || null,
  }
}

/**
 * A tweet is one of three things, and the API says which by what it nests:
 * `retweeted_tweet` means this is a repost of someone else, `quoted_tweet`
 * means it quotes one, and neither means it is the target's own.
 *
 * `depth` stops a malformed payload from recursing forever; X only nests one
 * level deep in practice.
 */
function normalizeTweet(raw, depth = 0) {
  // A tweet nested deep enough (what a quoted tweet quotes) can come as its
  // id alone, with no author or text: nothing to show.
  if (!raw || depth > 2 || !raw.author?.userName) return null

  // A repost of a tweet X no longer serves comes with an empty shell where
  // the tweet would be. All that is left is "RT @them: ..." in the account's
  // own name, which X doesn't list, so neither do we.
  if (raw.retweeted_tweet && !raw.retweeted_tweet.author?.userName) return null

  const parts = tweetParts(raw)

  return {
    id: raw.id,
    url: raw.url || raw.twitterUrl || '',
    date: raw.createdAt,
    parts,
    media: normalizeMedia(raw),
    author: normalizeAuthor(raw.author),
    stats: {
      replies: raw.replyCount ?? 0,
      retweets: raw.retweetCount ?? 0,
      likes: raw.likeCount ?? 0,
      views: raw.viewCount ?? 0,
    },
    // What it answers, if anything. An author answering themselves is
    // writing a thread, and this tweet carries one on. Every tweet of a
    // thread shares its first tweet's conversation.
    conversation: raw.conversationId ? String(raw.conversationId) : null,
    inReplyTo: raw.inReplyToId ? String(raw.inReplyToId) : null,
    continuesThread: Boolean(raw.inReplyToId) && raw.inReplyToUserId != null
      && String(raw.inReplyToUserId) === String(raw.author?.id),
    retweeted: normalizeTweet(raw.retweeted_tweet, depth + 1),
    quoted: normalizeTweet(raw.quoted_tweet, depth + 1),
  }
}

async function request(path) {
  let response
  try {
    response = await fetch(`${BASE_URL}${path}`)
  } catch {
    throw new TwitterApiError('Could not reach the lookup service. Check your connection.', 'network')
  }

  if (response.status === 401 || response.status === 403) {
    throw new TwitterApiError('The lookup service rejected our credentials.', 'auth')
  }

  if (response.status === 429) {
    throw new TwitterApiError('The lookup service is rate limiting us. Try again shortly.', 'rate-limited')
  }

  // The search's "couldn't be completed right now, retry in a few seconds"
  // comes as a 503, and gets a code of its own so search() can do that.
  if (!response.ok) {
    throw new TwitterApiError(`Lookup failed (${response.status}).`, response.status === 503 ? 'busy' : 'http')
  }

  const body = await response.json().catch(() => null)

  // A missing account still comes back as HTTP 200, so `status` is the real
  // signal here — checking response.ok alone would read it as a success.
  // Search sends no status at all, just its results, so only a status other
  // than success counts as a failure.
  if (!body || (body.status !== undefined && body.status !== 'success')) {
    const message = body?.msg ?? ''

    if (/not found/i.test(message)) {
      throw new TwitterApiError('Not found on Twitter.', 'not-found')
    }

    throw new TwitterApiError(message || 'Lookup failed.', 'api')
  }

  return body
}

export async function fetchProfile(handle) {
  const body = await request(`/user/info?userName=${encodeURIComponent(handle)}`)

  // A suspended account comes back as a success with `unavailable` set and
  // no profile in it. There is nothing to show, so it counts as not found.
  if (!body.data?.userName || body.data.unavailable) {
    throw new TwitterApiError(`We couldn't find @${handle} on Twitter.`, 'not-found')
  }

  return normalizeProfile(body.data)
}

/**
 * One page of the timeline, newest first. Pass the cursor from the previous
 * page to get the one after it. `nextCursor` is null once there is no more.
 *
 * Takes the account's id (profile.id), not its handle: this is the
 * tweet_timeline endpoint, which pages back through roughly the last 3,200
 * tweets. The handle-based last_tweets endpoint is built on search and, for
 * the account it was tried on, served the first page again after three, so
 * the feed could never get past 60 tweets.
 */
export async function fetchTweets(userId, { cursor } = {}) {
  const params = new URLSearchParams({ userId })
  if (cursor) params.set('cursor', cursor)

  const body = await request(`/user/tweet_timeline?${params}`)

  return toPage(body.data?.tweets, body, cursor)
}

// How many times a search is asked before giving up, and the wait between.
const SEARCH_TRIES = 3
const SEARCH_WAIT = 1500

/**
 * One page of a search, newest first, or for `Top` in X's own ranking. The
 * service often answers that the search couldn't be completed right now and
 * to retry in a few seconds (without charging for it), sometimes several
 * times running, so that is what happens here before the failure is passed
 * on.
 */
async function search(query, cursor, queryType = 'Latest') {
  const params = new URLSearchParams({ query, queryType })
  if (cursor) params.set('cursor', cursor)

  for (let attempt = 1; ; attempt++) {
    try {
      return await request(`/tweet/advanced_search?${params}`)
    } catch (error) {
      if (error.code !== 'busy' || attempt === SEARCH_TRIES) throw error

      await new Promise(resolve => setTimeout(resolve, SEARCH_WAIT))
    }
  }
}

/**
 * What is typed in a profile's search field, made safe to put in a query.
 * The search turns the whole query down (HTTP 400) over a bracket or a quote
 * left open, so brackets go, and so do the quotes when one has no partner.
 * The rest is passed as typed: "a phrase", -word, #tag and OR mean what they
 * do on X, and anything it can't read just finds nothing.
 */
function searchWords(text) {
  let words = String(text ?? '').replace(/[()]/g, ' ')

  if ((words.match(/"/g)?.length ?? 0) % 2) words = words.replace(/"/g, ' ')

  return words.replace(/\s+/g, ' ').trim()
}

/**
 * What a profile's search field and dates add to a search for its tweets.
 * Either, both or neither: nothing when neither is given.
 *
 * `text` is the words typed (see searchWords()). They go in brackets of
 * their own, so an OR among them stays among them.
 *
 * `since` and `until` are moments in milliseconds, either one optional: from
 * the first, up to but not including the second. Seconds rather than
 * search's `since:2026-11-20` dates, which are cut at midnight UTC: the
 * dates are picked, and the tweets dated, by the reader's own clock.
 */
function narrowedTo({ text, since, until } = {}) {
  const terms = []
  const words = searchWords(text)

  if (words) terms.push(`(${words})`)
  if (since != null) terms.push(`since_time:${Math.floor(since / 1000)}`)
  if (until != null) terms.push(`until_time:${Math.floor(until / 1000)}`)

  return terms.map(term => ` ${term}`).join('')
}

/*
 * The orders a profile's feeds can be read in (the sort beside List and
 * Grid):
 *
 *   recent   newest first, the search's Latest
 *   popular  the search's Top: X's own ranking of what did well, as X's Top
 *            tab has it. Not strictly by likes, and the newest mixed in.
 *   oldest   oldest first. The search only reads newest first, so this walks
 *            forward through time instead (see oldestPage()).
 *
 * The API has no other order: nothing by likes, reposts or views.
 */

// The most a search page holds.
const PAGE_SIZE = 20
const HOUR = 3_600_000
const DAY = 24 * HOUR
// X's first day, for an account whose own isn't known.
const X_BEGAN = Date.UTC(2006, 2, 21)
// Each slice of time oldestPage() asks for is sized to hold about a page.
// One that looks to hold more than three is cut smaller before its pages are
// asked for, unless it is down to an hour.
const SLICE_AIM = PAGE_SIZE
const SLICE_PAGES = 3
const SLICE_MOST_PAGES = 10
// How many slices one page of the feed may ask for while finding nothing, or
// finding too much. Closing in takes about a dozen at worst (oldestPage()),
// so running out means something is wrong, not that there is nothing.
const SLICE_TRIES = 24
// How many pages of Top may be asked for while none of it is in the dates.
const TOP_TRIES = 3

const seconds = moment => Math.floor(moment / 1000)

/**
 * One page of a search for `query` in `order` (see above): the raw tweets,
 * and where the next page starts, or null at the end. `since` and `until`
 * keep it to the dates picked (see narrowedTo()).
 *
 * `joined` and `count` are the account's first day and how many tweets it
 * has, which size the first slice of an oldest-first walk.
 */
async function searchPage(query, { cursor, order, since, until, joined, count }) {
  if (order === 'oldest') return oldestPage(query, cursor, { since, until, joined, count })

  const narrowed = `${query}${narrowedTo({ since, until })}`

  if (order !== 'popular') {
    const body = await search(narrowed, cursor)
    return { raws: (body.tweets ?? []).filter(Boolean), nextCursor: nextCursorOf(body, cursor) }
  }

  // Top now and then puts a few of the latest tweets in with the rest,
  // whatever the dates. Those go, and a page with nothing else in it isn't
  // the end: the next one is asked for.
  const inside = ({ createdAt }) => {
    const moment = Date.parse(createdAt)
    return !(moment < (since ?? -Infinity) || moment >= (until ?? Infinity))
  }

  for (let tries = 1; ; tries++) {
    const body = await search(narrowed, cursor, 'Top')
    const all = (body.tweets ?? []).filter(Boolean)
    const raws = all.filter(inside)
    const nextCursor = nextCursorOf(body, cursor)

    if (raws.length || !all.length || !nextCursor || tries === TOP_TRIES) return { raws, nextCursor }

    cursor = nextCursor
  }
}

/**
 * The next page of an oldest-first walk. The search reads newest first, so
 * the walk goes forward through time a slice at a time, from the From date
 * or the day the account was made, each slice small enough to be read
 * whole and put in order. A slice that found nothing is skipped, and the
 * next is four times as long; one with too much for a few pages is cut
 * smaller; and each is sized after the last to hold about a page.
 *
 * An account can be silent for years and then post by the dozen a day, so a
 * slice that found too much also marks how far there is to look: the ones
 * after it stop at least halfway there. Each then rules out half of what is
 * left, or more, whichever way it goes.
 *
 * The cursor is the walk's own: where the next slice starts, and how long it
 * is.
 */
async function oldestPage(query, cursor, { since, until, joined, count }) {
  const end = until ?? Date.now()
  const start = since ?? (Date.parse(joined) || X_BEGAN)
  let from = cursor?.from ?? start
  let span = cursor?.span ?? firstSpan(start, end, count)
  // The end of the last slice with too much in it.
  let tooFar = Infinity

  for (let tries = 0; tries < SLICE_TRIES && from < end; tries++) {
    const to = Math.min(from + span, end)
    const slice = await wholeSlice(`${query} since_time:${seconds(from)} until_time:${seconds(to)}`, from, to)

    if (slice.perMs) {
      // Too many for one slice. At that rate a much shorter one would hold
      // about a page, but the rate is the slice's end's, and its start may be
      // far quieter: so something between the two (their geometric mean).
      tooFar = to
      span = Math.max(Math.min(Math.sqrt(SLICE_AIM / slice.perMs * (to - from)), (to - from) / 2), HOUR)
      continue
    }

    if (!slice.raws.length) {
      from = to
      if (from >= tooFar) tooFar = Infinity
      span = Math.max(Math.min(span * 4, (tooFar - from) / 2), HOUR)
      continue
    }

    const next = Math.min(Math.max(span * SLICE_AIM / slice.raws.length, span / 4), span * 4)

    // Turned round by id rather than reversed: the search sends a slice
    // newest first, but not always strictly. Ids grow with time, and a
    // repost's own id is when it was reposted.
    return {
      raws: slice.raws.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1)),
      nextCursor: to < end ? { from: to, span: Math.max(next, HOUR) } : null,
    }
  }

  // Not found is not the same as nothing there, which the page would say.
  if (from < end) throw new TwitterApiError('The oldest tweets could not be found.', 'http')

  return { raws: [], nextCursor: null }
}

/** A first slice that would hold about a page if the account tweeted evenly. */
function firstSpan(start, end, count) {
  const perMs = (count || 1) / Math.max(end - start, DAY)
  return Math.min(Math.max(SLICE_AIM / perMs, HOUR), 365 * DAY)
}

/**
 * Every tweet `query` finds between `from` and `to`, newest first, as the
 * search reads them. A page that isn't full is the last: the search says
 * there is another even when there isn't, and that one comes back empty.
 *
 * When the first page shows the slice holds more than a few pages, the rest
 * isn't asked for: `perMs`, the rate the tweets came at, says so instead.
 */
async function wholeSlice(query, from, to) {
  let body = await search(query)
  const raws = (body.tweets ?? []).filter(Boolean)

  if (raws.length < PAGE_SIZE) return { raws }

  const oldest = Date.parse(raws.at(-1).createdAt)
  const perMs = raws.length / Math.max(to - oldest, 1000)

  if (to - from > HOUR && (to - from) * perMs > PAGE_SIZE * SLICE_PAGES) return { raws: [], perMs }

  for (let pages = 1; pages < SLICE_MOST_PAGES && body.has_next_page && body.next_cursor; pages++) {
    const cursor = body.next_cursor
    body = await search(query, cursor)
    const more = (body.tweets ?? []).filter(Boolean)

    raws.push(...more)
    if (more.length < PAGE_SIZE || body.next_cursor === cursor) break
  }

  return { raws }
}

/*
 * Twitter's search leaves some accounts out: `from:` them finds nothing,
 * whatever else is asked, though their profile and timeline are there to
 * read. (An account whose posts Twitter marks as sensitive is one kind: it is
 * dropped for everyone searching with the default settings.) The search is
 * all there is for words, dates, another order, the replies and the media,
 * so for such an account those find nothing, and that has to be told apart
 * from an account that has nothing there.
 *
 * The handles (lowercased) the search has found something from. Only that is
 * kept: now and then the search does answer for an account it leaves out, so
 * one it didn't answer for is asked about again the next time.
 */
const searchFinds = new Set()

/**
 * True when the search finds nothing at all from `handle`: one lookup, of
 * everything of theirs, reposts too. One that fails says nothing either way.
 */
async function hiddenFromSearch(handle) {
  const key = handle.toLowerCase()
  if (searchFinds.has(key)) return false

  try {
    const body = await search(`from:${handle} include:nativeretweets`)
    if (!(body.tweets ?? []).some(Boolean)) return true

    searchFinds.add(key)
  } catch {
    // Not known.
  }

  return false
}

/**
 * One page of a search among `handle`'s tweets: searchPage(), for `from:`
 * them with `filters` and the words searched for. When the first page finds
 * nothing from an account that has tweeted (`count`), `hidden` says whether
 * that is the search leaving the account out (see above).
 */
async function accountPage(handle, filters, { cursor, text, ...rest }) {
  const key = handle.toLowerCase()
  const first = !cursor && rest.count > 0

  // Oldest first asks a dozen times over before it gives up on finding
  // anything, so there it is found out first.
  if (first && rest.order === 'oldest' && await hiddenFromSearch(handle)) {
    return { raws: [], nextCursor: null, hidden: true }
  }

  const page = await searchPage(`from:${handle} ${filters}${narrowedTo({ text })}`, { cursor, ...rest })

  if (page.raws.length) searchFinds.add(key)
  else if (first && await hiddenFromSearch(handle)) page.hidden = true

  return page
}

/**
 * One page of the account's tweets with the words searched for, from the
 * dates picked (see narrowedTo()), in the order picked (see searchPage()):
 * what the Tweets tab lists once any of them is set. The timeline can't be
 * asked for words, dates or an order, so this is a search, like the Media
 * tab's: their posts, their reposts and the rest of their threads, without
 * their replies to other people, as the timeline has it.
 */
export async function searchTweets(handle, { cursor, text, since, until, order, joined, count } = {}) {
  const { raws, nextCursor, hidden } = await accountPage(
    handle,
    '(filter:self_threads OR -filter:replies)',
    { cursor, text, order, since, until, joined, count },
  )

  return { tweets: raws.map(raw => normalizeTweet(raw)).filter(Boolean), nextCursor, hidden }
}

/**
 * One page of the account's own posts with photos or videos, newest first
 * or in the order picked (see searchPage()): what X's Media tab lists. The
 * API has no endpoint for that, so this is a search, which means it reaches
 * only what X's search has indexed. Reposts and replies are left out, as the
 * timeline leaves them out. `text`, `since` and `until` keep it to the words
 * searched for and the dates picked (see narrowedTo()).
 *
 * Asked for only when the Media tab is opened, or all the media is asked
 * for, so a profile that is only looked at doesn't pay for it.
 */
export async function fetchMedia(handle, { cursor, text, since, until, order, joined, count } = {}) {
  const { raws, nextCursor, hidden } = await accountPage(
    handle,
    'filter:media -filter:retweets -filter:replies',
    { cursor, text, order, since, until, joined, count },
  )

  return { tweets: raws.map(raw => normalizeTweet(raw)).filter(Boolean), nextCursor, hidden }
}

// Far more than the endpoint sends at once, so only a malformed payload (one
// that loops) gets cut off.
const THREAD_MAX = 100

/**
 * One page of the account's replies, newest first or in the order picked
 * (see searchPage()), each with what it answers: what X's Replies tab lists. There, a reply stands under the tweet
 * it answers, whoever wrote that, and a reply to one's own tweet counts too.
 *
 * Two lookups. The replies come from a search, like the Media tab's posts,
 * so they reach only what X's search has indexed. (The timeline can send
 * replies with their parents in one go, but it folds a conversation the way
 * X's old "Posts & replies" did and leaves out replies X's tab shows.) What
 * they answer is then fetched by id, all in one batch.
 *
 * Each reply comes back as a tweet with `above`: the tweet it answers, and
 * where that is the account's own earlier reply, what that one answered,
 * and so on up, oldest first. A reply shown that way under a later one
 * isn't listed again by itself, so a thread of the account's own reads as
 * one entry. `above` is empty when X no longer serves the parent (deleted,
 * or a locked account's).
 *
 * `text`, `since` and `until` keep the replies to the words searched for and
 * the dates picked (see narrowedTo()). What they answer need not have the
 * words, and can be older.
 */
export async function fetchReplies(handle, { cursor, text, since, until, order, joined, count } = {}) {
  const { raws, nextCursor, hidden } = await accountPage(
    handle,
    'filter:replies',
    { cursor, text, order, since, until, joined, count },
  )

  const replies = raws.filter(raw => raw.inReplyToId)
  const byId = new Map(replies.map(raw => [String(raw.id), raw]))

  // A parent that is itself one of these replies is here already.
  const parents = [...new Set(replies.map(raw => String(raw.inReplyToId)))].filter(id => !byId.has(id))

  if (parents.length) {
    const found = await request(`/tweets?tweet_ids=${encodeURIComponent(parents.join(','))}`)
      // None of them left on X: the replies stand alone.
      .catch((error) => {
        if (error.code === 'not-found') return { tweets: [] }
        throw error
      })

    for (const raw of found.tweets ?? []) {
      if (raw?.id) byId.set(String(raw.id), raw)
    }
  }

  const theirs = handle.toLowerCase()
  const isTheirs = raw => raw.author?.userName?.toLowerCase() === theirs

  const chains = replies.map((raw) => {
    const above = []
    let parent = byId.get(String(raw.inReplyToId))

    while (parent && !above.includes(parent) && above.length < THREAD_MAX) {
      above.unshift(parent)

      // Someone else's tweet is where it stops: the rest of that
      // conversation is on the tweet's page.
      if (!isTheirs(parent) || !parent.inReplyToId) break
      parent = byId.get(String(parent.inReplyToId))
    }

    return { raw, above }
  })

  const shownAbove = new Set(chains.flatMap(({ above }) => above.map(raw => String(raw.id))))

  const tweets = chains
    .filter(({ raw }) => !shownAbove.has(String(raw.id)))
    .map(({ raw, above }) => {
      const tweet = normalizeTweet(raw)
      return tweet && { ...tweet, above: above.map(parent => normalizeTweet(parent)).filter(Boolean) }
    })
    .filter(Boolean)

  return { tweets, nextCursor, hidden }
}

/**
 * What the tweet's page shows around the tweet, from one lookup: the
 * conversation above it, the rest of its thread and the first page of
 * replies, ranked the way X ranks them by default. The page sends the reader
 * to X for the replies past that.
 *
 * The endpoint sends it all as plain tweets: the conversation above the
 * tweet, the tweet itself, its author's thread below it, the replies, and
 * the odd ad or unrelated tweet. So the conversation is followed link by
 * link:
 *
 * above — what a reply answers, what that answers, and so on up to the
 *         tweet that started it all, which comes first. It covers whoever
 *         wrote them, the author's own thread included.
 * below — the author's answer to this tweet, their answer to that, and so
 *         on to the end of their thread.
 * tweets — everyone else's replies to this tweet.
 *
 * `above` is empty for a tweet that answers nothing, and `below` for one
 * its author didn't carry on. A link the payload lacks (a deleted tweet, or
 * a locked account's) ends `above` there.
 */
export async function fetchConversation(tweet) {
  const params = new URLSearchParams({ tweetId: tweet.id, queryType: 'Relevance' })
  const body = await request(`/tweet/replies/v2?${params}`)

  const all = (body.tweets ?? []).filter(Boolean)
  const byId = new Map(all.map(raw => [String(raw.id), raw]))
  const handle = tweet.author.handle.toLowerCase()
  const isAuthors = raw => raw?.author?.userName?.toLowerCase() === handle
  const seen = new Set([String(tweet.id)])

  const above = []
  let parent = tweet.inReplyTo ? byId.get(tweet.inReplyTo) : null

  while (parent && !seen.has(String(parent.id)) && above.length < THREAD_MAX) {
    seen.add(String(parent.id))
    above.unshift(parent)
    parent = byId.get(String(parent.inReplyToId))
  }

  const below = []
  let current = String(tweet.id)

  while (below.length < THREAD_MAX) {
    const next = all.find(raw => String(raw.inReplyToId) === current && isAuthors(raw))
    if (!next || seen.has(String(next.id))) break

    seen.add(String(next.id))
    below.push(next)
    current = String(next.id)
  }

  const answers = all.filter(raw => String(raw.inReplyToId) === String(tweet.id) && raw !== below[0])
  const normalized = list => list.map(raw => normalizeTweet(raw)).filter(Boolean)

  return {
    ...toPage(answers, body),
    above: normalized(above),
    below: normalized(below),
  }
}

/** A page of tweets as the store keeps it. `nextCursor` is null at the end. */
function toPage(tweets, body, cursor) {
  return {
    tweets: (tweets ?? []).map(tweet => normalizeTweet(tweet)).filter(Boolean),
    nextCursor: nextCursorOf(body, cursor),
  }
}

/** Where the page after this one starts, or null when this is the last. */
function nextCursorOf(body, cursor) {
  const next = body.has_next_page ? body.next_cursor : null

  // Being handed back the cursor that was just sent means the same as being
  // handed none.
  return next && next !== cursor ? next : null
}

/**
 * A single tweet by its id, or null when X no longer serves it (deleted, or
 * the account went private). The endpoint takes a list and may answer with
 * entries for other ids or empty ones, so the result is matched by id.
 */
export async function fetchTweet(id) {
  const body = await request(`/tweets?tweet_ids=${encodeURIComponent(id)}`)
  const raw = (body.tweets ?? []).find(tweet => String(tweet?.id) === String(id))

  return normalizeTweet(raw)
}
