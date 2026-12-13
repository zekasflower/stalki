<script setup>
import { onBeforeUnmount, ref } from 'vue'

import { useBookmarksStore } from '@/stores/bookmarks'

const bookmarks = useBookmarksStore()

// The tweets as they stood when the page opened, newest first, each as it was
// when saved. Letting one go here leaves it in place, its bookmark empty, so a
// second press saves it again just where it was (stores/bookmarks). It's gone
// the next time the page opens, as on the Targets page.
const shown = ref([...bookmarks.list])

// The tab reads as the Targets page's does.
const SITE_NAME = 'Stalki'

document.title = `Bookmarks / ${SITE_NAME}`
onBeforeUnmount(() => { document.title = SITE_NAME })
</script>

<template>
  <UContainer class="flex-1 flex flex-col pt-2 md:pt-5">
    <!-- One column down the middle, each tweet's picture out to its left. On
         a phone the column is the screen, and the picture sits in the
         author's line (BaseTweet). -->
    <div
      v-if="shown.length"
      class="w-full max-w-150 mx-auto flex flex-col gap-y-4 pb-16"
    >
      <BaseTweet
        v-for="entry in shown"
        :key="entry.tweet.id"
        :tweet="entry.tweet"
        variant="bookmark"
      />
    </div>

    <!-- Its own picture in place of the wink: a note pinned with a dagger,
         something kept, from the set the profile's dagger and cave are from.
         Large, in the accent, and 4px nearer the words than the eyes are,
         for the room the icon leaves around itself. -->
    <BaseEmpty v-else>
      <template #picture>
        <UIcon name="game-icons:stabbed-note" class="size-28 -mb-1 text-primary" />
      </template>

      No bookmarks yet
      <template #hint>
        Bookmark a tweet to keep it here.
      </template>
    </BaseEmpty>
  </UContainer>
</template>
