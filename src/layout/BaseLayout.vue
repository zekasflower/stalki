<script setup>
import { defineAsyncComponent, onMounted, ref } from 'vue'

import { useOutForToday } from '@/composables/useOutForToday'

import BaseHeader from './BaseHeader.vue'

// A page that arrives written out (src/main.js) is taken over in two goes
// rather than one: the header a moment after the rest. One go was long
// enough to hold up a tap, and PageSpeed counts that against the page. Until
// then the header is the written-out HTML, its links ordinary links. On a
// page drawn in the browser it is drawn with the rest, as before.
const afterThisTask = hydrate => {
  const timer = setTimeout(hydrate)
  return () => clearTimeout(timer)
}
const LaterHeader = defineAsyncComponent({
  loader: () => Promise.resolve(BaseHeader),
  hydrate: afterThisTask,
})

// The media viewer comes in a file of its own, fetched once the page is up:
// its carousel, zoom and gestures were most of the app's script, and no page
// needs them to be drawn. What it shows lives in useMediaViewer, so media
// opened before it arrives shows as soon as it does.
const MediaViewer = defineAsyncComponent(() => import('@/components/MediaViewer.vue'))

// What says the day's lookups are gone, fetched the first time it is needed:
// on most days nobody sees it.
const OutForToday = defineAsyncComponent(() => import('@/components/OutForToday.vue'))
const { said } = useOutForToday()

// Not while a page is being written out (src/entry-server.js): the viewer
// asks about the screen as it is set up, and there is none. So it comes once
// the app is running, after it has taken over a written-out page, which has
// to match what was written, and in a task of its own, as the header does.
const inBrowser = ref(false)
onMounted(() => setTimeout(() => { inBrowser.value = true }))
</script>

<template>
  <UApp>
    <!-- Taken over a moment after the rest of a written-out page. -->
    <LaterHeader />

    <!-- The page itself, marked as the main part so screen readers (and
         agents) can jump past the header to it. It takes the room the header
         leaves, as each page did before it was wrapped. -->
    <main class="flex-1 flex flex-col">
      <RouterView />
    </main>

    <!-- Opened by whichever tweet's media is clicked (useMediaViewer). -->
    <MediaViewer v-if="inBrowser" />

    <!-- Opened by a lookup turned down for the day (src/api/twitter.js). -->
    <OutForToday v-if="said" />

    <!-- Over everything while a click waits on a lookup (useBusy). -->
    <BusyOverlay />
  </UApp>
</template>
