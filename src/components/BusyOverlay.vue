<script setup>
import { useBusy } from '@/composables/useBusy'

const { busy, label } = useBusy()
</script>

<!-- While a click waits before it can open what it asked for (useBusy),
     the whole screen blurs, viewer and all, under our logo drawing itself,
     and nothing can be clicked until it lifts. It comes in after a moment,
     so a wait too short to notice doesn't flash it. -->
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
      class="fixed inset-0 z-70 flex items-center justify-center bg-secondary/60 backdrop-blur-sm pointer-events-auto"
      aria-hidden="true"
    >
      <BaseLogo drawing class="w-32 h-auto" />
    </div>
  </Transition>
</template>
