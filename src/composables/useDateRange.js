import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { parseDate } from '@internationalized/date'

import { useNow } from '@/composables/useNow'

const X_BEGAN = '2006-03-21'

/** A moment -> its day by the reader's clock, as a date field writes it. */
function dayOf(moment) {
  const date = new Date(moment)
  if (Number.isNaN(date.getTime())) return ''

  const pad = number => String(number).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** "2026-11-20" -> the moment that day starts by the reader's clock, or the
 *  day `days` after it does. */
function startOf(day, days = 0) {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year, month - 1, date + days).getTime()
}

/** Whether `day` is a day there is, written "2026-11-20". */
function isDay(day) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && dayOf(startOf(day)) === day
}

/*
 * The dates under the tabs keep every tab to a stretch of days, either end
 * left open. `from` and `to` are the fields: a calendar date each, as Nuxt
 * UI's date field and calendar give them, or nothing. They start at the day
 * the account was made and today, which is everything, so no limit at all.
 * `dates` is what the feeds go by: the days as moments, once they are
 * narrower than that. They are the address's (`address`, from useFeedAddress),
 * where the fields' go a little after they settle. Typing a year passes
 * through 0002, 0020 and 0202 on its way to 2026, and a day through 2 on its
 * way to 25, and each would otherwise be looked up.
 *
 * `profile` is the account the dates are for.
 */
export function useDateRange(profile, address, { applied } = {}) {
  // Nothing to find before the account was made, or after today. Written as a
  // date field's value reads ("2026-11-20"), which sorts as dates do, and as
  // the calendar dates the fields and their calendars are held to.
  const now = useNow()
  const firstDay = computed(() => dayOf(profile.value?.joinedAt) || X_BEGAN)
  const lastDay = computed(() => dayOf(now.value))
  const firstDate = computed(() => parseDate(firstDay.value))
  const lastDate = computed(() => parseDate(lastDay.value))

  // A day inside those two. Anything else counts as none.
  const within = day => isDay(day) && day >= firstDay.value && day <= lastDay.value

  /** Two days, each maybe none -> the stretch they make, "first..last" with
   *  an open end left empty, or nothing when both are. */
  function stretchOf(...ends) {
    const days = ends.map(day => (within(day) ? day : ''))
    // The wrong way round is read the right way round.
    if (days[0] && days[1] && days[0] > days[1]) days.reverse()

    // The first day there could be a tweet from, and today, are where the
    // fields start: an end left there is an end left open.
    const first = days[0] === firstDay.value ? '' : days[0]
    const last = days[1] === lastDay.value ? '' : days[1]

    return first || last ? `${first}..${last}` : ''
  }

  // By the stretch, so the dates stay the same object, and the feeds stay as
  // they are, while other parts of the address change.
  const stretch = computed(() => stretchOf(address.from.value, address.to.value))

  const dates = computed(() => {
    if (!stretch.value) return null

    const [first, last] = stretch.value.split('..')

    return {
      key: stretch.value,
      since: first ? startOf(first) : undefined,
      // The last day counts in full: up to the start of the day after.
      until: last ? startOf(last, 1) : undefined,
    }
  })

  const from = shallowRef(null)
  const to = shallowRef(null)
  const fields = () => [from, to].map(field => field.value?.toString() ?? '')

  let settling = null

  /** Puts the fields on the dates the address has. */
  function reset() {
    clearTimeout(settling)

    const [first, last] = stretch.value.split('..')
    from.value = first ? parseDate(first) : firstDate.value
    to.value = last ? parseDate(last) : lastDate.value
  }

  reset()

  /** Takes the fields as they stand. */
  function applyDates() {
    clearTimeout(settling)

    const next = stretchOf(...fields())
    if (next === stretch.value) return

    const [first, last] = next.split('..')
    address.set({ from: first, to: last })

    // For the page: dates set in the fields, rather than cleared from them.
    if (next) applied?.()
  }

  watch([from, to], () => {
    clearTimeout(settling)
    settling = setTimeout(applyDates, 600)
  })

  // Back to everything: the day the account was made, to today.
  function clearDates() {
    from.value = firstDate.value
    to.value = lastDate.value

    applyDates()
  }

  // The fields follow the two ends while they are still on them: From when
  // the profile arrives with the day it was made, To when midnight passes.
  watch(firstDate, (day, before) => {
    if (from.value?.compare(before) === 0) from.value = day
  })

  watch(lastDate, (day, before) => {
    if (to.value?.compare(before) === 0) to.value = day
  })

  // Back, say, or a link, brings other dates. Ones that came from the fields
  // leave them as they were typed, an empty one too.
  watch(stretch, () => {
    const days = fields()

    if (stretchOf(...days) !== stretch.value || days.some(day => day && !within(day))) reset()
  })

  onBeforeUnmount(() => clearTimeout(settling))

  // A day picked in a field's calendar is that field's date, there and then,
  // without the pause typing gets: `datesPicked`. (ProfileDates sets the field
  // and closes its calendar first.)
  return { from, to, dates, firstDate, lastDate, clearDates, datesPicked: applyDates, reset }
}
