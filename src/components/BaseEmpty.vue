<!--
  A list with nothing in it yet (Targets, Bookmarks): the page's line in
  large type, the logo's eyes standing in for its double o in a wink, one
  open and one shut, over a smaller line. In the middle of the screen, as
  the 404 page is: the room left under it matches the header above it.
-->
<script setup>
import { computed } from 'vue'

const props = defineProps({
  /**
   * The large line. It needs a double o for the eyes to take the place of:
   * "Still looking.", "No bookmarks yet".
   */
  line: { type: String, required: true },
})

// The letters on either side of the first double o.
const parts = computed(() => {
  const at = props.line.indexOf('oo')
  return [props.line.slice(0, at), props.line.slice(at + 2)]
})
</script>

<template>
  <div class="flex-1 flex flex-col items-center justify-center gap-y-5 pb-(--ui-header-height) text-center">
    <!-- 64px from tablets up. A phone gets 36px, so the longer of the two
         lines fits the narrowest of them without breaking. -->
    <p class="text-4xl md:text-[4rem] leading-none">
      <!-- Read out whole. The drawn line, with eyes for letters, is left
           out of what's read. -->
      <span class="sr-only">{{ line }}</span>

      <!-- The eyes are the field's own (BaseLeftEye, BaseRightEye), sized
           in ems so they stay an o's size at either type size, standing on
           the line the letters stand on. The shut one is the same shape
           pressed to a third of its height, low in its place, where the
           lids would meet.
           `pre` keeps a space that falls right beside the eyes. -->
      <span aria-hidden="true" class="flex items-baseline whitespace-pre">{{ parts[0] }}<span class="inline-flex items-end gap-x-[0.11em] ms-[0.0625em] me-[0.078em] -translate-y-[0.016em]"><BaseLeftEye preserveAspectRatio="none" class="w-[0.469em] h-[0.375em]" /><span class="relative inline-block w-[0.469em] h-[0.375em]"><BaseRightEye preserveAspectRatio="none" class="absolute left-0 bottom-[9%] w-full h-[34%]" /></span></span>{{ parts[1] }}</span>
    </p>

    <p class="text-muted">
      <slot />
    </p>
  </div>
</template>
