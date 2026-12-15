<script setup>
import { Analytics } from '@vercel/analytics/vue'
import { useHead } from '@unhead/vue'

import BaseLayout from './layout/BaseLayout.vue'

// Visits are counted only on the live site. In development the package
// would fetch a debug script from outside and log every page to the console.
const live = import.meta.env.PROD

// The tab's name on a page that sets none of its own, the 404 page say.
useHead({ title: 'Stalki' })
</script>

<template>
  <BaseLayout />

  <!-- Vercel's visitor stats: no cookies, and nothing drawn on the page. -->
  <Analytics v-if="live" />
</template>
