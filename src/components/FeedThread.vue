<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'

import { fetchConversation } from '@/api/twitter'
import { useGeneralStore } from '@/stores/general'
import { readsRtl } from '@/utils/direction'
import { once } from '@/utils/once'

const props = defineProps({
  /**
   * The thread's tweets the timeline sent, in thread order. Like X's, it
   * sends a thread as its first tweet and its latest ones, skipping the
   * middle.
   */
  parts: { type: Array, required: true },
})

const store = useGeneralStore()

const last = computed(() => props.parts.at(-1))

// Nothing skipped: each part answers the one before, and the first starts
// the thread rather than carrying one on.
const isWhole = computed(() => (
  !props.parts[0].continuesThread
  && props.parts.every((part, index) => index === 0 || part.inReplyTo === String(props.parts[index - 1].id))
))

/*
 * The rest comes from the latest part's conversation, the lookup its own
 * page makes, so opening that page afterwards costs nothing. Until it
 * arrives, or if it fails or comes back without the whole thread, the parts
 * the timeline sent stand in.
 */
const conversation = computed(() => store.repliesFor(last.value.id))
const restFailed = ref(false)

async function loadRest() {
  const tweet = last.value
  if (isWhole.value || store.repliesFor(tweet.id)) return

  restFailed.value = false

  try {
    store.setReplies(tweet.id, await once(`conversation:${tweet.id}`, () => fetchConversation(tweet)))
  } catch {
    // The parts already shown are enough; the thread's page has the rest.
    if (tweet.id === last.value.id) restFailed.value = true
  }
}

/*
 * A lookup costs a credit, so it waits until the thread is near the screen:
 * one the reader never scrolls to is never asked about. The gap's shimmer
 * holds its place until then.
 */
const root = useTemplateRef('root')
const near = ref(false)
let nearWatcher = null

onMounted(() => {
  nearWatcher = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return

      near.value = true
      nearWatcher.disconnect()
    },
    // As early as the feed asks for its next page (useTargetFeeds).
    { rootMargin: '600px 0px' }
  )
  nearWatcher.observe(root.value)
})

onBeforeUnmount(() => nearWatcher?.disconnect())

watch([() => last.value.id, near], () => {
  if (near.value) loadRest()
})

/**
 * Where the rest goes while it is on its way, which the shimmer keeps for
 * it: before the first part, when that carries on from an earlier tweet, or
 * else where the parts stop answering one another. Nowhere (-1) once it is
 * in, or when it won't come.
 */
const gap = computed(() => {
  if (isWhole.value || conversation.value || restFailed.value) return -1
  if (props.parts[0].continuesThread) return 0

  return props.parts.findIndex((part, index) => (
    index > 0 && part.inReplyTo !== String(props.parts[index - 1].id)
  ))
})

/**
 * The whole thread: the author's own run of tweets ending at the latest
 * part. Whatever the first one answered (someone else's tweet) stays on
 * its page, as in the feed.
 */
const shown = computed(() => {
  const above = conversation.value?.above
  if (isWhole.value || !above?.length) return props.parts

  const chain = [...above, last.value]
  const handle = last.value.author.handle.toLowerCase()
  let start = chain.length - 1

  while (start > 0 && chain[start - 1].author.handle.toLowerCase() === handle) start--

  // A chain the payload cut short (a deleted tweet, a missing link) must not
  // drop tweets the timeline already sent.
  const run = chain.slice(start)
  const ids = new Set(run.map(tweet => String(tweet.id)))

  return props.parts.every(part => ids.has(String(part.id))) ? run : props.parts
})

// Which way the thread reads: its first tweet with words decides.
const rtl = computed(() => readsRtl(shown.value))
</script>

<!-- A thread in the feed, read whole: its tweets as the list shows them, as
     close as on the tweet's page, joined by a line on the side the thread's
     text starts from, as a quote is set off. -->
<template>
  <div
    ref="root"
    class="flex flex-col gap-y-4 border-oil/30 dark:border-zinc-700 white:border-zinc-300"
    :class="rtl ? 'border-r pr-3' : 'border-l pl-3'"
  >
    <template v-for="(part, index) in shown" :key="part.id">
      <ShimmerTweet v-if="index === gap" :lines="['100%', '76%']" :rtl="rtl" />
      <BaseTweet :tweet="part" variant="own" />
    </template>
  </div>
</template>
