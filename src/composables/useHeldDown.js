import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

/*
 * From tablets up the profile's column stays just under the header, as tall
 * as the window below it, with the Support button at its foot. Whatever
 * stands above the two columns (a desktop's banner) holds the column down by
 * its own height until the page has scrolled that away, and for as long the
 * foot of a column that tall is under the window's edge, the button with it.
 *
 * So the column is told how far down it is held (`held`, in px) and is that
 * much shorter: where the columns start, `row`, against where the column
 * stays, `column`. Read again whenever the page scrolls or changes size, and
 * when what stands above them comes or goes (`measure`).
 */
export function useHeldDown({ row, column }) {
  const held = ref(0)

  function read() {
    if (!row.value || !column.value) {
      held.value = 0
      return
    }

    // Where it stays is its own `top`: no length on a phone, where it has no
    // box to stay anywhere.
    const stays = parseFloat(getComputedStyle(column.value).top)

    held.value = Number.isFinite(stays)
      ? Math.max(0, Math.round(row.value.getBoundingClientRect().top - stays))
      : 0
  }

  /** Reads it once the page has been drawn as it now is. */
  function measure() {
    nextTick(read)
  }

  onMounted(() => {
    window.addEventListener('scroll', read, { passive: true })
    window.addEventListener('resize', read, { passive: true })
  })

  onBeforeUnmount(() => {
    window.removeEventListener('scroll', read)
    window.removeEventListener('resize', read)
  })

  watch([row, column], read, { flush: 'post' })

  return { held, measure }
}
