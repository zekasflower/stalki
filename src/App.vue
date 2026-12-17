<script setup>
import { Analytics } from '@vercel/analytics/vue'
import { useHead } from '@unhead/vue'
import { ref } from 'vue'
import { useRouter } from 'vue-router'

import BaseLayout from './layout/BaseLayout.vue'

// Visits are counted only on the live site. In development the package
// would fetch a debug script from outside and log every page to the console.
//
// Not before the router knows which page was opened: until then every page is
// "/" to it, and a link to a profile would count as a visit to the homepage.
const live = ref(false)
if (import.meta.env.PROD) useRouter().isReady().then(() => { live.value = true })

// What is counted is a page opened, by its path. The query holds how that page
// is shown (its tab, its sort, the photo open in the gallery), and Vercel's
// component reports each change to it as another visit, so those are dropped.
// The words a profile was searched for are the visitor's own business, and
// are left out of the address sent.
let counted = null

function pagesOnly(event) {
  const url = new URL(event.url)

  if (event.type === 'pageview') {
    if (url.pathname === counted) return null
    counted = url.pathname
  }

  url.searchParams.delete('search')

  return { ...event, url: url.href }
}

// The tab's name on a page that sets none of its own, the 404 page say.
useHead({ title: 'Stalki' })
</script>

<template>
  <BaseLayout />

  <!-- Vercel's visitor stats: no cookies, and nothing drawn on the page. -->
  <Analytics v-if="live" :before-send="pagesOnly" />
</template>
