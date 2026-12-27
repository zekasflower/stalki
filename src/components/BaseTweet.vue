<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'

import { useCopyLink } from '@/composables/useCopyLink'
import { useNow } from '@/composables/useNow'
import { useMediaViewer, viewerItems } from '@/composables/useMediaViewer'
import { vShimmer } from '@/directives/shimmer'
import { useOpenOnClick } from '@/composables/useOpenOnClick'
import { useBookmarksStore } from '@/stores/bookmarks'
import { isRtl } from '@/utils/direction'
import { compactNumber, tweetDate } from '@/utils/format'
import { tweetPagePath, tweetPageTo } from '@/utils/tweet'

const props = defineProps({
  tweet: { type: Object, required: true },
  /**
   * own    — the target's own tweet: no author line.
   * repost — someone else's tweet they reposted: author shown, under a
   *          "Reposted" row.
   * pinned — the tweet they pinned: their own, so no author line either,
   *          under a "Pinned" row.
   * quoted — the tweet being quoted: author shown, no engagement row, set
   *          off by a line on the side its text starts from.
   * byline — on a tweet's page, a tweet someone other than the profile
   *          wrote, a reply or the tweet itself: author shown, with the
   *          engagement row.
   * bookmark — on the Bookmarks page, where anyone's tweets sit together:
   *          author shown, with the engagement row, and their picture
   *          larger, out to the left of the column. A phone has no room
   *          beside the tweet, so there the picture stays in the author's
   *          line, as in a repost.
   *
   * None is boxed: the design's frame read as noise, and a line over a
   * repost opened a block that never closed. So reposts and the pin say what
   * they are on a row above, with two small corners marking where the tweet
   * starts and ends, and a quote gets one line, like a thread in the feed.
   */
  variant: { type: String, default: 'own' },
  /**
   * Shrink the media to a thumbnail grid beside the text. X does this to a
   * quoted tweet when the quoting tweet has media of its own, so the two
   * sets of images don't compete.
   */
  compact: { type: Boolean, default: false },
  /**
   * A faint wash in the lines' colour, so it can be found among the tweets
   * around it: on a tweet's page, the tweet the page is for, once the
   * conversation above it pushes it down.
   */
  highlighted: { type: Boolean, default: false },
})

// The pin is always one of their own, like the tweets around it.
const showsAuthor = computed(() => props.variant !== 'own' && props.variant !== 'pinned')

const BADGES = {
  repost: { icon: 'lucide:repeat-2', label: 'Reposted' },
  // Pinned the stalker's way: a dagger through a rose.
  pinned: { icon: 'game-icons:dagger-rose', label: 'Pinned' },
}

const badge = computed(() => BADGES[props.variant] ?? null)

// A quote's line goes where its text starts: the right for Arabic.
const quoteLine = computed(() => (
  isRtl(props.tweet.parts) ? 'border-r pr-3' : 'border-l pl-3'
))

// Worked out against a running clock, so "3m" doesn't stand still while the
// page stays open. It redraws only when the wording itself changes.
const now = useNow()
const posted = computed(() => tweetDate(props.tweet.date, now.value))

const showsStats = computed(() => props.variant !== 'quoted')

// Where there's no room for the whole row, the author takes a line of their
// own and the date moves down beside the actions, as the tablet and mobile
// designs draw it. Someone else's tweet in the feed column, a repost or one
// on a tweet's page, does below 1280px, where that column is narrower. The
// Bookmarks page's column stays 600 wide down to tablets, so its row comes
// apart only on a phone.
const SPLIT = {
  xl: {
    header: 'flex-wrap gap-y-1 xl:flex-nowrap',
    author: 'basis-full xl:basis-auto',
    dateInLine: 'hidden xl:inline',
    dateBelow: 'xl:hidden',
  },
  md: {
    header: 'flex-wrap gap-y-1 md:flex-nowrap',
    author: 'basis-full md:basis-auto',
    dateInLine: 'hidden md:inline',
    dateBelow: 'md:hidden',
  },
}

const split = computed(() => {
  if (props.variant === 'repost' || props.variant === 'byline') return SPLIT.xl
  if (props.variant === 'bookmark') return SPLIT.md
  return null
})

const stats = computed(() => [
  { key: 'replies', icon: 'lucide:reply', value: props.tweet.stats.replies },
  { key: 'retweets', icon: 'lucide:repeat-2', value: props.tweet.stats.retweets },
  { key: 'likes', icon: 'lucide:heart', value: props.tweet.stats.likes },
  { key: 'views', icon: 'lucide:chart-no-axes-column', value: props.tweet.stats.views },
])

