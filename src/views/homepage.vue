<!--
  Phones get the sizes their Figma frame draws. From 1440px (2xl) it's the
  desktop design's. Between, from tablets (md) up, they're a tenth smaller:
  they read a bit big at 1280px, and a tablet's shouldn't be any bigger.
-->
<script setup>
import { usePageMeta } from '@/composables/usePageMeta'

usePageMeta({
  title: 'Stalki: View Any Twitter Account Without Logging In, Oldest First',
  description: 'Type a Twitter handle, press Let’s Stalk, and we bring back everything they’ve posted: tweets, replies, media and the numbers.',
  path: () => '/',
})
</script>

<template>
  <div class="flex-1 flex flex-col items-center px-4 md:px-8 pt-24 md:pt-[16vh] 2xl:pt-[18vh]">
    <!-- The field's width. A phone's spans the screen, up to a tablet's. -->
    <div class="w-full max-w-162 2xl:max-w-180 flex flex-col items-center gap-y-16 md:gap-y-18 2xl:gap-y-20">
      <BaseLogo class="w-50 md:w-54 2xl:w-60 h-auto" />

      <div class="w-full flex flex-col items-center gap-y-6 md:gap-y-8">
        <StalkForm class="w-full" />

        <!-- Where the lookups' bill gets paid: Ko-fi, in a tab of its own. -->
        <p class="text-sm text-muted text-center">
          Stalki is free.
          <ULink
            to="https://ko-fi.com/divlopr"
            target="_blank"
            rel="noopener noreferrer"
            class="text-primary underline"
          >
            Help cover the API bill.
          </ULink>
        </p>
      </div>
    </div>
  </div>
</template>
