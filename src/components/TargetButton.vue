<script setup>
defineProps({
  // Whether the account is saved as a target.
  targeting: { type: Boolean, default: false },
})
</script>

<!-- Solid while the account isn't a target. Once it is, outlined and reading
     "Targeting" in the text colour, as on the Targets page's design, and
     pressing it again lets the account go. -->
<template>
  <UButton
    :variant="targeting ? 'outline' : 'solid'"
    size="md"
    :ui="{
      base: ['px-4 ring-oil dark:ring-zinc-500 white:ring-zinc-400', targeting && 'text-default']
    }"
  >
    {{ targeting ? 'Targeting' : 'Target' }}
  </UButton>
</template>
