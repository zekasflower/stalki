<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import { useMediaViewer } from '@/composables/useMediaViewer'
import { viewerQuery } from '@/composables/useViewerAddress'
import { vShimmer } from '@/directives/shimmer'
import { useTargetsStore } from '@/stores/targets'
import { compactNumber, monthAndYear } from '@/utils/format'

const props = defineProps({
  // The account, as the store holds it.
  profile: { type: Object, required: true },
  // The handle as the address has it.
  username: { type: String, required: true },
})

const targets = useTargetsStore()

const stats = computed(() => [
  { label: 'Following', value: compactNumber(props.profile?.following) },
  { label: 'Followers', value: compactNumber(props.profile?.followers) },
  { label: 'Tweets', value: compactNumber(props.profile?.tweets) },
])

// Saved in the browser, so the button says the same on every visit and the
// account has a row on the Targets page.
const isTarget = computed(() => targets.has(props.username))

function toggleTarget() {
  if (isTarget.value) targets.remove(props.profile.handle)
  else targets.add(props.profile)
}

const bannerFailed = ref(false)

// Looking someone else up from here reuses this component, so what belonged
// to the last profile is cleared.
watch(() => props.username, () => { bannerFailed.value = false })

// The picture and the banner open in the viewer, as a tweet's media does, the
// two as one list so the arrows lead from either to the other. Their sizes
// aren't known ahead, so the viewer measures each as it loads. The picture
// shown here is the 400px one; the address without a size is the upload.
const viewer = useMediaViewer()

const pictures = computed(() => {
  const { avatar, banner, handle, name } = props.profile ?? {}
  const list = []

  if (avatar) {
    list.push({
      id: 'avatar',
      address: 'avatar',
      key: `avatar:${avatar}`,
      type: 'photo',
      src: avatar,
      full: avatar.replace('_400x400.', '.'),
      alt: `${name || `@${handle}`} profile picture`,
      handle,
      video: null,
    })
  }

  if (banner && !bannerFailed.value) {
    list.push({
      id: 'banner',
      address: 'banner',
      key: `banner:${banner}`,
      type: 'photo',
      src: banner,
      full: banner,
      name: `${handle}-banner.jpg`,
      alt: `@${handle} profile banner`,
      handle,
      video: null,
    })
  }

  return list
})

function openPicture(id) {
  viewer.show(pictures.value, pictures.value.findIndex(item => item.id === id))
}

// The address can ask for either, as it does for a tweet's media
// (useViewerAddress).
const route = useRoute()

watch(() => viewerQuery(route.query).media, (id) => {
  if (!viewer.open.value && pictures.value.some(item => item.id === id)) openPicture(id)
}, { immediate: true })
</script>

<!-- The profile at the head of its page: banner, picture, name, bio and
     counts, with the Target button. -->
<template>
  <div class="max-md:order-2 space-y-1.5">
    <header>
      <!-- On a phone the banner reaches the screen's edges. -->
      <div class="-mx-4 sm:-mx-6 md:mx-0">
        <!-- Keyed by the picture, as the avatar is: given another one,
             the browser would keep showing the last profile's until the
             new one came, beside the new name, rather than the shimmer.
             Three times as wide as it's tall, the shape X shows banners
             in and the size they're asked for (1500x500), so none of it
             is cut off. -->
        <img
          v-if="profile?.banner && !bannerFailed"
          :key="profile.banner"
          v-shimmer
          class="aspect-3/1 w-full object-cover cursor-zoom-in"
          :src="profile.banner"
          :alt="`@${profile.handle} profile banner`"
          @error="bannerFailed = true"
          @click="openPicture('banner')"
        />

        <!-- No banner, or one that won't load: our logo in a space the
             same size, so the header keeps its shape. -->
        <div
          v-else
          class="aspect-3/1 flex items-center justify-center"
        >
          <BaseLogo muted class="w-24 h-auto" aria-hidden="true" />
        </div>
      </div>

      <!-- The picture reaches up over the banner, with Target across
           from it. From tablets up the name goes under the two. On a
           phone the picture is smaller and the name stands between
           them. -->
      <div
        class="
          grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 pt-2
          md:grid-cols-[1fr_auto] md:items-center md:gap-x-0 md:pt-0 md:-mt-6
        "
      >
        <UAvatar
          :key="profile?.avatar ?? ''"
          v-shimmer
          :src="profile?.avatar ?? undefined"
          :alt="profile?.name ?? username"
          :ui="{
            root: `
              size-20 p-[4.5px] -mt-9 bg-transparent inset-ring-8 inset-ring-secondary
              md:size-28 md:p-1.5 md:mt-0 md:ms-2
            `,
            image: 'cursor-zoom-in',
          }"
          @click="profile?.avatar && openPicture('avatar')"
        >
          <!-- Shown when there is no picture, or it won't load. -->
          <BaseLogo muted class="w-10 md:w-14 h-auto" aria-hidden="true" />
        </UAvatar>

        <div class="min-w-0 md:col-span-2 md:row-start-2 md:mt-3">
          <h1 class="text-xl md:text-2xl font-bold wrap-anywhere">{{ profile?.name || username }}</h1>
          <!-- The account's own spelling, not however the address had it. -->
          <p class="text-sm md:text-base text-muted">@{{ profile.handle }}</p>
        </div>

        <TargetButton
          class="mt-2.5 md:mt-0 md:me-4 md:col-start-2 md:row-start-1"
          :targeting="isTarget"
          @click="toggleTarget"
        />
      </div>
    </header>

    <BaseLinkedText
      v-if="profile.bioParts.length"
      :parts="profile.bioParts"
      class="text-sm md:text-base"
    />

    <div
      v-if="profile?.location || profile?.website"
      class="flex gap-x-4 flex-wrap text-muted text-sm"
    >
      <div v-if="profile.location" class="inline-flex items-center gap-x-1">
        <UIcon name="game-icons:cave-entrance" class="size-4" />
        {{ profile.location }}
      </div>

      <ULink
        v-if="profile.website"
        :to="profile.website.href"
        target="_blank"
        rel="noopener noreferrer"
        class="text-primary underline"
      >
        {{ profile.website.label }}
      </ULink>
    </div>

    <div v-if="profile?.joinedAt" class="flex gap-x-4 flex-wrap text-muted text-sm">
      <div class="inline-flex items-center gap-x-1">
        <UIcon name="game-icons:potion-of-madness" class="size-4" />
        Joined {{ monthAndYear(profile.joinedAt) }}
      </div>
    </div>

    <div v-if="profile" class="flex gap-x-4 flex-wrap text-sm text-muted">
      <div
        v-for="stat in stats"
        :key="stat.label"
        class="inline-flex items-center gap-x-1"
      >
        <strong class="font-semibold text-default">{{ stat.value }}</strong>
        {{ stat.label }}
      </div>
    </div>
  </div>
</template>
