<script setup>
import { ref } from 'vue'

import { useMediaQuery } from '@/composables/useMediaQuery'

// The two fields: a calendar date each, or nothing (see useDateRange).
const from = defineModel('from', { type: Object, default: null })
const to = defineModel('to', { type: Object, default: null })

defineProps({
  // The two ends the fields and their calendars are held to.
  firstDate: { type: Object, required: true },
  lastDate: { type: Object, required: true },
  // What the feeds are kept to, once the fields are narrower than that.
  dates: { type: Object, default: null },
})

// `picked` once a day is picked in a calendar, which counts there and then,
// and `clear` from "Clear dates".
const emit = defineEmits(['picked', 'clear'])

// From tablets up the profile stands beside the tweets, and this with it.
const tabletUp = useMediaQuery('(min-width: 48rem)')

// The row the two fields sit in, as wide as the profile column. Their
// calendars open under it, each on its field's side: From's from the row's
// start, To's back from its end, so neither reaches over the tweets. Below
// 1280px the column is too narrow for the two side by side, so To sits under
// From, and both calendars open under the pair from its start, where the two
// fields line up.
//
// On a phone the row is as wide as the screen's column, so the two are side
// by side again, with their calendars as from 1280px.
const datesRow = ref(null)
const datesSideBySide = useMediaQuery('(min-width: 80rem)')

const dateFields = [
  { label: 'From', model: from, open: ref(false), align: 'start' },
  { label: 'To', model: to, open: ref(false), align: 'end' },
]

// A day picked in a field's calendar is that field's date, there and then,
// and the calendar is done. Picking the day it already had takes it away.
function pickDay(field, day) {
  field.model.value = day ?? null
  field.open.value = false

  emit('picked')
}

function clearDates() {
  emit('clear')
}

// Nuxt UI's date field, dressed as the form's field: no box, the dates in
// the text colour, the parts not filled in yet muted, and the part being
// typed in tinted with the text colour, with none of the accent. The parts
// are narrowed to fit two fields side by side.
const dateFieldUi = {
  base: 'p-0 rounded-none font-normal text-default',
  segment: `
    rounded-none data-placeholder:text-muted focus:bg-inverted/15
    data-[segment=day]:w-6 data-[segment=month]:w-7 data-[segment=year]:w-9
  `,
}

// Its calendar, in the page's own colours: squared like the buttons, the
// picked day filled with the text colour rather than the accent, everything
// around the days muted. It stands above what a phone keeps on screen, the
// tabs' line at the top and the search bar at the bottom: opening upwards
// for want of room below, it would otherwise pass behind the tabs.
const calendarPopoverUi = {
  content: 'z-20 rounded-none shadow-none bg-secondary ring-oil/30 dark:ring-zinc-700 white:ring-zinc-300',
}

const calendarUi = {
  headCell: 'rounded-none font-medium text-muted',
  // Nuxt UI's neutral fill is plain white. This one is the page's own text
  // colour, with the page's colour on it, like the Stalk button reversed.
  cellTrigger: 'rounded-none data-selected:bg-(color:--ui-text) data-selected:text-secondary',
}

// The calendar's own buttons are ghost ones, whose hover is a grey box.
// These are the plain kind the rest of the page uses.
const calendarButton = { variant: 'link' }
</script>

<!-- The dates every tab is kept to. Each is typed into the field,
     day first, or picked from the calendar its icon opens, over
     the form's drawn line. Side by side from 1280px. Below that,
     To sits under From: each field's box gives way (`contents`),
     so the two labels share the grid's first column and the
     fields line up in its second. A phone's column has the room
     for them side by side again. (On the narrowest, To goes
     under From.) -->
<!-- Two roots, the row and "Clear dates" under it, so each takes its own
     place in the column around them. -->
<template>
  <div
    ref="datesRow"
    class="
      max-md:order-3 max-md:mb-3 flex flex-wrap items-start gap-x-4 gap-y-3
      md:grid md:grid-cols-[auto_auto] md:justify-start md:items-center md:gap-x-2
      xl:flex xl:flex-nowrap xl:items-start xl:gap-x-4
    "
  >
    <div
      v-for="field in dateFields"
      :key="field.label"
      class="flex items-center gap-x-2 text-sm font-medium text-muted md:contents xl:flex"
    >
      <span>{{ field.label }}</span>

      <!-- As wide as the field and its icon: `w-0 min-w-full` keeps
           the drawn line, 720px by itself, from stretching it. -->
      <span class="flex flex-col">
        <span class="flex items-center gap-x-1">
          <UInputDate
            v-model="field.model.value"
            variant="none"
            size="xs"
            locale="en-GB"
            :min-value="firstDate"
            :max-value="lastDate"
            :aria-label="`${field.label} date`"
            :ui="dateFieldUi"
          />

          <!-- The calendar opens under the row, on its own field's
               side of it, rather than hanging off the icon. Under
               the stacked pair, both open from its start. -->
          <UPopover
            v-model:open="field.open.value"
            :reference="datesRow ?? undefined"
            :content="{ align: tabletUp && !datesSideBySide ? 'start' : field.align, sideOffset: 8 }"
            :ui="calendarPopoverUi"
          >
            <UButton
              variant="link"
              color="neutral"
              size="xs"
              icon="lucide:calendar"
              :aria-label="`Pick the ${field.label.toLowerCase()} date`"
              :ui="{ base: 'p-0.5 text-muted' }"
            />

            <template #content>
              <UCalendar
                :model-value="field.model.value"
                color="neutral"
                size="sm"
                locale="en-GB"
                :min-value="firstDate"
                :max-value="lastDate"
                :prev-year="calendarButton"
                :next-year="calendarButton"
                :prev-month="calendarButton"
                :next-month="calendarButton"
                :view-control="calendarButton"
                :ui="calendarUi"
                class="p-2"
                @update:model-value="pickDay(field, $event)"
              />
            </template>
          </UPopover>
        </span>

        <BaseBorder plain class="w-0 min-w-full" />
      </span>
    </div>
  </div>

  <UButton
    v-if="dates"
    variant="link"
    color="neutral"
    size="md"
    class="max-md:order-3 max-md:mb-3 self-start p-0"
    @click="clearDates"
  >
    Clear dates
  </UButton>
</template>
