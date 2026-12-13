<script setup>
import { onBeforeUnmount, reactive, ref } from 'vue'

import { vShimmer } from '@/directives/shimmer'
import { useTargetsStore } from '@/stores/targets'

const targets = useTargetsStore()

// The list as it stood when the page opened. Pressing Targeting here lets the
// account go, but its row stays, the button back to Target, so a second press
// takes it back. The row is gone the next time the page opens.
const shown = ref([...targets.list])

// Banners that wouldn't load, by handle. Their rows show the logo instead, as
// a profile does.
const brokenBanners = reactive(new Set())

/**
 * Lets the account go, or saves it again in its old place: just above the
 * first account below it that's still a target. Anywhere else, it would
 * move up to the top next time, as a newly saved one does.
 */
function toggle(target, index) {
  if (targets.has(target.handle)) {
    targets.remove(target.handle)
    return
  }

  const next = shown.value.slice(index + 1).find(below => targets.has(below.handle))
  const at = next
    ? targets.list.findIndex(saved => saved.handle.toLowerCase() === next.handle.toLowerCase())
    : targets.list.length

  targets.add(target, at)
}

// The tab reads as a profile's does, with this page's name in place of the
// account's (see TargetPage), and goes back to just the site's name after.
const SITE_NAME = 'Stalki'

document.title = `Targets / ${SITE_NAME}`
onBeforeUnmount(() => { document.title = SITE_NAME })
</script>

<template>
  <UContainer class="flex-1 flex flex-col pt-1 md:pt-5">
    <!-- From tablets up, each row sits on a profile's two columns: the banner
         where its header is, the rest where its tweets are. On a phone the
         row reaches the screen's edges, its banner a strip above the rest. -->
    <ul v-if="shown.length" class="flex flex-col pb-16">
      <li
        v-for="(target, index) in shown"
        :key="target.handle"
        class="relative flex flex-col -mx-4 sm:-mx-6 md:mx-0 md:flex-row md:gap-x-6"
      >
        <!-- The middle of the banner. On a phone a 64px strip, a little
             taller than the design's 56. From tablets up as tall as the row,
             so a long bio makes it taller: as wide as the profile's column
             from 1280px, and 240px below that, as the tablet design draws it. -->
        <div class="relative h-16 md:h-auto md:min-h-20 md:w-60 xl:w-[375px] shrink-0 overflow-hidden">
          <img
            v-if="target.banner && !brokenBanners.has(target.handle)"
            v-shimmer
            class="absolute inset-0 size-full object-cover"
            loading="lazy"
            decoding="async"
            :src="target.banner"
            alt=""
            @error="brokenBanners.add(target.handle)"
          />

          <div
            v-else
            class="absolute inset-0 flex items-center justify-center"
          >
            <BaseLogo muted class="w-12 h-auto" aria-hidden="true" />
          </div>
        </div>

        <div class="grow min-w-0 flex items-start gap-x-2 px-4 pt-2.5 pb-3.5 sm:px-6 md:p-2">
          <UAvatar
            v-shimmer
            :src="target.avatar ?? undefined"
            alt=""
            :ui="{ root: 'size-10 shrink-0 bg-transparent' }"
          >
            <!-- Shown when there is no picture, or it won't load. -->
            <BaseLogo muted class="w-5 h-auto" aria-hidden="true" />
          </UAvatar>

          <div class="grow min-w-0 flex flex-col gap-y-0.5">
            <div class="flex items-center md:items-start justify-between gap-x-3">
              <div class="min-w-0 flex flex-col">
                <!-- The link reaches over the whole row, so a click anywhere
                     on it opens the profile. The button sits above it.
                     An Arabic name reads right to left but stays lined up
                     with the handle under it: as wide as the handle, its
                     own direction would push it over to the right. -->
                <RouterLink
                  :to="{ name: 'target', params: { username: target.handle } }"
                  class="font-bold truncate text-left hover:underline after:absolute after:inset-0"
                  dir="auto"
                >
                  {{ target.name || target.handle }}
                </RouterLink>

                <span class="text-xs text-muted" dir="ltr">@{{ target.handle }}</span>
              </div>

              <TargetButton
                class="relative shrink-0"
                :targeting="targets.has(target.handle)"
                @click="toggle(target, index)"
              />
            </div>

            <!-- As on the profile. Its links sit above the row's, so each
                 still goes where it says. A phone's rows leave it out, as the
                 mobile design draws them. -->
            <BaseLinkedText
              v-if="target.bioParts.length"
              :parts="target.bioParts"
              class="max-md:hidden text-sm [&_a]:relative"
            />
          </div>
        </div>
      </li>
    </ul>

    <!-- "Targets" has no double o for the eyes, so they wink from
         "looking", and the page's own words follow in the smaller line. -->
    <BaseEmpty v-else line="Still looking.">
      No targets yet. Press Target on a profile to keep it here.
    </BaseEmpty>
  </UContainer>
</template>
