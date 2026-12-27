<script setup>
import { computed, useTemplateRef, watch } from 'vue'

import { useMediaQuery } from '@/composables/useMediaQuery'
import { useMediaViewer } from '@/composables/useMediaViewer'
import { useViewerAddress } from '@/composables/useViewerAddress'
import { useViewerDismiss } from '@/composables/useViewerDismiss'
import { useViewerDownload } from '@/composables/useViewerDownload'
import { useViewerPaging } from '@/composables/useViewerPaging'
import { useViewerSizing } from '@/composables/useViewerSizing'
import { useViewerSources } from '@/composables/useViewerSources'
import { useViewerTaps } from '@/composables/useViewerTaps'
import { useViewerTrack } from '@/composables/useViewerTrack'
import { useViewerZoom } from '@/composables/useViewerZoom'
import { useBookmarksStore } from '@/stores/bookmarks'
import { useGeneralStore } from '@/stores/general'

const { open, items, index, more } = useMediaViewer()

const current = computed(() => items.value[index.value] ?? null)
const hasMany = computed(() => items.value.length > 1)
const isGif = computed(() => current.value?.type === 'animated_gif')
const title = computed(() => (current.value ? `Media from @${current.value.handle}` : 'Media'))

// Phones and tablets, by the layout's width as everywhere else in the app, and
// anything worked by finger whatever its width (a large tablet on its side).
// There the viewer works as a phone's gallery does (useViewerTaps).
const touch = useMediaQuery('(max-width: 79.98rem), (pointer: coarse)')

// The viewer's parts, each in its own file: how a photo is sized and where it
// comes from, its zoom, the track the media slide on, the list's next part,
// saving one, what a press away from the buttons does, and the swipe down
// that closes it.
const stage = useTemplateRef('stage')
const area = useTemplateRef('area')
const viewport = useTemplateRef('viewport')
const strip = useTemplateRef('strip')

const { room, fit, measure, boxOf } = useViewerSizing({ area, current })
const { srcOf } = useViewerSources(current)
const { image, zoom, maxZoom, zoomed, toggleZoom } = useViewerZoom({
  viewport, items, index, current, fit, room, touch,
})

useViewerTrack({ viewport, index, hasMany, zoomed })

const { loadingMore, moreLeft, askForMore } = useViewerPaging({
  open, items, index, more,
  strip: computed(() => strip.value?.$el ?? null),
})

const { downloading, download } = useViewerDownload(current)

// With a mouse both arrows always show, as in the design, so each end leads
// round to the other. Not forwards from the end of a list that is still arriving, though:
// its next part is already asked for (useViewerPaging), and the next press
// moves on once it is in.
function step(direction) {
  const count = items.value.length
  if (direction > 0 && index.value === count - 1 && moreLeft.value) return

  index.value = (index.value + direction + count) % count
}

const { onPress, onClick } = useViewerTaps({
  stage, image, touch, hasMany, zoomed, open, downloading, step, toggleZoom,
})

const { pull, fade, pulling } = useViewerDismiss({ stage, touch, zoomed, open, downloading })

// What moves or thins with a pull eases back when it is let go, and follows
// the finger without easing while it is held.
const eased = computed(() => !pulling.value && 'transition-[translate,opacity] duration-200 motion-reduce:transition-none')

/*
 * The arrow keys step too, wherever the focus is: a click on the photo or
 * the space around it takes it off the buttons. Not while typing a zoom or
 * on a video, where they move the caret and seek, nor with a modifier, which
 * makes them the browser's (alt and left is Back).
 */
function onKeydown(event) {
  if (!hasMany.value || event.altKey || event.ctrlKey || event.metaKey) return
  if (event.target.closest?.('input, video')) return

  if (event.key === 'ArrowLeft') step(-1)
  else if (event.key === 'ArrowRight') step(1)
  else return

  event.preventDefault()
}

