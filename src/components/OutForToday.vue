<!--
  The day's lookups are gone (useOutForToday): why there is a limit, when
  there are new ones, and that support is what raises it.
-->
<script setup>
import { useOutForToday } from '@/composables/useOutForToday'

const { open, left } = useOutForToday()

const TITLE = 'That’s all the stalking for today.'
const WHY = 'Every profile we fetch costs us, so there’s a daily limit, and everyone together just hit it.'
</script>

<template>
  <!-- Over the media viewer (z-60), which can run out too. -->
  <UModal
    v-model:open="open"
    :title="TITLE"
    :description="WHY"
    :ui="{
      overlay: 'z-65 bg-black-pearl/50 dark:bg-black/60',
      content: `
        z-65 w-[calc(100vw-2rem)] max-w-md rounded-none shadow-none divide-y-0
        bg-secondary ring-oil/30 dark:ring-zinc-700 white:ring-zinc-300
      `
    }"
  >
    <template #content>
      <div class="flex flex-col items-center gap-y-8 px-6 pt-10 pb-6 md:px-10 md:pt-12 md:pb-8 text-center overflow-y-auto">
        <!-- Read out already, as the dialog's title and description. -->
        <div class="flex flex-col gap-y-3">
          <p class="text-2xl md:text-3xl text-balance" aria-hidden="true">
            {{ TITLE }}
          </p>
          <p class="text-muted text-pretty" aria-hidden="true">
            {{ WHY }}
          </p>
          <p class="text-pretty">
            Your support raises that limit, so we can all stalk more.
          </p>
        </div>

        <div class="w-full flex flex-col items-center gap-y-3">
          <!-- Ko-fi, in a tab of its own, as on a profile. -->
          <UButton
            to="https://ko-fi.com/divlopr"
            target="_blank"
            rel="noopener noreferrer"
            size="md"
            class="w-full justify-center"
            :ui="{ base: 'px-4 py-2.5' }"
          >
            Support us?
          </UButton>

          <UButton
            variant="link"
            size="md"
            class="text-muted hover:text-default"
            @click="open = false"
          >
            {{ left ? `I’ll wait ${left}` : 'I’ll wait' }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
