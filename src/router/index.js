import { createMemoryHistory, createRouter, createWebHistory } from 'vue-router'
import * as v from 'valibot'

import { accountSchema } from '@/utils/handle'

// A part of an address as it reads, or as it came when it doesn't decode.
function decoded(part) {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

// The 404 page, with the address left as it was typed. (The router encodes
// the parts again, so they go in decoded.)
function notFound(to) {
  return {
    name: 'not-found',
    params: { pathMatch: to.path.slice(1).split('/').map(decoded) },
    query: to.query,
    hash: to.hash,
  }
}

/**
 * A typed or pasted address skips the form, so the form's check runs here
 * too: anything that can't be a handle gets the 404 page instead of
 * spending a lookup, and "@name" settles on the bare handle.
 */
function checkHandle(to) {
  const result = v.safeParse(accountSchema, to.params.username)

  if (!result.success) return notFound(to)

  if (result.output !== to.params.username) {
    return {
      name: to.name,
      params: { ...to.params, username: result.output },
      query: to.query,
      hash: to.hash,
      replace: true,
    }
  }
}

/** The same for a word at the root that isn't one of the guides. */
async function checkGuide(to) {
  const { guideFor } = await import('@/guides')

  if (!guideFor(to.params.slug)) return notFound(to)
}

// One component for both, so moving between a profile's feed and one of its
// tweets keeps the profile on screen instead of building the page again.
const TargetPage = () => import('@/views/TargetPage.vue')

const routes = [
  {
    path: '/',
    component: () => import('@/views/homepage.vue'),
  },

  // How its feed is shown is in the query: utils/feedQuery has the keys, and
  // useViewerAddress the viewer's.
  {
    path: '/target/:username',
    name: 'target',
    component: TargetPage,
  },

  // A tweet and its replies, beside the profile it was opened from.
  // Anything but a number for the id gets the 404 page, with the other
  // addresses the app doesn't know.
  {
    path: '/target/:username/tweet/:tweetId(\\d+)',
    name: 'tweet',
    component: TargetPage,
  },

  // The accounts saved with the Target button.
  {
    path: '/targets',
    name: 'targets',
    component: () => import('@/views/TargetsPage.vue'),
  },

  // The tweets saved with the bookmark button.
  {
    path: '/bookmarks',
    name: 'bookmarks',
    component: () => import('@/views/BookmarksPage.vue'),
  },

  // The guides, at the root: /see-someones-first-tweet. Which ones there are
  // is checked below, against the files in content/guides. The addresses
  // above win over this one, and scripts/guides.js keeps a guide from being
  // called any of them.
  {
    path: '/:slug([a-z0-9-]+)',
    name: 'guide',
    component: () => import('@/views/SearchPage.vue'),
  },

  // Any other address.
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('@/views/NotFoundPage.vue'),
  },
]

const router = createRouter({
  // Where the guides are written out (src/entry-server.js) there is no
  // address bar.
  history: import.meta.env.SSR ? createMemoryHistory() : createWebHistory(),
  routes,
  // Back and forward return to where the page was; anywhere new starts at
  // the top. The same page with another query is still that page, shown
  // another way, and sees to its own place (TargetPage).
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition

    return to.path === from.path ? false : { top: 0 }
  },
})

// On every move to a profile or a tweet, not only on entering the route: going
// from one profile to another stays in the same route, and would skip a check
// placed on the route itself.
router.beforeEach((to) => {
  if (to.name === 'target' || to.name === 'tweet') return checkHandle(to)
  if (to.name === 'guide') return checkGuide(to)
})

// The address last loaded in full for a missing page file, so one that is
// still missing after that isn't loaded over and over.
const RELOADED_KEY = 'stalk:reloaded'

function reloadedFor(address) {
  try {
    if (sessionStorage.getItem(RELOADED_KEY) === address) return true
    sessionStorage.setItem(RELOADED_KEY, address)
  } catch {
    // Storage off: the address check below still stops a loop.
  }

  return false
}

// A tab left open across a deploy asks for page files that are gone. Loading
// the wanted address in full brings the new build. Only when moving within
// the app: on a direct load the address is already this one, and loading it
// again would go round in circles.
router.onError((error, to) => {
  const stale = /dynamically imported module|module script failed|unable to preload css/i.test(error?.message ?? '')
  if (!stale || !to?.fullPath) return

  const here = window.location.pathname + window.location.search + window.location.hash
  if (to.fullPath === here || to.fullPath === router.resolve(here).fullPath) return

  if (!reloadedFor(to.fullPath)) window.location.assign(to.fullPath)
})

// A page that opened fine may be loaded in full again after a later deploy.
router.afterEach((to, from, failure) => {
  if (failure) return

  try {
    sessionStorage.removeItem(RELOADED_KEY)
  } catch {
    // Nothing was kept.
  }
})

export default router