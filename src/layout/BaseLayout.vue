<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'

const route = useRoute()

// Not while a page is being written out (src/entry-server.js): the viewer
// asks about the screen as it is set up, and there is none.
const inBrowser = !import.meta.env.SSR

// On a phone, a profile's tabs take the top of the screen once it has
// scrolled away (TargetPage), so there the header leaves with the profile.
// A tweet's page has no tabs on a phone, so its header stays.
const leavesOnPhones = computed(() => route.name === 'target')
</script>

<template>
  <UApp>
    <!-- The links sit in the middle at every width, so there's nothing for
         the mobile menu toggle to open. Both sides take an equal share of the
         row whatever is in them, so the links stay at the exact centre of the
         screen and the logo, when there is one, doesn't push them over. The
         header stays at the top while the page scrolls, in the page's own
         colour, so tweets pass under it rather than showing through. (Not
         on a profile on a phone: see leavesOnPhones.) -->
    <UHeader
      :toggle="false"
      :ui="{
        root: ['bg-secondary border-b-0 backdrop-blur-none', leavesOnPhones && 'max-md:static'],
        left: 'flex-1',
        center: 'flex',
        right: 'flex-1'
      }"
    >
      <!-- The homepage shows the logo large in the page, and the 404 page
           its eyes, so not here too. -->
      <template #left>
        <div>
          <ULink v-if="route.path !== '/' && route.name !== 'not-found'" to="/" aria-label="Stalki">
            <BaseLogo class="w-16 md:w-20 h-auto" />
          </ULink>
        </div>
      </template>

      <!-- Both links always, even with nothing behind them yet: an empty
           list opens on its empty state. The page you're on in the text
           color, the rest muted. `exact` is what has the link tell screen
           readers it's the current page. -->
      <nav class="flex items-center">
        <ULink to="/targets" exact class="px-3 py-1.5" active-class="text-default">
          Targets
        </ULink>

        <ULink to="/bookmarks" exact class="px-3 py-1.5" active-class="text-default">
          Bookmarks
        </ULink>
      </nav>

      <template #right>
        <UColorModeButton
          color="primary"
          variant="link"
          size="xl"
          :ui="{
            base: 'p-1',
            leadingIcon: 'size-6 [&_path]:stroke-[1.5px] [&_circle]:stroke-[1.5px]'
          }"
        />
      </template>
    </UHeader>

    <RouterView />

    <!-- Opened by whichever tweet's media is clicked (useMediaViewer). -->
    <MediaViewer v-if="inBrowser" />

    <!-- Over everything while a click waits on a lookup (useBusy). -->
    <BusyOverlay />
  </UApp>
</template>
