<!--
  A place for one of Adsterra's ads (src/utils/ads.js): a banner, in a box
  of the banner's own size so the page doesn't jump when it arrives, or the
  native one, which is as tall as its tiles turn out. Nothing is drawn where
  ads are off (development), and the place closes if the ad's script is
  blocked, so an ad blocker leaves no empty box.
-->
<script setup>
import { computed, nextTick, onMounted, ref, useTemplateRef } from 'vue'

import { BANNERS, adsOn, putBanner, putNative } from '@/utils/ads'

const props = defineProps({
  /** 'wide' (728x90), 'small' (320x50), 'box' (300x250) or 'native'. */
  unit: { type: String, required: true },
})

const holder = useTemplateRef('holder')
const on = ref(false)

// A banner's room, kept from the start.
const room = computed(() => {
  const banner = BANNERS[props.unit]
  return banner ? { minHeight: `${banner.height}px` } : null
})

onMounted(async () => {
  if (!adsOn()) return

  on.value = true
  await nextTick()

  const blocked = () => { on.value = false }

  if (props.unit === 'native') putNative(holder.value, blocked)
  else putBanner(holder.value, props.unit, blocked)
})
</script>

<template>
  <div
    v-if="on"
    ref="holder"
    aria-label="Ad"
    class="flex justify-center"
    :style="room"
  />
</template>