/**
 * The tweet's page on this site: the tweet and its replies. The date and the
 * reply count open it, and the link button copies its full address for
 * sharing. It sits under the profile it is opened from, whoever wrote it, so
 * a repost's replies are read without leaving the target; elsewhere, under
 * its author's.
 */
const route = useRoute()
const page = computed(() => tweetPageTo(route, props.tweet))
const ownLink = computed(() => new URL(tweetPagePath(route, props.tweet), window.location.origin).href)

// Anywhere on it opens the page too, except on the page itself.
const opensPage = computed(() => String(route.params.tweetId ?? '') !== String(props.tweet.id))
const openOnClick = useOpenOnClick(page, opensPage)

const { copied, copy: copyLink } = useCopyLink(ownLink)

// Saved in the browser for the Bookmarks page (stores/bookmarks). A repost
// comes here as the tweet reposted, so that's the one kept.
const bookmarks = useBookmarksStore()
const isBookmarked = computed(() => bookmarks.has(props.tweet.id))

const MEDIA_MAX_WIDTH = 360
const MEDIA_MAX_HEIGHT = 400
// The shortest a carousel gets: about 16:9 at MEDIA_MAX_WIDTH.
const MEDIA_MIN_HEIGHT = 200
// The space between the two in a pair (gap-x-1), and between photos in a
// carousel until they get narrow: see carouselGaps.
const MEDIA_GAP = 4

const mediaSized = computed(() => props.tweet.media.every(item => item.width && item.height))

/**
 * single   — one item, as large as the column and the height cap allow.
 * pair     — two side by side, sized together to fill the column the way X
 *            shows them, so neither runs off its edge.
 * carousel — three or more, in a strip with arrows, like X's.
 */
const mediaLayout = computed(() => {
  const { length } = props.tweet.media

  if (!length) return null
  if (length === 1) return 'single'
  if (length === 2 && mediaSized.value) return 'pair'
  return 'carousel'
})

/**
 * In the carousel each item is capped at MEDIA_MAX_WIDTH and all of them take
 * the height of the shortest one at that width. That keeps the widest item
 * exactly at the cap and the rest narrower, never distorted.
 *
 * It stops at MEDIA_MIN_HEIGHT, though: one panorama would otherwise shrink
 * everything beside it to a sliver. Anything wider than that allows stays at
 * the width cap and loses its sides instead (a video keeps them and gets
 * bars: see BaseTweetMedia).
 *
 * Null when a dimension is missing; the per-item caps apply then.
 */
const sharedMediaHeight = computed(() => {
  if (mediaLayout.value !== 'carousel' || !mediaSized.value) return null

  const heights = props.tweet.media.map(item =>
    Math.min(MEDIA_MAX_HEIGHT, (MEDIA_MAX_WIDTH * item.height) / item.width)
  )

  return Math.max(MEDIA_MIN_HEIGHT, Math.floor(Math.min(...heights)))
})

/**
 * The space between each item in the carousel and the next. It's MEDIA_GAP
 * between photos 256px wide or more, a pixel less for every 64px narrower,
 * and under 64px a hairline, the thinnest line the screen draws, but never
 * nothing. So a picture posted cut into thin strips reads as one again,
 * while separate photos stay apart. It goes by the wider of the two, so a
 * whole photo beside the strips keeps its space.
 *
 * Null without the dimensions, as the widths aren't known: the carousel
 * keeps MEDIA_GAP between all of them then.
 */
const carouselGaps = computed(() => {
  const height = sharedMediaHeight.value
  if (!height) return null

  const widths = props.tweet.media.map(item =>
    Math.min(MEDIA_MAX_WIDTH, (height * item.width) / item.height)
  )

  return widths.slice(1).map((width, index) => {
    const px = Math.min(MEDIA_GAP, Math.floor(Math.max(width, widths[index]) / 64))
    return px ? `${px}px` : 'var(--hairline)'
  })
})

/**
 * A pair is as wide as the column, or narrower where that would make the two
 * taller than the cap.
 */
const pairStyle = computed(() => {
  if (mediaLayout.value !== 'pair') return null

  const ratios = props.tweet.media.reduce((sum, item) => sum + item.width / item.height, 0)
  return { width: `min(100%, ${Math.floor(MEDIA_MAX_HEIGHT * ratios + MEDIA_GAP)}px)` }
})