watch(open, (isOpen, _, onCleanup) => {
  if (!isOpen) return

  // A video left playing in the feed would talk over the one opened here.
  for (const video of document.querySelectorAll('video')) {
    if (!video.muted) video.pause()
  }

  window.addEventListener('keydown', onKeydown)
  onCleanup(() => window.removeEventListener('keydown', onKeydown))
})

// Where it is open goes in the page's address, and the address opens it. It
// goes when the address says nothing of it any more (Back, say).
useViewerAddress()

// It opens with the focus on itself, not on the first thumbnail, where Enter
// or the space bar would jump to that one.
function focusViewer(event) {
  event.preventDefault()
  event.target.focus({ preventScroll: true })
}

// The bookmark of the tweet the media is from, the one on the tweet itself
// (stores/bookmarks). All the viewer has is its id, so the tweet is found
// where it was shown: among those fetched, or among the saved ones.
const bookmarks = useBookmarksStore()
const general = useGeneralStore()
const isBookmarked = computed(() => bookmarks.has(current.value?.tweetId))

function toggleBookmark() {
  const id = current.value.tweetId

  if (bookmarks.has(id)) {
    bookmarks.remove(id)
    return
  }

  const tweet = general.tweetFor(id) ?? bookmarks.find(id)
  if (tweet) bookmarks.add(tweet)
}

// Black like the tweet's carousel arrows, except on the dark page, which is
// that same black: there they're grey, as in the design, or they'd vanish.
// Each is level with the middle of the photo's space, which they are placed
// in.
const ARROW = [
  'absolute top-1/2 -translate-y-1/2 text-elusive-blue',
  'bg-black-pearl hover:bg-black-pearl/85 active:bg-black-pearl/85',
  'dark:bg-zinc-700 dark:hover:bg-zinc-600 dark:active:bg-zinc-600',
]
</script>

<!-- A tweet's photos and videos full screen, in the page's color, with the
     actions in the top bar and arrows either side. With a mouse, as the
     design draws it, the others are thumbnails across the top and the zoom
     is below. On a phone or tablet it works as a phone's gallery does: the
     photo runs from edge to edge, a swipe or a tap on either half moves on
     so there are no arrows, two fingers or two taps zoom so there is no zoom
     field, and the thumbnails are below, where a thumb reaches. A swipe down
     closes it: the media come down with the finger, and the viewer's color,
     kept apart from them for this, thins to show the page behind. -->
