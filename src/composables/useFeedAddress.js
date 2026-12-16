import { computed, ref, watch } from 'vue'

import { textOf, useQuery } from '@/composables/useQuery'

// The first of each is how a profile opens, and is left out of the address.
const TABS = ['tweets', 'replies', 'media']
const VIEWS = ['list', 'grid']
const SORTS = ['recent', 'popular', 'oldest']

// List or grid, as last picked. Kept out here, so the next profile is laid
// out the same way, though its address says nothing about it yet.
const lastView = ref(VIEWS[0])

/** The one of `values` that `value` names, however it's capitalized. */
function pick(value, values) {
  const text = textOf(value).toLowerCase()
  return values.includes(text) ? text : null
}

/*
 * How a profile's feed is shown, kept in its address (utils/feedQuery has the
 * keys), so a link or a reload opens it that way. `tab`, `view` and `sort`
 * can be set, and `set()` takes the rest.
 *
 * Set on a tweet's page (`tweetId`), where the tabs still show how the feed
 * was left, any of them goes back to the feed of `handle`'s profile, opened
 * that way.
 */
export function useFeedAddress({ handle, tweetId }) {
  const { route, change } = useQuery()

  function set(changes) {
    if (!tweetId.value) return change(changes)

    return change(
      { ...changes, gallery: null, media: null },
      { push: true, to: { name: 'target', params: { username: handle.value } } }
    )
  }

  const tab = computed({
    get: () => pick(route.query.tab, TABS) ?? TABS[0],
    set: value => set({ tab: value === TABS[0] ? null : value }),
  })

  const sort = computed({
    get: () => pick(route.query.sortBy, SORTS) ?? SORTS[0],
    set: value => set({ sortBy: value === SORTS[0] ? null : value }),
  })

  const view = computed({
    get: () => pick(route.query.view, VIEWS) ?? lastView.value,
    set: (value) => {
      lastView.value = value
      set({ view: value === VIEWS[0] ? null : value })
    },
  })

  // A link's layout is the one last picked, as if pressed. A profile reached
  // without one takes the last, and its address says so from then on.
  watch([() => route.path, () => route.query.view], () => {
    if (!route.params.username) return

    const asked = pick(route.query.view, VIEWS)

    if (asked) lastView.value = asked
    else if (lastView.value !== VIEWS[0]) change({ view: lastView.value })
  }, { immediate: true })

  // What the tweets are kept to, as the address has it: useFeedSearch and
  // useDateRange make sense of them.
  const search = computed(() => textOf(route.query.search))
  const from = computed(() => textOf(route.query.from))
  const to = computed(() => textOf(route.query.to))

  return { tab, view, sort, search, from, to, set }
}
