<script setup>
import { Analytics } from '@vercel/analytics/vue'
import { useHead } from '@unhead/vue'

import BaseLayout from './layout/BaseLayout.vue'

// Visits are counted only on the live site. In development the package
// would fetch a debug script from outside and log every page to the console.
const live = import.meta.env.PROD

// A profile's address can hold the words its tweets were searched for. Those
// are the visitor's own business, so they are left out of what is counted.
function withoutSearch(event) {
  const url = new URL(event.url)
  url.searchParams.delete('search')

  return { ...event, url: url.href }
}

// The tab's name on a page that sets none of its own, the 404 page say.
useHead({ title: 'Stalki' })
</script>

<template>
  <BaseLayout />

  <!-- Vercel's visitor stats: no cookies, and nothing drawn on the page. -->
  <Analytics v-if="live" :before-send="withoutSearch" />
</template>
