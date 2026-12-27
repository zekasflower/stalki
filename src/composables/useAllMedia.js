import { computed, ref, toRef, watch } from 'vue'

import { useBusy } from '@/composables/useBusy'
import { useMediaViewer, viewerItems } from '@/composables/useMediaViewer'
import { useQuery } from '@/composables/useQuery'
import { viewerQuery } from '@/composables/useViewerAddress'
import { useGeneralStore } from '@/stores/general'

// How far into the gallery a link is followed to the one it names, in pages
// of the feed, and for how long, since oldest first is slow to page. Past
// either it opens at its start.
const MAX_PAGES = 6
const LOOK_MS = 12_000

/*
 * "See all media", under the tabs: the viewer over everything the Media tab
 * lists, from the newest. It shows that tab's feed, kept to the words
 * searched for and the dates picked like the tab is, so the first page is
 * fetched here if the tab was never opened. The viewer asks for each next
 * one as the end of what it has comes near (MediaViewer), and it joins the
 * strip as it arrives.
 *
 * The address can ask for it too, opened at any of them (useViewerAddress).
 *
 * Paged with the feeds' own loadMore() and its state (useTargetFeeds). `tab`
 * set to Media goes back to the feed from a tweet's page.
 */
export function useAllMedia({ feedKey, profile, tab, loadMore, loadingMore, loadMoreFailed, recheckEnd }) {
  const store = useGeneralStore()
  const viewer = useMediaViewer()
  const { route, change } = useQuery()

  const allMedia = computed(() => (store.mediaFor(feedKey.value) ?? []).flatMap(viewerItems))
  // The feed whose media the viewer is paging through, while it is.
  const showingAllOf = ref(null)

  // Whether there is a next page to ask for. A page that fails ends it, as it
  // ends the Media tab's own paging until "Try again" there.
  const left = computed(() => (
    Boolean(store.nextMediaCursorFor(feedKey.value)) && !loadMoreFailed.media
  ))

  // What the viewer pages with.
  const allMediaPaging = {
    load: () => loadMore('media'),
    loading: toRef(loadingMore, 'media'),
    left,
  }

  // The first page is on its way, for this button or for the Media tab.
  const mediaOpening = computed(() => loadingMore.media && !store.mediaFor(feedKey.value))
  // Nothing to open: the tweets can't be read, or the feed came back empty.
  const noMedia = computed(() => (
    Boolean(profile.value?.isProtected) || store.mediaFor(feedKey.value)?.length === 0
  ))

  const busy = useBusy()

  /** The feed's next page, or the one already on its way for the Media tab. */
  function nextPage() {
    if (!loadingMore.media) return loadMore('media')

    return new Promise((resolve) => {
      const stop = watch(() => loadingMore.media, () => {
        stop()
        resolve()
      })
    })
  }

  /** Opens it, at the media the address calls `at` if given, unless it is no
   *  longer `wanted` by the time it is here. `pressed`: by the button, whose
   *  wait shows an ad where one is due (useBusy). */
  async function seeAllMedia(at = '', wanted = () => true, pressed = false) {
    const key = feedKey.value

    // A page that failed before, the first or a later one, is asked for again:
    // the click is the retry. For a later one, with the Media tab open, the
    // end of the feed is looked at again, or its "Try again" would be gone
    // with nothing asked for.
    if (loadMoreFailed.media) {
      loadMoreFailed.media = false
      recheckEnd()
    }

    const place = () => (at ? allMedia.value.findIndex(item => item.address === at) : 0)
    const missing = () => !store.mediaFor(key) || (place() < 0 && left.value)

    // The screen blurs under the drawing logo until the viewer opens: while
    // the media are fetched, and from the button for as long as its ad is
    // up, whatever is here already.
    const done = pressed
      ? busy.startWithAd('Loading media', { needed: missing() })
      : missing() ? busy.start('Loading media') : () => {}
    const started = Date.now()

    try {
      for (let page = 0; missing() && page < MAX_PAGES; page++) {
        if (page && Date.now() - started > LOOK_MS) break

        await nextPage()

        // Left for another feed meanwhile, or the first page didn't come.
        if (key !== feedKey.value || !store.mediaFor(key)) break
      }
    } finally {
      await done()
    }

    if (key !== feedKey.value || !wanted()) return

    // It didn't come. The Media tab is where that is said, with its
    // "Try again", so the reader is taken there.
    if (!store.mediaFor(key)) {
      change({ gallery: null, media: null })
      tab.value = 'media'
      return
    }

    if (!allMedia.value.length) return

    showingAllOf.value = key
    viewer.show(allMedia.value, place(), { paging: allMediaPaging, gallery: key })
  }

  watch(viewer.open, isOpen => {
    if (!isOpen) showingAllOf.value = null
  })

  watch([showingAllOf, allMedia], ([key, list]) => {
    if (!key || key !== feedKey.value) return

    if (list.length > viewer.items.value.length) viewer.items.value = list
  })

  // Asked for by the address: on arriving from a link, after a reload, or
  // going forward to it again. It needs the account, to ask for its media.
  watch([() => viewerQuery(route.query).all, () => profile.value?.handle], async ([asked, handle]) => {
    if (!asked || !handle) return
    // Opened by hand, and the address has only followed.
    if (viewer.open.value) return

    const wanted = () => viewerQuery(route.query).all && profile.value?.handle === handle

    if (!noMedia.value) await seeAllMedia(viewerQuery(route.query).media, wanted)

    // Nothing to show after all.
    if (!viewer.open.value && wanted()) {
      change({ gallery: null, media: null })
    }
  }, { immediate: true })

  // What the page gets is the button's.
  return { seeAllMedia: () => seeAllMedia('', () => true, true), mediaOpening, noMedia }
}
