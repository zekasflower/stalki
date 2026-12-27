<script setup>
import { useBusy } from '@/composables/useBusy'

const { busy, label, withAd, cutAd } = useBusy()
</script>

<!-- While a click waits before it can open what it asked for (useBusy),
     the whole screen blurs, viewer and all, under our logo drawing itself,
     and nothing can be clicked until it lifts. It comes in after a moment,
     so a wait too short to notice doesn't flash it.

     A wait with an ad has a line under the logo saying what is loading, and
     under that Adsterra's 300x250 (AdSlot), in room kept for it from the
     start. Nothing to press: the wait ends by itself. -->
<template>
  <!-- Always here, so screen readers hear each wait as it starts. -->
  <span role="status" class="sr-only">{{ label }}</span>

  <Transition
    enter-active-class="transition-opacity duration-200 delay-150"
    enter-from-class="opacity-0"
    leave-active-class="transition-opacity duration-150"
    leave-to-class="opacity-0"
  >
    <!-- Over the viewer too, which sits at z-60. A dialog turns clicks off
         everywhere else on the page, so this turns them back on for itself,
         to catch them. The page's colour over the blur keeps the logo clear
         of whatever it lands on, the Stalk button's yellow included. -->
    <div
      v-if="busy"
      class="fixed inset-0 z-70 flex flex-col items-center justify-center gap-y-6 bg-secondary/60 backdrop-blur-sm pointer-events-auto"
    >
      <!-- Said already, in the line above. -->
      <div class="flex flex-col items-center gap-y-3" aria-hidden="true">
        <BaseLogo drawing class="w-32 h-auto" />

        <p v-if="withAd" class="text-sm">
          {{ withAd.line }}
        </p>
      </div>

      <!-- One for each such wait. Blocked, the wait is cut short. -->
      <AdSlot
        v-if="withAd"
        :key="withAd.id"
        unit="box"
        class="w-full"
        @blocked="cutAd"
      />
    </div>
  </Transition>
</template>
