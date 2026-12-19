import { computed, nextTick, onBeforeUnmount, reactive, watch } from 'vue'

import { fetchMedia, fetchReplies, fetchTweets, searchTweets } from '@/api/twitter'
import { useGeneralStore } from '@/stores/general'

/**
 * The profile page's three feeds and their paging: the open `tab` of
 * `username`'s account (`profile`), kept to the `words` searched for and the
 * `dates` picked, in the `sort` picked: recent, popular or oldest (see
 * searchPage() in the API module). `view` is the layout, list or grid, and
 * `sentinel` the element after the last tweet.
 */
export function useTargetFeeds({ username, profile, tab, view, words, dates, sort, sentinel }) {
  const store = useGeneralStore()

  // What the feeds are kept to, as the searches take it: the words, and the
  // dates as moments. Nothing when there are neither, and the feeds are the
  // account's own.
  const limits = computed(() => (words.value || dates.value
    ? { text: words.value || undefined, since: dates.value?.since, until: dates.value?.until }
    : null))

  // What the store keeps the open feeds under: the handle, with the dates and
  // then the words after it once there are either. Each is a feed of its own,
  // so going back to one, or to none, costs nothing. In lower case, as the
  // store keeps it: the same words in other capitals are the same feed, and a
  // page already out for it must be seen as out, not paid for a second time.
  // Read in another order than the newest first, a feed is kept apart under
  // the handle with the order after it ("nasa#oldest").
  const feedKey = computed(() => {
    const account = sort.value === 'recent' ? username.value : `${username.value}#${sort.value}`

    return (limits.value ? [account, dates.value?.key ?? '', words.value].join(' ') : account).toLowerCase()
  })

  // The timeline is newest first, and can't be asked for words or dates. With
  // any of them the Tweets tab is a search, like the other two tabs.
  const searched = computed(() => Boolean(limits.value) || sort.value !== 'recent')

  // What a search needs for the order picked: the order, and for oldest
  // first the account's first day and how much it has tweeted.
  const ordering = account => ({ order: sort.value, joined: account.joinedAt, count: account.tweets })

  /*
   * Each tab's feed: what it has so far (null until its first page arrives),
   * where its next page starts, whether it is empty because Twitter's search
   * leaves the account out, and how a page is fetched and kept. The
   * timeline, the replies with what they answer, and the posts with photos
   * and videos. Each is listed and kept under the feed's key, and fetched for
   * the words searched for and the dates picked, if any.
   */
  const FEEDS = {
    tweets: {
      list: key => store.tweetsFor(key),
      cursor: key => store.nextCursorFor(key),
      hidden: key => Boolean(store.timelines[key]?.hidden),
      fetch: (account, cursor) => (searched.value
        ? searchTweets(account.handle, { cursor, ...limits.value, ...ordering(account) })
        : fetchTweets(account.id, { cursor, pinnedId: account.pinnedTweetId })),
      append: (key, page) => store.appendTimeline(key, page),
    },
    replies: {
      list: key => store.repliesByFor(key),
      cursor: key => store.nextRepliesByCursorFor(key),
      hidden: key => Boolean(store.repliesBy[key]?.hidden),
      fetch: (account, cursor) => fetchReplies(account.handle, { cursor, ...limits.value, ...ordering(account) }),
      append: (key, page) => store.appendRepliesBy(key, page),
    },
    media: {
      list: key => store.mediaFor(key),
      cursor: key => store.nextMediaCursorFor(key),
      hidden: key => Boolean(store.media[key]?.hidden),
      fetch: (account, cursor) => fetchMedia(account.handle, { cursor, ...limits.value, ...ordering(account) }),
      append: (key, page) => store.appendMedia(key, page),
    },
  }

  /** What the open tab lists. */
  const feed = computed(() => FEEDS[tab.value].list(feedKey.value) ?? [])

  // The open tab found nothing because Twitter's search leaves this account
  // out, not because there is nothing (accountPage() in the API module).
  const hiddenFromSearch = computed(() => FEEDS[tab.value].hidden(feedKey.value))

  /**
   * The list's entries: a tweet on its own, or the parts of a thread the
   * timeline sent (its first tweet and its latest ones, as X lists them), kept
   * together in thread order. FeedThread fills in the middle.
   */
  const feedGroups = computed(() => {
    const groups = []

    for (const item of feed.value) {
      const group = groups.at(-1)
      const last = group?.at(-1)

      const sameThread = last && !last.retweeted && !item.retweeted
        && item.conversation && item.conversation === last.conversation
        && item.author.handle === last.author.handle
        && (item.continuesThread || last.continuesThread)

      if (sameThread) group.push(item)
      else groups.push([item])
    }

    // Ids grow with time, and a thread is written in order.
    const byAge = (a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1)
    return groups.map(group => (group.length > 1 ? [...group].sort(byAge) : group))
  })

  /*
   * Paging. The page itself scrolls, so the wheel works wherever the pointer
   * is, while the profile column stays pinned beside the tweets. A sentinel
   * sits after the last tweet. When it comes within reach the next page of
   * the open tab is fetched and appended, until the API says there is no more.
   * The timeline's first page comes with the profile (see load() in
   * useProfileLoader); the other tabs' is fetched the same way as the rest,
   * the first time the tab is open, and so is every tab's for the words
   * searched for or the dates picked. "See all media" pages the Media tab's
   * feed too, whichever tab is open.
   */
  // The pages on their way, each as its tab and feed. Each tab pages on its
  // own: one loading doesn't hold the other up. Nor does a page still out for
  // a search or dates since changed. That one is kept for its own feed when it
  // comes, and the feed now open asks for its own.
  const pagesOut = reactive(new Set())
  const loadingMore = reactive({
    tweets: computed(() => pagesOut.has(`tweets ${feedKey.value}`)),
    replies: computed(() => pagesOut.has(`replies ${feedKey.value}`)),
    media: computed(() => pagesOut.has(`media ${feedKey.value}`)),
  })
  // Set when a page fails to arrive. That tab's paging then waits for
  // "Try again" rather than asking again on every scroll.
  const loadMoreFailed = reactive({ tweets: false, replies: false, media: false })
  let endWatcher = null

  async function loadMore(which = tab.value) {
    const key = feedKey.value
    const out = `${which} ${key}`
    const account = store.profileFor(username.value)

    if (!account || account.isProtected || pagesOut.has(out) || loadMoreFailed[which]) return

    const source = FEEDS[which]
    const cursor = source.cursor(key)
    const notAskedFor = (which !== 'tweets' || searched.value) && !source.list(key)

    if (!cursor && !notAskedFor) return

    pagesOut.add(out)

    try {
      source.append(key, await source.fetch(account, cursor))
    } catch {
      // Only if the reader is still on the feed it was for.
      if (key === feedKey.value) loadMoreFailed[which] = true
    } finally {
      pagesOut.delete(out)
    }

    // Also after a failure: if it was for a profile, tab, search or dates
    // since left, the feed now on screen may be waiting at its end. (After one
    // for this feed, loadMore() declines until "Try again".)
    recheckEnd()
  }

  function tryMoreAgain() {
    loadMoreFailed[tab.value] = false
    loadMore()
  }

  // Another profile, or other words or dates, are other feeds: a page that
  // failed for the last ones says nothing about these.
  function resetFailures() {
    loadMoreFailed.tweets = false
    loadMoreFailed.replies = false
    loadMoreFailed.media = false
  }

  // A feed's first page didn't come: the Replies or Media tab's, or any tab's
  // for a search, the dates or an order picked. (The timeline's own comes
  // with the profile.) With no posts to end, its failure stands where they would be,
  // laid out like a profile that wouldn't load, rather than as "Couldn't load
  // more" at the end of the feed.
  const firstPageFailed = computed(() => (
    (tab.value !== 'tweets' || searched.value)
    && loadMoreFailed[tab.value] && !FEEDS[tab.value].list(feedKey.value)
  ))

  const couldntLoad = computed(() => ({
    tweets: 'Couldn’t load tweets',
    replies: 'Couldn’t load replies',
    media: 'Couldn’t load media',
  }[tab.value]))

  // The open feed's first page is still to come: the timeline's with the
  // profile, or any other's as soon as the end of the feed is in reach,
  // which with nothing in it yet is at once.
  const firstPageLoading = computed(() => (
    !profile.value?.isProtected && !FEEDS[tab.value].list(feedKey.value) && !firstPageFailed.value
  ))

  // The grid's cards on their way: two rows for a first page, one for each
  // page after it.
  const shimmerCards = computed(() => {
    if (firstPageLoading.value) return 6

    return loadingMore[tab.value] ? 3 : 0
  })

  // For screen readers: a feed's first page isn't "more" of anything.
  const loadingLabel = computed(() => {
    if (FEEDS[tab.value].list(feedKey.value)) return 'Loading more tweets'

    return { tweets: 'Loading tweets', replies: 'Loading replies', media: 'Loading media' }[tab.value]
  })

  /**
   * The observer only reports changes. After the list grows (or first loads)
   * the sentinel can still be in reach, so make it look again; if there is
   * nothing more to fetch, loadMore() simply declines.
   */
  async function recheckEnd() {
    await nextTick()
    if (!endWatcher || !sentinel.value) return

    endWatcher.unobserve(sentinel.value)
    endWatcher.observe(sentinel.value)
  }

  // The timeline's first page arrives with the profile's lookup, not by
  // paging, and takes the place of the shimmer, which kept the end in reach
  // all along: the observer saw no change to report.
  watch(() => FEEDS[tab.value].list(feedKey.value), () => recheckEnd())

  // Opened straight on another tab, search or order, by a link or a reload,
  // the feed asks for its own first page, which takes the account: until that
  // was here there was nothing to ask for.
  watch(() => profile.value?.id, () => recheckEnd())

  // The feed column only exists while the page is ready, and is built anew
  // each time it comes back, so the observer watches whichever sentinel is on
  // the page. It is built again for the other layout too, which starts at a
  // different distance.
  watch([sentinel, view], ([target, layout]) => {
    endWatcher?.disconnect()
    endWatcher = null

    if (!target) return

    endWatcher = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) loadMore() },
      // The list starts a screen or so early, so the next page is usually
      // there before the reader reaches the bottom. A page of the grid is only
      // about a screen tall, so starting that early would fetch its second
      // page before any scrolling: there it starts about a row early.
      { rootMargin: layout === 'grid' ? '200px 0px' : '600px 0px' }
    )
    endWatcher.observe(target)
  }, { flush: 'post' })

  onBeforeUnmount(() => endWatcher?.disconnect())

  return {
    limits,
    feedKey,
    searched,
    FEEDS,
    feed,
    hiddenFromSearch,
    feedGroups,
    loadingMore,
    loadMoreFailed,
    loadMore,
    tryMoreAgain,
    resetFailures,
    recheckEnd,
    firstPageFailed,
    firstPageLoading,
    couldntLoad,
    shimmerCards,
    loadingLabel,
  }
}
