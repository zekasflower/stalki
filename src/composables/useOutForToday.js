import { ref } from 'vue'

/*
 * The day's lookups are gone, everyone's together (the cap in
 * api/twitter.js). The dialog that says so (OutForToday, in the layout) is
 * opened from here by the lookup that was turned down.
 */
const open = ref(false)
// Whether it has been said on this visit: the dialog is fetched only then.
const said = ref(false)
// How long until there are new ones, in words: "9 hours".
const left = ref('')

function inWords(seconds) {
  const minutes = Math.max(1, Math.ceil(seconds / 60))
  const [count, unit] = minutes < 60 ? [minutes, 'minute'] : [Math.round(minutes / 60), 'hour']

  return `${count} ${unit}${count === 1 ? '' : 's'}`
}

export function useOutForToday() {
  /** Opens the dialog, with the `seconds` until the next day's lookups.
   *  Closed once, it comes back only for a lookup that says `again`. */
  function say({ seconds, again }) {
    if (said.value && !again) return

    left.value = seconds ? inWords(seconds) : ''
    said.value = true
    open.value = true
  }

  return { open, said, left, say }
}
