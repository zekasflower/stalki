import { defineStore, acceptHMRUpdate } from 'pinia';

import { useTargetsStore } from './targets'

/**
 * Adds a page to a handle's feed in `feeds` (handle -> { tweets, nextCursor }),
 * starting the feed if this is its first page.
 *
 * X's cursors can hand back a tweet the previous page already had, so
 * anything seen before is dropped rather than rendered twice. A page that
 * adds nothing at all is treated as the end: paging on from there would only
 * spend requests on more of the same.
 *
 * `hidden` comes with a search's first page that found nothing because
 * Twitter's search leaves the account out (accountPage() in the API module),
 * and is kept with the feed, so the page can say that instead of "No tweets
 * found".
 */
function addPage(feeds, handle, { tweets, nextCursor, hidden }) {
  const key = handle.toLowerCase()
  const current = feeds[key] ?? { tweets: [], nextCursor: null }
  const seen = new Set(current.tweets.map(tweet => tweet.id))
  const fresh = tweets.filter(tweet => !seen.has(tweet.id))

  feeds[key] = {
    tweets: [...current.tweets, ...fresh],
    nextCursor: fresh.length ? nextCursor : null,
    ...(hidden || current.hidden ? { hidden: true } : {}),
  }
}

/**
 * As addPage, for the Replies tab, where each entry is a reply with the
 * tweets it answers in `above`.
 *
 * A run of the account's own replies can go past the end of a page: the
 * chain there stops at a reply of theirs, and the next page brings that same
 * reply as an entry of its own, with the rest above it. Shown as it comes,
 * the thread would be cut in two with that reply in both halves, so the rest
 * goes on top of the chain already there instead.
 *
 * Read oldest first it goes the other way: a reply already listed comes
 * again in a later one's `above`. The later one, with the whole chain, then
 * takes the earlier one's place.
 */
function addRepliesPage(feeds, handle, { tweets, nextCursor, hidden }) {
  const key = handle.toLowerCase()
  const current = feeds[key] ?? { tweets: [], nextCursor: null }

  const shown = new Set(current.tweets.flatMap(entry => entry.above.map(tweet => tweet.id)))
  // tweet id -> what this page has above it, for the ones a chain already shows
  const rest = new Map(tweets.filter(tweet => shown.has(tweet.id)).map(tweet => [tweet.id, tweet.above]))
  let grew = false

  // entry id -> the reply on this page that has it above, oldest first
  const listed = new Set(current.tweets.map(entry => entry.id))
  const carriedOn = new Map()
  for (const tweet of tweets) {
    const earlier = tweet.above.find(parent => listed.has(parent.id))
    if (earlier && !carriedOn.has(earlier.id)) carriedOn.set(earlier.id, tweet)
  }
  const placed = new Set(carriedOn.values())

  feeds[key] = {
    ...current,
    tweets: current.tweets.map((entry) => {
      const later = carriedOn.get(entry.id)
      if (later) {
        grew = true
        return later
      }

      const more = rest.get(entry.above[0]?.id)
      if (!more?.length) return entry

      grew = true
      return { ...entry, above: [...more, ...entry.above] }
    }),
  }

  addPage(feeds, handle, {
    tweets: tweets.filter(tweet => !rest.has(tweet.id) && !placed.has(tweet)),
    nextCursor,
    hidden,
  })

  // A page that only carried chains on still got somewhere: it isn't the end.
  if (grew && !feeds[key].nextCursor) feeds[key].nextCursor = nextCursor
}

/**
 * A tweet wherever the store already has it: fetched on its own, pinned, in
 * a feed, a thread or among replies, or reposted, quoted or answered by one
 * of those. Null when it is nowhere, and the tweet's page has to fetch it.
 */
function findTweet(state, id) {
  if (state.tweets[id]) return state.tweets[id]

  const lists = [
    Object.values(state.pinned),
    ...[state.timelines, state.media, state.repliesBy, state.replies]
      .flatMap(group => Object.values(group).map(feed => feed.tweets)),
    // The threads around the tweets whose pages were opened.
    ...Object.values(state.replies).flatMap(page => [page.above ?? [], page.below ?? []]),
  ]

  for (const list of lists) {
    for (const tweet of list) {
      // What a reply in the Replies tab answers comes with it, in `above`.
      const above = (tweet.above ?? []).flatMap(parent => [parent, parent.quoted])

      for (const candidate of [tweet, tweet.retweeted, tweet.quoted, tweet.retweeted?.quoted, ...above]) {
        if (candidate && String(candidate.id) === id) return candidate
      }
    }
  }

  return null
}

