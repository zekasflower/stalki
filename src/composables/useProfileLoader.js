import { computed, watch } from 'vue'

import { fetchProfile, fetchTweet, fetchTweets } from '@/api/twitter'
import { useGeneralStore } from '@/stores/general'

// Handles with a lookup out, so arriving twice doesn't ask twice. Kept
// outside the component so it outlives it: leaving the page mid-lookup and
// coming back finds the first lookup still counted.
const inFlight = new Set()

/**
 * The profile page's account, as the store holds it for `username`: its
 * profile, first tweets and pinned tweet, fetched whenever any is missing.
 * `tweetId` is set on a tweet's page, which has no feed to fetch.
 */
export function useProfileLoader(username, tweetId) {
  const store = useGeneralStore()

  const profile = computed(() => store.profileFor(username.value))
  const tweets = computed(() => store.tweetsFor(username.value) ?? [])
  const pinned = computed(() => store.pinnedFor(username.value))
  const failure = computed(() => store.failureFor(username.value))

  /**
   * What the page shows, worked out from what the store holds for this handle:
   *
   *   loading    the profile is still on its way: the shimmer stands in its
   *              place, and in the feed's
   *   ready      it is here. Its first tweets may still be on their way, but
   *              they have the feed's own shimmer, so the profile doesn't
   *              wait for them.
   *   not-found  there is no such account
   *   adult      it is an adult account, which isn't shown (api/twitter.js)
   *   failed     the lookup went wrong some other way, the profile's or its
   *              first tweets'
   *
   * Being derived, it can't be set by a lookup still running for a profile
   * that has since been left.
   */
  const status = computed(() => {
    if (failure.value) return ['not-found', 'adult'].includes(failure.value) ? failure.value : 'failed'

    return profile.value ? 'ready' : 'loading'
  })

  // What this handle still needs, with nothing failed: the profile, or the
  // first page of its tweets. A protected account's tweets can't be read, and
  // a tweet's page has no feed: that waits for the way back to it.
  const missing = computed(() => !failure.value && (
    !profile.value
    || (!tweetId.value && !profile.value.isProtected && !store.tweetsFor(username.value))
  ))

  /** Arriving from the form the profile is already cached; a direct load or a
   *  refresh has to fetch it. Either way it only ever costs one lookup.
   *  The timeline is asked for by account id, so it waits for the profile.
   *  The pinned tweet is asked for alongside it, and the feed waits for both,
   *  so the pin is in place when it appears rather than pushing it down
   *  afterwards. */
  async function load(handle) {
    if (!handle) return

    const key = handle.toLowerCase()
    if (inFlight.has(key)) return

    inFlight.add(key)

    try {
      let account = store.profileFor(handle)

      if (!account) {
        account = await fetchProfile(handle)
        store.setProfile(account)
      }

      // Not on a tweet's page, which doesn't show the feed. Asked once the
      // profile is here, so moving from the tweet to the feed meanwhile still
      // gets the feed.
      if (!tweetId.value && !account.isProtected && !store.tweetsFor(handle)) {
        // The timeline's first page comes with the pin. One that didn't
        // (the pin is gone, or was only just changed) is asked for by itself.
        const timeline = await fetchTweets(account.id, { pinnedId: account.pinnedTweetId })

        if (timeline.pinned) store.setPinned(handle, timeline.pinned)
        else await loadPinned(handle, account)

        store.setTimeline(handle, timeline)
      }
    } catch (error) {
      store.setFailure(handle, error?.code)
    } finally {
      inFlight.delete(key)
    }
  }

  /** Fetches the account's pinned tweet, if it has one and it isn't here
   *  already. A pin that can't be fetched just isn't shown. */
  async function loadPinned(handle, account) {
    if (!account.pinnedTweetId || store.pinnedFor(handle)) return

    // Its own page may have been open already (a shared link to it), which
    // fetched it whole: that one is used rather than paid for again.
    const id = String(account.pinnedTweetId)
    const tweet = store.tweets[id] ?? await fetchTweet(id).catch(() => null)
    if (tweet) store.setPinned(handle, tweet)
  }

  // Whenever this handle is missing something and nothing has failed, go and
  // get it: on arrival, on moving to another profile, on coming back from a
  // tweet's page to a feed not fetched yet, and after "Try again".
  watch([username, missing], ([handle, isMissing]) => {
    if (isMissing) load(handle)
  }, { immediate: true })

  function tryAgain() {
    store.clearFailure(username.value)
  }

  return { profile, tweets, pinned, failure, status, tryAgain }
}