/**
 * Every item's box is sized from the dimensions in the payload, so it holds
 * its place before the file arrives. Photos load only as they come into view
 * and the carousel measures its items when it starts, so a box that waited
 * for its image would sit at nothing and then shove things around.
 */
function mediaStyle(item) {
  if (!item.width || !item.height) {
    // Nothing to go on: a photo sizes itself once it loads, and a video
    // takes the common shape.
    return item.video ? { aspectRatio: '16 / 9' } : {}
  }

  const ratio = item.width / item.height
  const aspectRatio = `${item.width} / ${item.height}`

  if (mediaLayout.value === 'pair') {
    // Widths in proportion to the shapes give the two the same height. Scaled
    // up because grow factors that total under 1 (two tall screenshots) leave
    // part of the row unused.
    return { aspectRatio, flex: `${ratio * 100} 1 0%` }
  }

  if (mediaLayout.value === 'carousel') {
    return sharedMediaHeight.value
      ? { aspectRatio, height: `${sharedMediaHeight.value}px` }
      : { aspectRatio }
  }

  // On its own: its natural size, shrunk to fit under the cap and inside the
  // column, never stretched.
  const width = Math.floor(Math.min(item.width, MEDIA_MAX_HEIGHT * ratio))
  return { aspectRatio, width: `min(100%, ${width}px)` }
}

const MEDIA_CLASS = {
  single: 'h-auto max-w-full max-h-[400px]',
  pair: 'h-auto min-w-0',
  carousel: 'w-auto h-auto max-w-[360px] max-h-[400px]',
}

// Its photos and videos full screen, starting from the one clicked.
const viewer = useMediaViewer()

function openMedia(item) {
  viewer.show(viewerItems(props.tweet), props.tweet.media.indexOf(item))
}
</script>

