import { ref, shallowRef } from 'vue'

// One viewer for the whole app (MediaViewer, in the layout): whichever tweet
// or card opens it hands over what to show.
const open = ref(false)
const items = shallowRef([])
const index = ref(0)
// For a list that is still arriving (all of an account's media, a page at a
// time), from whoever opened it: `load()` asks for the next part, and the
// refs `loading` and `left` say whether one is on its way and whether any
// remains. Null for a list that is whole.
const more = shallowRef(null)
// The feed whose media these are, by the key the store keeps it under, when
// they are a profile's whole gallery rather than one tweet's.
const gallery = ref(null)

/**
 * What a tweet brings to the viewer: its own media, or, for a quote with
 * none, what it quotes, as a card shows it. Each knows whose it is, and how
 * the page's address names it (useViewerAddress): the tweet's id, with its
 * place after it from the second on, "123-2".
 */
export function viewerItems(tweet) {
  const owner = tweet.media.length ? tweet : (tweet.quoted ?? tweet)

  return owner.media.map((item, i) => ({
    ...item,
    key: `${owner.id}:${item.id}`,
    tweetId: owner.id,
    address: i ? `${owner.id}-${i + 1}` : String(owner.id),
    handle: owner.author.handle,
  }))
}

export function useMediaViewer() {
  /**
   * Opens the viewer on `list` (from viewerItems), at `start`. `paging` is
   * for a list with more to come (see `more`): the opener appends to `items`
   * as it arrives. `gallery` is the feed they are all the media of, if they
   * are.
   */
  function show(list, start = 0, { paging = null, gallery: feed = null } = {}) {
    if (!list.length) return

    items.value = list
    index.value = Math.min(Math.max(start, 0), list.length - 1)
    more.value = paging
    gallery.value = feed
    open.value = true
  }

  return { open, items, index, more, gallery, show }
}
