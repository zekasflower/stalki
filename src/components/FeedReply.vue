<script setup>
import { computed } from 'vue'

import { readsRtl } from '@/utils/direction'
import { variantFor } from '@/utils/tweet'

const props = defineProps({
  /**
   * One of the profile's replies, with what it answers in `above`, oldest
   * first (fetchReplies).
   */
  reply: { type: Object, required: true },
  /** The profile's handle: its own tweets go without an author line. */
  handle: { type: String, required: true },
})

const chain = computed(() => [...props.reply.above, props.reply])

// Which way the exchange reads: its first tweet with words decides.
const rtl = computed(() => readsRtl(chain.value))
</script>

<!-- A reply in the Replies tab, as on X: under the tweet it answers, the two
     joined the way a thread is in the feed (FeedThread), by a line on the
     side the text starts from. A reply whose parent X no longer serves
     stands alone, like any tweet: its text still starts with who it was to. -->
<template>
  <div
    v-if="chain.length > 1"
    class="flex flex-col gap-y-4 border-oil/30 dark:border-zinc-700 white:border-zinc-300"
    :class="rtl ? 'border-r pr-3' : 'border-l pl-3'"
  >
    <!-- Someone else's tweet names its author, as in the feed and on a
         tweet's page. The profile's own go without. -->
    <BaseTweet
      v-for="tweet in chain"
      :key="tweet.id"
      :tweet="tweet"
      :variant="variantFor(tweet, handle)"
    />
  </div>

  <BaseTweet v-else :tweet="reply" variant="own" />
</template>