<template>
  <!-- Opens its page from anywhere free (useOpenOnClick). A click on media is
       for the media, so a video keeps the plain pointer once it has controls
       and a photo shows its own, for opening it full screen (BaseTweetMedia). -->
  <section
    class="flex flex-col gap-y-1"
    :class="[
      variant === 'bookmark' && 'relative',
      variant === 'quoted' && ['mt-2 border-oil/30 dark:border-zinc-700 white:border-zinc-300', quoteLine],
      highlighted && 'p-3 bg-oil/5 dark:bg-zinc-700/20 white:bg-zinc-100',
      opensPage && 'cursor-pointer [&_img]:cursor-default [&_video]:cursor-default'
    ]"
    data-tweet
    v-on="openOnClick"
  >
    <!-- What it is, on a small row of its own above the tweet: muted for a
         repost, in the text colour for the pin, which stands out on purpose. -->
    <p
      v-if="badge"
      class="flex items-center gap-x-1 text-xs leading-4 font-medium"
      :class="variant === 'repost' && 'text-muted'"
    >
      <UIcon :name="badge.icon" class="size-4" />
      {{ badge.label }}
    </p>

    <!-- Under the row, two corners in the lines' colour mark where the tweet
         starts and ends: the design's frame cut down to its ends. They sit
         just outside the text, so it lines up with the tweets around it, and
         reach at most halfway down a short one, so they never meet. -->
    <div class="flex flex-col gap-y-1" :class="badge && 'relative -mx-2 p-2'">
      <template v-if="badge">
        <span class="absolute top-0 left-0 size-20 max-h-1/2 border-t border-l border-oil/30 dark:border-zinc-700 white:border-zinc-300" aria-hidden="true" />
        <span class="absolute bottom-0 right-0 size-20 max-h-1/2 border-b border-r border-oil/30 dark:border-zinc-700 white:border-zinc-300" aria-hidden="true" />
      </template>

      <!-- Wrapped, the author fills the first line and the date and actions
           share the second, still at either end. -->
      <header
        class="flex items-center justify-between gap-x-3"
        :class="split?.header"
      >
        <div
          v-if="showsAuthor"
          class="flex items-center gap-x-1.5 min-w-0"
          :class="split?.author"
        >
          <!-- On the Bookmarks page, from tablets up, the picture is larger
               and out beside the tweet (the section is what it's placed
               against), its top level with the author line, as the design
               draws it: the tweets themselves line up down the column
               whoever wrote them. -->
          <!-- The picture opens its account's profile, as a mention does. -->
          <RouterLink
            :to="`/target/${tweet.author.handle}`"
            class="shrink-0 flex rounded-full"
            :class="variant === 'bookmark' && 'md:absolute md:top-0 md:-left-[46px]'"
          >
            <UAvatar
              v-shimmer
              :src="tweet.author.avatar ?? undefined"
              :alt="tweet.author.name"
              :ui="{ root: ['size-7', variant === 'bookmark' && 'md:size-9'] }"
            />
          </RouterLink>

          <!-- Each keeps its text direction to itself (`dir` isolates it).
               An Arabic name otherwise pulls the "@" and any digits the
               username starts with over to its side: "Omar عمر" with
               @3omar_hn read "Omar 3@ عمر omar_hn". -->
          <p class="text-sm truncate">
            <span class="font-semibold text-default" dir="auto">{{ tweet.author.name }}</span>
            <span class="text-muted" dir="ltr">
              @{{ tweet.author.handle }}
              <span :class="split?.dateInLine">
                · <RouterLink :to="page" class="hover:underline">{{ posted }}</RouterLink>
              </span>
            </span>
          </p>
        </div>

        <!-- Like X's timestamp, the date opens the tweet's page. -->
        <RouterLink
          v-if="!showsAuthor || split"
          :to="page"
          class="text-xs text-muted hover:underline"
          :class="split?.dateBelow"
        >
          {{ posted }}
        </RouterLink>

        <!-- Each item is a flex box of its own. Left as a list item, one
             holding a button sits on a line of text, 2.5px above the plain
             counts beside it. -->
        <ul
          v-if="showsStats"
          class="flex items-center gap-x-2 text-muted shrink-0 *:flex *:items-center"
        >

          <li v-for="stat in stats" :key="stat.key">
            <!-- The replies are on the tweet's page, so their count opens it. -->
            <UButton
              v-if="stat.key === 'replies'"
              variant="link"
              size="xs"
              :icon="stat.icon"
              :label="stat.value ? compactNumber(stat.value) : undefined"
              :to="page"
              :aria-label="stat.value ? `${compactNumber(stat.value)} replies` : 'Replies'"
              :ui="{
                base: 'p-0.5 text-muted'
              }"
            />

            <span v-else class="relative flex items-center gap-x-1 p-0.5">
              <UIcon :name="stat.icon" class="size-4" aria-hidden="true" />
              <!-- Like X, a count of nothing is just the icon. -->
              <span v-if="stat.value" v-text="compactNumber(stat.value)" class="text-xs font-medium" />
              <!-- Which count this is, for a screen reader: the icon alone
                   says it by eye. -->
              <span class="sr-only">{{ stat.key }}</span>
            </span>
          </li>

          <li>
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
          </li>

          <li>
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
          </li>

          <li>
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
          </li>
        </ul>
      </header>

      <div
        v-if="compact && tweet.media.length"
        class="flex items-start gap-x-3"
      >
        <BaseMediaGrid
          :media="tweet.media"
          :alt="`Media from @${tweet.author.handle}`"
          @open="index => openMedia(tweet.media[index])"
        />

        <BaseLinkedText v-if="tweet.parts.length" class="text-base min-w-0" :parts="tweet.parts" />
      </div>

      <template v-else>
        <BaseLinkedText v-if="tweet.parts.length" class="text-base" :parts="tweet.parts" />

        <!-- Three or more: a strip with arrows on its edges, as on X. -->
        <BaseMediaCarousel
          v-if="mediaLayout === 'carousel'"
          v-slot="{ item }"
          :items="tweet.media"
          :gaps="carouselGaps"
        >
          <BaseTweetMedia
            :item="item"
            :handle="tweet.author.handle"
            :class="MEDIA_CLASS.carousel"
            :style="mediaStyle(item)"
            @open="openMedia(item)"
          />
        </BaseMediaCarousel>

        <div
          v-else-if="mediaLayout"
          class="flex items-start gap-x-1"
          :style="pairStyle"
        >
          <BaseTweetMedia
            v-for="item in tweet.media"
            :key="item.id"
            :item="item"
            :handle="tweet.author.handle"
            :class="MEDIA_CLASS[mediaLayout]"
            :style="mediaStyle(item)"
            @open="openMedia(item)"
          />
        </div>
      </template>

      <!-- Like X, a quoted tweet doesn't show what it quotes in turn. -->
      <BaseTweet
        v-if="tweet.quoted && variant !== 'quoted'"
        :tweet="tweet.quoted"
        variant="quoted"
        :compact="tweet.media.length > 0"
      />
    </div>
  </section>
</template>
