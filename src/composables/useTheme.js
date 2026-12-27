import { computed } from 'vue'
import { useColorMode, useMounted } from '@vueuse/core'

/*
 * The page comes in three colors: dark, light (the yellow) and white. The
 * header's button goes round them in that order.
 *
 * Which one is kept where Nuxt UI keeps its own two, VueUse's color mode,
 * and read from there before anything is drawn (index.html). Dark and light
 * put their class on the page as before; white is a third class, `white`,
 * with neither of the others, and its colors are in style.css.
 *
 * Someone who has never picked gets the system's dark or light, as before:
 * white is only ever picked.
 */
const ORDER = ['dark', 'light', 'white']

const NEXT = {
  dark: 'Switch to light mode',
  light: 'Switch to white mode',
  white: 'Switch to dark mode',
}

export function useTheme() {
  const mode = useColorMode({ modes: { white: 'white' } })

  // A page written out ahead of time is taken over as it was written, which
  // is before any mode was known: light, until the page is up.
  const mounted = useMounted()
  const theme = computed(() => (mounted.value && ORDER.includes(mode.value) ? mode.value : 'light'))

  /** What the button's press does, for screen readers. */
  const nextLabel = computed(() => NEXT[theme.value])

  function next() {
    mode.value = ORDER[(ORDER.indexOf(theme.value) + 1) % ORDER.length]
  }

  return { theme, nextLabel, next }
}
