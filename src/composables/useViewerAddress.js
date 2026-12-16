import { computed, onBeforeUnmount, watch } from 'vue'

import { fetchTweet } from '@/api/twitter'
import { useBusy } from '@/composables/useBusy'
import { useMediaViewer, viewerItems } from '@/composables/useMediaViewer'
import { textOf, useQuery } from '@/composables/useQuery'
import { useBookmarksStore } from '@/stores/bookmarks'
import { useGeneralStore } from '@/stores/general'
import { once } from '@/utils/once'

// Stepping quickly through the media, only the one stopped at goes to the
// address: a browser turns down too many changes to it in a row.
const SETTLE_MS = 400

/** What a query asks the viewer to show: `all` for the profile's whole
 *  gallery, and the `media` to show, by its address (viewerItems). */
export function viewerQuery(query) {
  return { all: textOf(query.gallery).toLowerCase() === 'all', media: textOf(query.media).toLowerCase() }
}

/*
 * The viewer's place in the address, so a link or a reload opens it where it
 * was: `gallery=all` for a profile's whole gallery, `media` for the one
 * showing, both while the gallery is past its start. Opening it is a step in
 * the browser's history, so Back closes it and leaves the page as it is.
 *
 * A tweet's media are opened from the address here, on any page. The gallery
 * takes the profile's feed, so its page opens it (useAllMedia), and so do the
 * profile's picture and banner (ProfileHeader).
 */
export function useViewerAddress() {
  const { open, items, index, gallery, show } = useMediaViewer()
  const { route, router, change } = useQuery()
  const general = useGeneralStore()
  const bookmarks = useBookmarksStore()
  const busy = useBusy()

  // Both as text, to compare: what the address asks for, and what is shown.
  const written = ({ all, media }) => (all || media ? `${all ? 'all' : ''} ${media}` : '')

  const asked = computed(() => written(viewerQuery(route.query)))

  const shown = computed(() => {
    const item = items.value[index.value]
    if (!open.value || !item) return ''

    const all = Boolean(gallery.value)
    return written({ all, media: all && index.value === 0 ? '' : item.address })
  })

  const CLEARED = { gallery: null, media: null }

  function write(options) {
    const [all, media] = shown.value.split(' ')
    change({ gallery: all, media }, options)
  }

  /** Closed here: a step back when the page without the viewer is the one
   *  before, or Back would lead to it twice. */
  function leave() {
    const back = window.history.state?.back

    // Both resolved from their parts, so the same query reads the same
    // however the address was typed.
    const addressOf = ({ path, query }) => router.resolve({ path, query }).fullPath
    const { gallery: _, media: __, ...query } = route.query

    if (back && addressOf(router.resolve(back)) === addressOf({ path: route.path, query })) router.back()
    else change(CLEARED)
  }

  let settling = null

  watch(shown, (now, before) => {
    clearTimeout(settling)

    if (now === asked.value) return

    if (!now) leave()
    else if (!before) write({ push: !asked.value })
    else settling = setTimeout(write, SETTLE_MS)
  })

  onBeforeUnmount(() => clearTimeout(settling))

  /** Opens a tweet's media, at the one the address names. */
  async function openMedia(media) {
    const [, id, place = 1] = /^(\d+)(?:-(\d+))?$/.exec(media) ?? []
    if (!id) return

    const before = asked.value
    let tweet = general.tweetFor(id) ?? bookmarks.find(id)

    if (!tweet) {
      // Not among what the page has fetched so far: it is looked up by itself,
      // behind the blur and the drawing logo.
      const done = busy.start('Loading media')

      try {
        tweet = await once(`tweet:${id}`, () => fetchTweet(id))
        if (tweet) general.setTweet(tweet)
      } catch {
        // Nothing to open, as when it was deleted.
      } finally {
        done()
      }

      if (asked.value !== before) return
    }

    const list = tweet ? viewerItems(tweet) : []

    if (list.length) show(list, Number(place) - 1)
    else change(CLEARED)
  }

  watch(asked, (now) => {
    if (now === shown.value) return

    if (!now) {
      open.value = false
      return
    }

    const { all, media } = viewerQuery(route.query)
    if (!all) openMedia(media)
  }, { immediate: true })
}
