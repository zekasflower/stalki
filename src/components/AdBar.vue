<!--
  A phone's banner at the foot of the screen (src/utils/ads.js): the small
  one, 320x50, in a bar of the page's color that stays put while the page
  scrolls. Over it, a line with an X at its end to send the bar away: beside
  the ad there is no room for one on a narrow phone, and nothing of the page
  is covered this way. The X is the search field's own.

  The bar is 74px tall from the start, the line's 24 and the ad's 50, and
  says whether it is up, so the page can end clear of it: a profile's
  (TargetPage.vue) and the homepage, the two it is on.

  It goes by itself when there is no ad to show: its script blocked, or run
  with nothing come of it. Sent away with the X, it stays away for as long
  as the tab is open.
-->
<script setup>
import { onBeforeUnmount, onMounted } from 'vue'

import { adsOn } from '@/utils/ads'

/** Whether the bar is on the screen. */
const up = defineModel('up', { type: Boolean, default: false })

const CLOSED = 'stalki:ad-bar-closed'

// Where the browser keeps nothing for a page (private windows, some of
// them), the bar comes back with the next page it is on.
function closedBefore() {
  try {
    return sessionStorage.getItem(CLOSED) === '1'
  } catch {
    return false
  }
}

function close() {
  up.value = false

  try {
    sessionStorage.setItem(CLOSED, '1')
  } catch {
    // Nowhere to keep it: closed for this page only.
  }
}

onMounted(() => { up.value = adsOn() && !closedBefore() })
onBeforeUnmount(() => { up.value = false })
</script>

<template>
  <div v-if="up" class="fixed inset-x-0 bottom-0 z-10 bg-secondary">
    <div class="flex items-center justify-end h-6 px-4 sm:px-6">
      <UButton
        variant="link"
        color="neutral"
        size="xs"
        icon="lucide:x"
        aria-label="Close ad"
        :ui="{ base: 'p-0.5 text-muted' }"
        @click="close"
      />
    </div>

    <AdSlot unit="small" @blocked="up = false" @empty="up = false" />
  </div>
</template>
