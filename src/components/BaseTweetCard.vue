<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'

import { useCopyLink } from '@/composables/useCopyLink'
import { useNow } from '@/composables/useNow'
import { useOpenOnClick } from '@/composables/useOpenOnClick'
import { vShimmer } from '@/directives/shimmer'
import { useBookmarksStore } from '@/stores/bookmarks'
import { tweetDate } from '@/utils/format'
import { tweetPagePath, tweetPageTo } from '@/utils/tweet'

const props = defineProps({
  /** The tweet to show: for a repost, the one reposted. */
  tweet: { type: Object, required: true },
  /**
   * own    — the target's own tweet.
   * repost — someone else's tweet they reposted.
   * pinned — the tweet they pinned.
   * The list says which on a row above the tweet. A card has no room for
   * it, so the badge's icon stands before the date, the way the design shows
   * a repost.
   */
  variant: { type: String, default: 'own' },
})

const BADGES = {
  repost: { icon: 'lucide:repeat-2', label: 'Repost' },
  pinned: { icon: 'game-icons:dagger-rose', label: 'Pinned' },
}

const badge = computed(() => BADGES[props.variant] ?? null)

const now = useNow()
const posted = computed(() => tweetDate(props.tweet.date, now.value))

// A card shows one thing: the first photo, or a video's still, or failing
// that the text. A quote with nothing of its own shows what it quotes.
const still = computed(() => props.tweet.media[0] ?? props.tweet.quoted?.media[0] ?? null)
// Whose picture that is, for its description: the quoted tweet's author when
// the still is theirs (as viewerItems has it).
const stillOwner = computed(() => (
  props.tweet.media.length ? props.tweet : (props.tweet.quoted ?? props.tweet)
))
const parts = computed(() => (
  props.tweet.parts.length ? props.tweet.parts : (props.tweet.quoted?.parts ?? [])
))

// The same bookmark as the list's (BaseTweet).
const bookmarks = useBookmarksStore()
const isBookmarked = computed(() => bookmarks.has(props.tweet.id))

// The still opens full screen, and not the tweet's page as well; the grid
// says what comes with it (MediaViewer).
const emit = defineEmits(['open-media'])

// The tweet's page, opened from the date and placed as in the list
// (BaseTweet), whose link button copies its full address as there.
const route = useRoute()
const page = computed(() => tweetPageTo(route, props.tweet))
const ownLink = computed(() => new URL(tweetPagePath(route, props.tweet), window.location.origin).href)
const { copied, copy: copyLink } = useCopyLink(ownLink)

// So does anywhere on the card its parts leave free, as in the list.
const openOnClick = useOpenOnClick(page)
</script>

<!-- A tweet in the grid view: its date and three of the list's buttons over a
     picture of a fixed shape, or over five lines of its text. It runs the
     whole height of its row (self-stretch), so a card of a line or two opens
     from the space under its text too, not from the text alone. -->
<template>
  <section
    class="self-stretch flex flex-col gap-y-1 min-w-0 cursor-pointer [&_img]:cursor-default"
    data-tweet
    v-on="openOnClick"
  >
    <header class="flex items-center justify-between gap-x-2">
      <!-- The badge keeps the text colour, as in the list and the design;
           only the date is muted. -->
      <div class="flex items-center gap-x-1 min-w-0">
        <UIcon
          v-if="badge"
          :name="badge.icon"
          class="size-4 box-content p-0.5 shrink-0"
          role="img"
          :aria-label="badge.label"
        />
        <RouterLink :to="page" class="text-xs text-muted truncate hover:underline">
          {{ posted }}
        </RouterLink>
      </div>

      <div class="flex items-center gap-x-2 shrink-0">
        <UButton
          variant="link"
          size="xs"
          icon="lucide:bookmark"
          :aria-label="isBookmarked ? 'Remove bookmark' : 'Bookmark'"
          :aria-pressed="isBookmarked"
          :ui="{
            base: 'p-0.5 text-muted',
            leadingIcon: isBookmarked && '*:stroke-primary *:fill-primary'
          }"
          @click="bookmarks.toggle(tweet)"
        />

        <UButton
          variant="link"
          size="xs"
          :icon="copied ? 'lucide:check' : 'lucide:link'"
          :aria-label="copied ? 'Link copied' : 'Copy link to tweet'"
          :ui="{
            base: 'p-0.5 text-muted'
          }"
          @click="copyLink"
        />

        <UButton
          variant="link"
          size="xs"
          icon="lucide:twitter"
          :to="tweet.url"
          aria-label="View original on Twitter"
          target="_blank"
          rel="noopener noreferrer"
          :ui="{
            base: 'p-0.5 text-muted'
          }"
        />
      </div>
    </header>

    <!-- A video or GIF shows its still with the play badge of the quoted
         tweet's thumbnails (BaseMediaGrid). -->
    <div v-if="still" class="relative cursor-zoom-in!" @click.stop="emit('open-media')">
      <!-- The cursor is on the picture too: the card's own rule for its
           pictures would otherwise win over the wrapper's. -->
      <img
        v-shimmer
        class="w-full aspect-5/3 object-cover cursor-zoom-in!"
        loading="lazy"
        :src="still.src"
        :alt="still.alt || `${still.video ? 'Video' : 'Media'} from @${stillOwner.author.handle}`"
      />

      <UIcon
        v-if="still.video"
        name="lucide:play"
        class="absolute inset-0 m-auto size-5 text-white drop-shadow *:fill-white"
        aria-hidden="true"
      />
    </div>

    <BaseLinkedText v-else-if="parts.length" class="text-sm line-clamp-5" :parts="parts" />
  </section>
</template>
