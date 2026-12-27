<!--
  Phones get the sizes their Figma frame draws. From 1440px (2xl) it's the
  desktop design's. Between, from tablets (md) up, they're a tenth smaller:
  they read a bit big at 1280px, and a tablet's shouldn't be any bigger.
-->
<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

import { usePageMeta } from '@/composables/usePageMeta'

usePageMeta({
  title: 'Stalki: View Any Twitter Account Without Logging In, Oldest First',
  description: 'Type a Twitter handle, press Let’s Stalk, and we bring back everything they’ve posted: tweets, replies, media and the numbers.',
  path: () => '/',
})

// A phone's banner at the foot of the screen (AdBar), as on a profile's
// page, and the only ad here. A phone is asked for once the page is running
// in a browser: this page is written out ahead of time (scripts/
// prerender.js), with no screen to ask about, and taken over as written.
const phone = ref(false)
let screen = null

function sized() {
  phone.value = !screen.matches
}

onMounted(() => {
  screen = window.matchMedia('(min-width: 48rem)')
  screen.addEventListener('change', sized)
  sized()
})

onBeforeUnmount(() => screen?.removeEventListener('change', sized))

// While the bar is up, 74px tall, the page ends clear of it.
const adBar = ref(false)

// And while the field is typed in the bar is out of the way: a phone's
// keyboard would lift it up the screen, over what the field suggests.
const typing = ref(false)

function focused(event) {
  typing.value = event.target.matches?.('input:not([name=website])') ?? false
}
</script>

<template>
  <div
    class="flex-1 flex flex-col items-center px-4 md:px-8 pt-24 md:pt-[16vh] 2xl:pt-[18vh]"
    :style="adBar ? { paddingBottom: '74px' } : null"
  >
    <!-- The field's width. A phone's spans the screen, up to a tablet's. -->
    <div class="w-full max-w-162 2xl:max-w-180 flex flex-col items-center gap-y-16 md:gap-y-18 2xl:gap-y-20">
      <BaseLogo class="w-50 md:w-54 2xl:w-60 h-auto" />

      <div
        class="w-full flex flex-col items-center gap-y-6 md:gap-y-8"
        @focusin="focused"
        @focusout="typing = false"
      >
        <StalkForm class="w-full" />

        <!-- Where the lookups' bill gets paid: Ko-fi, in a tab of its own. -->
        <p class="text-sm text-muted text-center">
          Stalki is free.
          <ULink
            to="https://ko-fi.com/divlopr"
            target="_blank"
            rel="noopener noreferrer"
            class="text-primary underline"
          >
            Help cover the API bill.
          </ULink>
        </p>
      </div>
    </div>

    <!-- Kept while it is out of the way, so the ad in it isn't asked for
         again each time the field is left. -->
    <div v-if="phone" v-show="!typing">
      <AdBar v-model:up="adBar" />
    </div>
  </div>
</template>
