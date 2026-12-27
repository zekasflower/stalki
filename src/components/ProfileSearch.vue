<script setup>
import { computed, useTemplateRef } from 'vue'

// The field's own text, as it is typed.
const search = defineModel({ type: String, default: '' })

defineProps({
  /**
   * On a phone, a banner is up at the foot of the screen (AdBar): the bar
   * stands on it rather than at the screen's edge, and leaves the room under
   * its line to the banner's own, where its X is.
   */
  lifted: { type: Boolean, default: false },
})

// The words are wanted at once, without the pause typing gets: on Enter, and
// from the X.
const emit = defineEmits(['search'])

function searchNow() {
  emit('search')
}

// The X in the field: the words go at once, without the pause typing gets,
// and the field keeps the focus for the next search.
const searchField = useTemplateRef('searchField')

function clearSearch() {
  search.value = ''
  searchNow()
  searchField.value?.inputRef?.focus()
}

// The search field, dressed as the form's: no box, with the Stalk field's
// room above and below its words, and flush with the column at the sides.
// Its words are set like the tabs', in the text colour, and its placeholder
// muted, as the date fields' are, with none of the accent.
//
// Once something is typed, its X stands at the right end, flush with the
// line, and the words keep clear of it. On the right whichever way they
// read, so the room is kept on the right too, not at the words' end, which
// for Arabic is the left.
const searchFieldUi = computed(() => ({
  root: 'w-full',
  // At md and up, as the Stalk field sets its own size. On a phone its line
  // is a little taller, as the bar's design draws the field.
  base: [
    'px-0 py-1.5 rounded-none ring-0 max-md:leading-5 md:text-sm font-medium text-default placeholder:text-muted',
    search.value && 'pe-0 pr-6',
  ],
  trailing: 'pe-0',
}))
</script>

<!-- The words every tab is kept to, in the form's own kind of
     field: plain text over its drawn line, with its name inside it
     until something is typed, as the Stalk field has. On a phone
     it is always in reach, in a bar of the page's colour along the
     bottom of the screen. -->
<template>
  <div
    class="
      flex flex-col
      fixed inset-x-0 z-10 bg-secondary px-4 pt-2 sm:px-6
      md:static md:z-auto md:bg-transparent md:p-0
    "
    :class="lifted ? 'bottom-(--ad-bar) pb-0' : 'bottom-0 pb-6'"
  >
    <UInput
      ref="searchField"
      v-model="search"
      variant="none"
      size="xs"
      dir="auto"
      placeholder="Search"
      aria-label="Search"
      autocomplete="off"
      enterkeyhint="search"
      :ui="searchFieldUi"
      @keydown.enter="searchNow"
    >
      <!-- Clears the words, in the muted icon style of the calendar
           buttons under it. -->
      <template v-if="search" #trailing>
        <UButton
          variant="link"
          color="neutral"
          size="xs"
          icon="lucide:x"
          aria-label="Clear search"
          :ui="{ base: 'p-0.5 text-muted' }"
          @click="clearSearch"
        />
      </template>
    </UInput>

    <BaseBorder plain class="w-full" />
  </div>
</template>
