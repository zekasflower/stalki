<!--
  A guide: a page that answers something people search for, with the homepage's
  field right under the answer, so they can do it there and then. Its words
  are in content/guides, one file a page.
-->
<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useHead } from '@unhead/vue'

import { usePageMeta } from '@/composables/usePageMeta'
import { guideFor, relatedTo } from '@/guides'

const route = useRoute()

// The router only lets a guide's own address through. Leaving for another
// page, the address changes before this one is gone, so it keeps the last.
const guide = computed(last => guideFor(route.params.slug) ?? last)
const related = computed(() => relatedTo(guide.value))

usePageMeta({
  title: () => guide.value.title,
  description: () => guide.value.description,
  path: () => `/${guide.value.slug}`,
})

// The questions again, in the form search engines read. A "<" is written as
// its code, so no answer could ever close the script early.
const questions = computed(() => JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: guide.value.faq.map(({ q, a }) => ({
    '@type': 'Question',
    name: q,
    acceptedAnswer: { '@type': 'Answer', text: a },
  })),
}).replaceAll('<', '\\u003c'))

useHead({ script: [{ type: 'application/ld+json', innerHTML: questions }] })
</script>

<template>
  <div class="flex-1 flex flex-col">
    <UContainer class="flex-1 flex flex-col items-center gap-y-16 md:gap-y-20 pt-10 md:pt-16 pb-16 md:pb-20">
      <!-- The field's width, as on the homepage. -->
      <div class="w-full max-w-162 2xl:max-w-180 flex flex-col items-center gap-y-12 md:gap-y-14">
        <div class="flex flex-col gap-y-5 text-center">
          <h1 class="text-4xl md:text-5xl text-primary text-balance">
            {{ guide.h1 }}
          </h1>
          <p class="text-lg md:text-xl text-pretty">
            {{ guide.answer }}
          </p>
        </div>

        <StalkForm class="w-full" />
      </div>

      <!-- The logo's eyes peek over the top of the picture, along the brush
           line, as they do on the 404 page. -->
      <div v-if="guide.image" class="w-full">
        <div class="relative mx-auto w-28 md:w-40 aspect-[396/65] overflow-hidden" aria-hidden="true">
          <BaseLeftEye
            preserveAspectRatio="none"
            class="absolute top-0 left-0 w-[34.22%] h-[154.52%]"
          />
          <BaseRightEye
            preserveAspectRatio="none"
            class="absolute top-0 right-0 w-[34.22%] h-[154.52%]"
          />
        </div>
        <BaseBorder class="relative block w-full" />
        <img
          :src="guide.image.src"
          :alt="guide.image.alt"
          :width="guide.image.width"
          :height="guide.image.height"
          class="w-full h-auto"
        >
        <BaseBorder class="relative block w-full" />
      </div>

      <div class="w-full max-w-162 2xl:max-w-180 flex flex-col gap-y-12 md:gap-y-14 text-lg">
        <section v-if="guide.steps" class="flex flex-col gap-y-4">
          <h2 class="text-2xl md:text-3xl text-primary">
            How it works
          </h2>
          <ol class="list-decimal ps-6 marker:text-muted flex flex-col gap-y-2">
            <li v-for="step in guide.steps" :key="step" class="ps-1">
              {{ step }}
            </li>
          </ol>
        </section>

        <section v-for="section in guide.sections" :key="section.title" class="flex flex-col gap-y-4">
          <h2 class="text-2xl md:text-3xl text-primary">
            {{ section.title }}
          </h2>

          <!-- One item is a paragraph, more are a list. -->
          <p v-if="section.items.length === 1">
            {{ section.items[0].text }}
          </p>
          <component
            :is="section.ordered ? 'ol' : 'ul'"
            v-else
            class="ps-6 marker:text-muted flex flex-col gap-y-2"
            :class="section.ordered ? 'list-decimal' : 'list-disc'"
          >
            <li v-for="item in section.items" :key="item.text" class="ps-1">
              <strong v-if="item.lead" class="font-semibold">{{ item.lead }}</strong>
              {{ item.text }}
            </li>
          </component>
        </section>

        <section class="flex flex-col gap-y-4">
          <h2 class="text-2xl md:text-3xl text-primary">
            Questions
          </h2>
          <dl class="flex flex-col gap-y-5">
            <div v-for="{ q, a } in guide.faq" :key="q">
              <dt class="font-semibold">
                {{ q }}
              </dt>
              <dd>{{ a }}</dd>
            </div>
          </dl>
        </section>

        <section class="flex flex-col gap-y-4">
          <h2 class="text-2xl md:text-3xl text-primary">
            Keep stalking
          </h2>
          <ul class="flex flex-col items-start gap-y-2">
            <li v-for="other in related" :key="other.slug">
              <ULink :to="`/${other.slug}`" class="text-primary underline">
                {{ other.label }}
              </ULink>
            </li>
          </ul>
        </section>

        <p class="text-base text-muted">
          Stalki only shows posts from public accounts. Protected accounts stay private.
        </p>
      </div>
    </UContainer>

    <GuideLinks />
  </div>
</template>