<template>
  <UModal
    v-model:open="open"
    fullscreen
    :title="title"
    :close="false"
    :dismissible="!downloading"
    :content="{ onOpenAutoFocus: focusViewer }"
    :ui="{
      overlay: 'z-60',
      content: 'z-60 bg-transparent divide-y-0'
    }"
  >
    <template #content>
      <div
        v-if="current"
        class="relative isolate flex flex-col h-full"
        :style="{ '--viewer-fade': fade }"
        @pointerdown.capture="onPress"
        @click="onClick"
      >
        <div
          class="absolute inset-0 -z-1 bg-squash-blossom dark:bg-black-pearl white:bg-white opacity-(--viewer-fade)"
          :class="eased"
          aria-hidden="true"
        />

        <header
          class="relative flex items-center justify-end gap-x-3 h-14 px-4 shrink-0 md:h-16 md:px-6 opacity-(--viewer-fade)"
          :class="eased"
        >
          <div class="flex items-center gap-x-1.5 shrink-0">
            <UButton
              color="neutral"
              variant="link"
              icon="lucide:download"
              aria-label="Download"
              :disabled="downloading"
              :ui="{ base: 'text-default' }"
              @click="download"
            />

            <!-- A profile's picture or banner is from no tweet to save. -->
            <UButton
              v-if="current.tweetId"
              color="neutral"
              variant="link"
              icon="lucide:bookmark"
              :aria-label="isBookmarked ? 'Remove bookmark' : 'Bookmark'"
              :aria-pressed="isBookmarked"
              :ui="{
                base: 'text-default',
                leadingIcon: isBookmarked && '*:stroke-primary *:fill-primary'
              }"
              @click="toggleBookmark"
            />

            <UButton
              color="neutral"
              variant="link"
              icon="lucide:x"
              aria-label="Close"
              :ui="{ base: 'text-default' }"
              @click="open = false"
            />
          </div>
        </header>

        <div
          ref="stage"
          class="relative flex-1 min-h-0 mt-2 md:mt-6"
          :class="[touch && !hasMany && 'mb-4', eased]"
          :style="{ translate: `0 ${pull}px` }"
        >
          <!-- The space a photo is fitted to: clear of the arrows where
               there are any, though the track itself runs from edge to edge,
               so a photo slides off the screen and not behind a margin. -->
          <div
            ref="area"
            class="absolute inset-0 pointer-events-none"
            :class="!touch && 'mx-19'"
            aria-hidden="true"
          />

          <div ref="viewport" class="size-full overflow-hidden">
            <!-- Every drag here is the viewer's own: nothing in it scrolls. -->
            <div class="flex h-full touch-none">
              <div
                v-for="(item, i) in items"
                :key="item.key"
                class="flex-[0_0_100%] min-w-0"
                :class="!touch && 'px-19'"
                :aria-hidden="i !== index || undefined"
              >
                <div class="size-full flex">
                  <template v-if="Math.abs(i - index) <= 1">
                    <!-- Only the shown one plays; beside it a video is its
                         still. -->
                    <video
                      v-if="item.video && i === index"
                      :key="`video:${item.key}`"
                      class="m-auto max-w-full max-h-full bg-black"
                      :style="boxOf(item)"
                      :src="item.video.src"
                      :poster="item.src"
                      :controls="!isGif"
                      :loop="isGif"
                      :muted="isGif"
                      autoplay
                      playsinline
                      :aria-label="item.alt || `Video from @${item.handle}`"
                    />

                    <img
                      v-else
                      class="m-auto max-w-full max-h-full"
                      :class="i === index && zoomed && 'cursor-grab active:cursor-grabbing'"
                      :style="boxOf(item)"
                      :src="srcOf(item)"
                      :alt="item.alt || `Media from @${item.handle}`"
                      draggable="false"
                      @load="measure(item, $event)"
                    />
                  </template>
                </div>
              </div>
            </div>
          </div>

          <template v-if="hasMany && !touch">
            <UButton
              icon="lucide:chevron-left"
              color="neutral"
              aria-label="Previous media"
              :class="[ARROW, 'left-6']"
              @click="step(-1)"
            />

            <UButton
              icon="lucide:chevron-right"
              color="neutral"
              aria-label="Next media"
              :class="[ARROW, 'right-6']"
              @click="step(1)"
            />
          </template>
        </div>

        <!-- A video has nothing to zoom, so it keeps the space empty. -->
        <div v-if="!touch" class="flex justify-center h-8 my-6 shrink-0">
          <UInputNumber
            v-if="!current.video"
            v-model="zoom"
            color="neutral"
            variant="none"
            class="w-43"
            data-control
            :min="fit"
            :max="maxZoom"
            :step="0.1"
            :step-snapping="false"
            :format-options="{ style: 'percent', maximumFractionDigits: 0 }"
            :increment="{ class: 'text-default' }"
            :decrement="{ class: 'text-default' }"
            :ui="{ base: 'text-sm text-default' }"
            aria-label="Zoom"
          />
        </div>

        <!-- Scrolling the thumbnails towards their end asks for the list's
             next part. -->
        <MediaViewerStrip
          v-if="hasMany"
          ref="strip"
          v-model:index="index"
          class="opacity-(--viewer-fade)"
          :class="eased"
          :items
          :touch
          :more-left="moreLeft"
          :loading-more="loadingMore"
          @scroll.passive="askForMore"
        />
      </div>
    </template>
  </UModal>
</template>