export const useGeneralStore = defineStore('general', {

  state: () => ({
    // handle (lowercased) -> profile, so looking a handle up twice is free
    profiles: {},
    // handle (lowercased) -> { tweets, nextCursor }: every page fetched so
    // far, plus where the next one starts. A null cursor means the API has
    // no more.
    //
    // With a search or dates on the profile, this feed and the two below are
    // kept once more for those, under the handle with the dates and then the
    // words after it ("nasa 2026-11-20..2026-11-25 artemis", either left
    // empty; see feedKey in useTargetFeeds). No handle has a space in it, so the
    // two never meet. Read in another order than the newest first, the handle
    // has the order after it ("nasa#oldest"), and no handle has a # either.
    timelines: {},
    // handle (lowercased) -> the same, for the Media tab: only the posts with
    // photos or videos. Absent until the tab is first opened.
    media: {},
    // handle (lowercased) -> the same, for the Replies tab: the account's
    // replies, each with the tweets it answers in `above` (fetchReplies).
    // Absent until the tab is first opened.
    repliesBy: {},
    // handle (lowercased) -> why its last lookup failed: 'not-found' or one of
    // the other TwitterApiError codes. The profile page shows that rather than
    // asking the API again. Trying again, or the profile arriving, clears it.
    failures: {},
    // handle (lowercased) -> the account's pinned tweet. Nothing here when it
    // has none or it couldn't be fetched.
    pinned: {},
    // tweet id -> a tweet fetched on its own, for a tweet's page opened
    // straight from its address. One reached from a feed is found there.
    tweets: {},
    // tweet id -> { above, below, tweets, nextCursor }: the rest of its
    // thread, and the first page of its replies, the only one its page shows
    // (fetchConversation).
    replies: {},
    // What was actually typed, plus the handle it resolved to, so the form
    // can show the wording back rather than the bare handle.
    query: { raw: '', handle: '' },
  }),

  getters: {
    profileFor: (state) => (handle) => state.profiles[handle.toLowerCase()] ?? null,

    // Null until the first page has arrived, so callers can tell "nothing
    // loaded" from "nothing posted".
    tweetsFor: (state) => (handle) => state.timelines[handle.toLowerCase()]?.tweets ?? null,

    nextCursorFor: (state) => (handle) => state.timelines[handle.toLowerCase()]?.nextCursor ?? null,

    // Null until the Media tab's first page has arrived.
    mediaFor: (state) => (handle) => state.media[handle.toLowerCase()]?.tweets ?? null,

    nextMediaCursorFor: (state) => (handle) => state.media[handle.toLowerCase()]?.nextCursor ?? null,

    // Null until the Replies tab's first page has arrived.
    repliesByFor: (state) => (handle) => state.repliesBy[handle.toLowerCase()]?.tweets ?? null,

    nextRepliesByCursorFor: (state) => (handle) => state.repliesBy[handle.toLowerCase()]?.nextCursor ?? null,

    failureFor: (state) => (handle) => state.failures[handle.toLowerCase()] ?? null,

    pinnedFor: (state) => (handle) => state.pinned[handle.toLowerCase()] ?? null,

    tweetFor: (state) => (id) => findTweet(state, String(id)),

    // Null until the replies have arrived.
    repliesFor: (state) => (id) => state.replies[String(id)] ?? null,

    // Only hand the raw text back for the handle it produced, so an unrelated
    // profile never shows someone else's search.
    queryFor: (state) => (handle) => (
      state.query.handle && state.query.handle.toLowerCase() === String(handle).toLowerCase()
        ? state.query.raw
        : ''
    ),
  },

  actions: {
    setProfile(profile) {
      const key = profile.handle.toLowerCase()

      this.profiles[key] = profile
      delete this.failures[key]

      // A target's row on the Targets page shows the account as it was last
      // seen, so seeing it now brings the row up to date.
      useTargetsStore().refresh(profile)
    },

    setFailure(handle, code) {
      this.failures[handle.toLowerCase()] = code || 'unknown'
    },

    clearFailure(handle) {
      delete this.failures[handle.toLowerCase()]
    },

    setPinned(handle, tweet) {
      this.pinned[handle.toLowerCase()] = tweet
    },

    setTweet(tweet) {
      this.tweets[String(tweet.id)] = tweet
    },

    setReplies(id, page) {
      this.replies[String(id)] = page
    },

    setTimeline(handle, { tweets, nextCursor }) {
      this.timelines[handle.toLowerCase()] = { tweets, nextCursor }
    },

    appendTimeline(handle, page) {
      addPage(this.timelines, handle, page)
    },

    // The first page as well as the rest: an empty first page means there
    // is no media, rather than a cursor to keep asking with.
    appendMedia(handle, page) {
      addPage(this.media, handle, page)
    },

    // As for the media: an empty first page means there are no replies.
    appendRepliesBy(handle, page) {
      addRepliesPage(this.repliesBy, handle, page)
    },

    rememberQuery(raw, handle) {
      this.query = { raw, handle }
    },
  },
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useGeneralStore, import.meta.hot));
}
