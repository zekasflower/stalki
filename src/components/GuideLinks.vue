<!-- The foot of a guide: every guide, so each is a click away from the others.
     Not on the homepage, which stays as it is: there the sitemap leads search
     engines to them. -->
<script setup>
import { guides } from '@/guides'
</script>

<template>
  <footer class="w-full px-4 md:px-8 py-8">
    <nav aria-label="Guides">
      <ul class="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm">
        <li v-for="guide in guides" :key="guide.slug">
          <ULink :to="`/${guide.slug}`" exact active-class="text-default">
            {{ guide.label }}
          </ULink>
        </li>
      </ul>
    </nav>
  </footer>
</template>
