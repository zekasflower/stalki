import { useOutForToday } from '@/composables/useOutForToday'

/**
 * The lookups: everything the app reads from Twitter, through GetXAPI
 * (docs.getxapi.com).
 *
 * This never talks to GetXAPI directly: it takes its key with every request,
 * and any key the browser holds is readable by every visitor. So requests go
 * to /api/twitter on our own origin, and whatever serves that path attaches
 * the key. In development that is the proxy in vite.config.js; online it is
 * the function in api/twitter.js, which vercel.json sends that path to.
 *
 * The search alone (words, dates, another order) is SocialData's
 * (docs.socialdata.tools), asked the same way, at /api/twitter/search, with
 * a key of its own: see search().
 *
 * Everything the service sends is turned into the app's own shapes here
 * (normalizeProfile(), normalizeTweet()), and nothing else in the app reads
 * its fields: another service would be a change to this file, the proxy and
 * the function.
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

/**
 * The account's first day arrives as "2021-01-01T23:45:21.000000Z". Not every
 * browser reads a date with six digits of a second's fraction, so it is cut
 * to the three they all do.
 */
function joinDate(createdAt) {
  return createdAt ? String(createdAt).replace(/(\.\d{3})\d+/, '$1') : null
}

/** Map the API payload onto the shape the app renders. */
function normalizeProfile(data) {
  // The website comes as its full address, with no shorter form to show.
  const website = data.url || data.website || null

  // The API lists no links, mentions or hashtags for a bio, so any address,
  // @handle or #tag in it is linked, as X does.
  const bioParts = linkParts(decodeEntities(data.description))

  return {
    id: data.id,
    name: decodeEntities(data.name),
    handle: data.userName,
    avatar: profileAvatar(data.profilePicture),
    // Banner URLs come back without a size; this is the one X itself uses.
    banner: data.coverPicture ? data.coverPicture.replace(/\/(?:\d+x\d+)?$/, '') + '/1500x500' : null,
    bioParts,
    location: decodeEntities(data.location),
    website: website
      ? { href: website, label: displayUrl(website.replace(/\/$/, '')) }
      : null,
    isVerified: Boolean(data.isBlueVerified),
    isProtected: Boolean(data.protected),
    followers: data.followers ?? 0,
    following: data.following ?? 0,
    tweets: data.statusesCount ?? 0,
    joinedAt: joinDate(data.createdAt),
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
function pickVideoSource(info, fallback) {
  const mp4s = (info?.variants ?? [])
    .filter(variant => variant.content_type === 'video/mp4' && variant.url)
    .sort((a, b) => (a.bitrate ?? 0) - (b.bitrate ?? 0))

  // No ladder listed: the one mp4 the API picked itself, when there is one.
  if (!mp4s.length) return fallback ? { src: fallback, best: fallback } : null

  const affordable = mp4s.filter(variant => (variant.bitrate ?? 0) <= MAX_VIDEO_BITRATE)
  const chosen = affordable.at(-1) ?? mp4s[0]

  // `best` is the richest there is, whatever its size: what a download saves.
  return { src: chosen.url, best: mp4s.at(-1).url }
}

/**
 * photo | video | animated_gif. Every item has a still at `url`, which
 * doubles as the poster for the moving ones. Dimensions let a row of several
 * items be laid out before any of them load.
 */
function normalizeMedia(raw) {
  return (raw.media ?? [])
    .filter(item => item?.url)
    .map(item => ({
      id: item.media_key ?? item.id,
      type: item.type,
      src: item.url,
      // What the author wrote to describe it, when they did.
      alt: item.alt_text || '',
      width: item.width ?? item.sizes?.large?.w ?? null,
      height: item.height ?? item.sizes?.large?.h ?? null,
      video: item.type === 'photo' ? null : pickVideoSource(item.video_info, item.video_url),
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
 * A tweet has one link per attachment, which renders as the media and so is
 * dropped, plus any the author wrote, shown in the readable form X gives and
 * pointing straight at the real address. The API sends those as the full
 * address; a t.co short link it left in is picked up too.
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
    drop: new Set([...(raw.media ?? []), ...(entities.media ?? [])]
      .flatMap(item => [item?.short_url, item?.expanded_url])
      .filter(Boolean)),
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

/*
 * For the stats (api/twitter.js, STATS there). The next lookup says, once,
 * what was opened since the last one, and the first lookup of a visit says
 * where the visitor came from: the site's name and no more of its address.
 * Both are only counted.
 */
const opened = new Set()

// That a visit has said where it came from is kept for as long as its tab
// is, so a reload doesn't say it again.
const FROM_SAID_KEY = 'stalki:from-said'
let fromSaid = false

/**
 * Notes what the first page of a feed opened: the feed itself (`what`, if
 * it is one the stats count), a search for words, dates picked, and an
 * order other than newest first.
 */
function note(what, { cursor, text, since, until, order } = {}) {
  if (cursor) return

  if (what) opened.add(what)
  if (searchWords(text)) opened.add('search')
  if (since != null || until != null) opened.add('dates')
  if (order === 'oldest' || order === 'popular') opened.add(order)
}

/**
 * Where the visitor came from, the first time it is asked in a visit: the
 * name of the site that sent them, or "direct". Nothing after that.
 */
function cameFrom() {
  if (fromSaid) return null
  fromSaid = true

  try {
    if (sessionStorage.getItem(FROM_SAID_KEY)) return null
    sessionStorage.setItem(FROM_SAID_KEY, '1')
  } catch {
    // Nowhere to keep it (a private window, say): once a page then.
  }

  let site = ''

  try {
    site = document.referrer ? new URL(document.referrer).hostname : ''
  } catch {
    // An address that can't be read is none.
  }

  // From another page of this site: the visit began there, and where it
  // came from isn't known here.
  if (site === location.hostname) return null

  return site || 'direct'
}

/** What a lookup says for the stats, as its headers. Said once: see above. */
function saying() {
  const headers = {}
  const from = cameFrom()

  if (from) headers['X-Stalki-From'] = from
  if (opened.size) headers['X-Stalki-Used'] = [...opened].join(',')

  opened.clear()

  return headers
}

// How many times a lookup is asked before giving up, and the wait between.
const TRIES = 3
const TRY_WAIT = 1500

/**
 * One lookup. Now and then the service answers that it is busy and to try
 * again shortly, or that Twitter didn't answer it, and a moment later it
 * does: so a lookup that got that is asked again before the failure is
 * passed on.
 */
async function request(path) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask(path)
    } catch (error) {
      if (error.code !== 'busy' || attempt === TRIES) throw error

      await new Promise(resolve => setTimeout(resolve, TRY_WAIT))
    }
  }
}

async function ask(path) {
  let response
  try {
    response = await fetch(`${BASE_URL}${path}`, { headers: saying() })
  } catch {
    throw new TwitterApiError('Could not reach the lookup service. Check your connection.', 'network')
  }

  if (response.status === 401 || response.status === 403) {
    throw new TwitterApiError('The lookup service rejected our credentials.', 'auth')
  }

  // Two things answer 429. The service, busy, says so with `error` and when
  // to try again, which is a moment away (the search's says so with
  // `message`). Our own cap on lookups (api/twitter.js) has none of them,
  // and waiting a moment doesn't lift it.
  if (response.status === 429) {
    const body = await response.json().catch(() => null)

    if (body?.error || body?.retry_after != null || body?.message) {
      throw new TwitterApiError('The lookup service is busy. Try again shortly.', 'busy')
    }

    // Everyone's lookups for the day are gone: a dialog says so. Each time
    // an account is asked for, and once for all the rest (more tweets on the
    // way down a page, say), which would otherwise bring it back and back.
    if (body?.spent) {
      useOutForToday().say({
        seconds: Number(response.headers.get('Retry-After')) || 0,
        again: path.startsWith('/user/info'),
      })

      throw new TwitterApiError('Out of lookups for today.', 'spent')
    }

    throw new TwitterApiError('The lookup service is rate limiting us. Try again shortly.', 'rate-limited')
  }

  // An account or a tweet that isn't there. An adult account is answered
  // the same way by our own go-between (api/twitter.js), which says so.
  if (response.status === 404) {
    const body = await response.json().catch(() => null)

    if (body?.adult) throw new TwitterApiError('Adult accounts are not shown.', 'adult')

    throw new TwitterApiError('Not found on Twitter.', 'not-found')
  }

  // The service passing on that Twitter didn't answer it (a 500 or a 503)
  // is busy too.
  if (!response.ok) {
    const busy = response.status === 500 || response.status === 503
    throw new TwitterApiError(`Lookup failed (${response.status}).`, busy ? 'busy' : 'http')
  }

  const body = await response.json().catch(() => null)

  // One thing (a profile, a tweet) comes wrapped with a `status`; a list
  // comes as it is, with none. A failure is `error` and what went wrong.
  if (!body || body.error || (body.status !== undefined && body.status !== 'success')) {
    const message = body?.error ?? body?.msg ?? body?.message ?? ''

    if (/not found|could not find/i.test(message)) {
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
 * Takes the account's id (profile.id), not its handle: the service finds
 * the timeline faster by it.
 *
 * The first page starts with the account's pinned tweet, whenever it was
 * written. Given its id (`pinnedId`, from the profile), it is taken out of
 * the page and handed back as `pinned`, to be shown as the pin, so it
 * needn't be asked for by itself.
 */
export async function fetchTweets(userId, { cursor, pinnedId } = {}) {
  const params = new URLSearchParams({ userId })
  if (cursor) params.set('cursor', cursor)

  const body = await request(`/user/tweets?${params}`)
  const raws = (body.tweets ?? []).filter(Boolean)
  const pin = !cursor && pinnedId && String(raws[0]?.id) === String(pinnedId) ? raws.shift() : null

  return { ...toPage(raws, body, cursor), pinned: normalizeTweet(pin) }
}

/**
 * A tweet as SocialData's search sends it, turned into the shape GetXAPI
 * sends, which is the one everything here reads (normalizeTweet(), the
 * replies, the oldest-first walk). What it reposts or quotes is nested the
 * same way, so it is turned the same way.
 *
 * The id is taken as text: as a number it is too long to be kept exactly.
 */
function fromSearch(raw, depth = 0) {
  if (!raw?.id_str || depth > 2) return null

  const user = raw.user

  return {
    id: raw.id_str,
    url: user?.screen_name ? `https://x.com/${user.screen_name}/status/${raw.id_str}` : '',
    // "2026-07-22T17:50:11.000000Z": see joinDate().
    createdAt: joinDate(raw.tweet_created_at),
    text: raw.full_text ?? raw.text ?? '',
    entities: raw.entities ?? {},
    media: (raw.entities?.media ?? []).map(item => ({
      id: item.id_str,
      media_key: item.media_key,
      type: item.type,
      url: item.media_url_https,
      short_url: item.url,
      expanded_url: item.expanded_url,
      alt_text: item.ext_alt_text,
      width: item.original_info?.width,
      height: item.original_info?.height,
      sizes: item.sizes,
      video_info: item.video_info,
    })),
    author: user && {
      id: user.id_str,
      name: user.name,
      userName: user.screen_name,
      profilePicture: user.profile_image_url_https,
    },
    replyCount: raw.reply_count,
    retweetCount: raw.retweet_count,
    likeCount: raw.favorite_count,
    viewCount: raw.views_count,
    conversationId: raw.conversation_id_str,
    inReplyToId: raw.in_reply_to_status_id_str,
    inReplyToUserId: raw.in_reply_to_user_id_str,
    retweeted_tweet: fromSearch(raw.retweeted_status, depth + 1),
    quoted_tweet: fromSearch(raw.quoted_status, depth + 1),
  }
}

/**
 * One page of a search, newest first, or for `Top` in X's own ranking.
 *
 * Asked of SocialData, not GetXAPI, whose own search turned every one down.
 * Its tweets come in another shape and its pages end another way (no next
 * cursor, rather than a `has_more`), so both are turned into GetXAPI's here.
 */
async function search(query, cursor, product = 'Latest') {
  const params = new URLSearchParams({ query, type: product })
  if (cursor) params.set('cursor', cursor)

  const body = await request(`/search?${params}`)
  const next = body.next_cursor || null

  return {
    tweets: (body.tweets ?? []).map(raw => fromSearch(raw)).filter(Boolean),
    next_cursor: next,
    has_more: Boolean(next),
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

  for (let pages = 1; pages < SLICE_MOST_PAGES && body.has_more && body.next_cursor; pages++) {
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
  note(null, { cursor, text, since, until, order })

  const { raws, nextCursor, hidden } = await accountPage(
    handle,
    '(filter:self_threads OR -filter:replies)',
    { cursor, text, order, since, until, joined, count },
  )

  return { tweets: raws.map(raw => normalizeTweet(raw)).filter(Boolean), nextCursor, hidden }
}

/** True when a feed is asked for as it comes: no words, no dates, newest first. */
function asItComes({ text, since, until, order }) {
  return !searchWords(text) && since == null && until == null && (order ?? 'recent') === 'recent'
}

/**
 * One page of the account's own posts with photos or videos, newest first
 * or in the order picked (see searchPage()): what X's Media tab lists.
 *
 * As it comes, that is the API's own list of an account's media. The list
 * takes no words, dates or order, so with any of them it is a search, which
 * reaches only what X's search has indexed, and leaves reposts and replies
 * out, as the timeline does. `text`, `since` and `until` keep it to the
 * words searched for and the dates picked (see narrowedTo()).
 *
 * Asked for only when the Media tab is opened, or all the media is asked
 * for, so a profile that is only looked at doesn't pay for it.
 */
export async function fetchMedia(handle, { cursor, text, since, until, order, joined, count } = {}) {
  note('media', { cursor, text, since, until, order })

  if (asItComes({ text, since, until, order })) {
    const params = new URLSearchParams({ userName: handle })
    if (cursor) params.set('cursor', cursor)

    const body = await request(`/user/media?${params}`)

    return toPage(body.media, body, cursor)
  }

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
// How many pages of an account's tweets and replies are read for one page of
// its replies, while none of them has a reply in it.
const REPLIES_PAGES = 5

/**
 * One page of the account's replies, newest first, from the API's list of
 * its tweets and replies: the replies in it, the account's own, without its
 * posts and reposts. An account that mostly posts can have a page with no
 * reply in it, which isn't the end, so the next is read, a few at most.
 */
async function repliesAsTheyCome(handle, cursor) {
  const theirs = handle.toLowerCase()

  for (let pages = 1; ; pages++) {
    const params = new URLSearchParams({ userName: handle })
    if (cursor) params.set('cursor', cursor)

    const body = await request(`/user/tweets_and_replies?${params}`)
    const raws = (body.tweets ?? []).filter(raw => raw?.inReplyToId
      && !raw.retweeted_tweet
      && raw.author?.userName?.toLowerCase() === theirs)
    const nextCursor = nextCursorOf(body, cursor)

    if (raws.length || !nextCursor || pages === REPLIES_PAGES) return { raws, nextCursor }

    cursor = nextCursor
  }
}
// How many of the tweets above a reply are asked for, one lookup each, when
// they didn't come with its replies or its thread.
const ABOVE_LOOKUPS = 6

/**
 * One page of the account's replies, newest first or in the order picked
 * (see searchPage()), each with what it answers: what X's Replies tab lists. There, a reply stands under the tweet
 * it answers, whoever wrote that, and a reply to one's own tweet counts too.
 *
 * Two lookups. As they come, the replies are picked out of the API's list
 * of the account's tweets and replies (see repliesAsTheyCome()). That list
 * takes no words, dates or order, so with any of them the replies come from
 * a search, which reaches only what X's search has indexed. What they
 * answer is then fetched by id, all in one batch.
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
  note('replies', { cursor, text, since, until, order })

  const { raws, nextCursor, hidden } = asItComes({ text, since, until, order })
    ? await repliesAsTheyCome(handle, cursor)
    : await accountPage(handle, 'filter:replies', { cursor, text, order, since, until, joined, count })

  const replies = raws.filter(raw => raw.inReplyToId)
  const byId = new Map(replies.map(raw => [String(raw.id), raw]))

  // A parent that is itself one of these replies is here already.
  const parents = [...new Set(replies.map(raw => String(raw.inReplyToId)))].filter(id => !byId.has(id))

  if (parents.length) {
    for (const raw of await rawTweets(parents)) byId.set(String(raw.id), raw)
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
 * What the tweet's page shows around the tweet: the conversation above it,
 * the rest of its thread and the first page of replies. The page sends the
 * reader to X for the replies past that.
 *
 * above — what a reply answers, what that answers, and so on up to the
 *         tweet that started it all, which comes first. It covers whoever
 *         wrote them, the author's own thread included.
 * below — the author's answer to this tweet, their answer to that, and so
 *         on to the end of their thread.
 * tweets — everyone else's replies to this tweet.
 *
 * `above` is empty for a tweet that answers nothing, and `below` for one
 * its author didn't carry on. A tweet that is gone (deleted, or a locked
 * account's) ends `above` there.
 *
 * One lookup for the replies. A tweet that carries its author's thread on
 * takes a second for the thread, whole, and what a reply answers is asked
 * for a tweet at a time, as far up as ABOVE_LOOKUPS goes. Everything that
 * comes back is put together and the conversation followed link by link, so
 * a tweet the replies came with isn't asked for again.
 */
export async function fetchConversation(tweet) {
  opened.add('tweet')

  const body = await request(`/tweet/replies?id=${encodeURIComponent(tweet.id)}`)

  const all = []
  const byId = new Map()
  const add = (raws) => {
    for (const raw of raws ?? []) {
      if (!raw?.id || byId.has(String(raw.id))) continue

      byId.set(String(raw.id), raw)
      all.push(raw)
    }
  }

  add(body.replies)

  const handle = tweet.author.handle.toLowerCase()
  const isAuthors = raw => raw?.author?.userName?.toLowerCase() === handle
  const seen = new Set([String(tweet.id)])

  // The author's thread, first tweet to last, asked for once at most. Not
  // having it leaves the thread as far as the replies show it.
  let threadRead = false
  const readThread = async () => {
    if (threadRead) return

    threadRead = true
    const thread = await request(`/tweet/thread?id=${encodeURIComponent(tweet.id)}`).catch(() => null)
    add(thread?.tweets)
  }

  if (tweet.continuesThread) await readThread()

  const above = []
  let parentId = tweet.inReplyTo
  let lookups = ABOVE_LOOKUPS

  while (parentId && !seen.has(parentId) && above.length < THREAD_MAX) {
    let parent = byId.get(parentId)

    if (!parent && lookups-- > 0) parent = await rawTweet(parentId).catch(() => null)
    if (!parent) break

    seen.add(parentId)
    above.unshift(parent)
    parentId = parent.inReplyToId ? String(parent.inReplyToId) : null
  }

  const below = []
  let current = String(tweet.id)

  while (below.length < THREAD_MAX) {
    const answer = () => all.find(raw => String(raw.inReplyToId) === current && isAuthors(raw))
    let next = answer()

    // The replies come with the author's first answer. If that one was
    // answered in turn, the thread may go on, and the thread says.
    if (!next && below.length && below.at(-1).replyCount > 0 && !threadRead) {
      await readThread()
      next = answer()
    }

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
  const next = body.has_more ? body.next_cursor : null

  // Being handed back the cursor that was just sent means the same as being
  // handed none.
  return next && next !== cursor ? next : null
}

/**
 * A tweet by its id as the API sends it, or null when X no longer serves it
 * (deleted, or the account went private).
 */
async function rawTweet(id) {
  const body = await request(`/tweet/detail?id=${encodeURIComponent(id)}`).catch((error) => {
    if (error.code === 'not-found') return null
    throw error
  })

  return body?.data?.id ? body.data : null
}

/**
 * Several tweets by their ids, in one lookup. Those X no longer serves are
 * left out, so the result is matched by id, not by place.
 */
async function rawTweets(ids) {
  if (ids.length === 1) return [await rawTweet(ids[0])].filter(Boolean)

  const body = await request(`/tweet/batch_detail?tweet_ids=${encodeURIComponent(ids.join(','))}`)
    .catch((error) => {
      if (error.code === 'not-found') return null
      throw error
    })

  return (body?.data?.tweets ?? []).filter(raw => raw?.id)
}

/** A single tweet by its id, or null when X no longer serves it. */
export async function fetchTweet(id) {
  return normalizeTweet(await rawTweet(id))
}
