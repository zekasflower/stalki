import { computed, reactive } from 'vue'

/*
 * The waits between a click and what it opens: a profile being looked up,
 * the media being fetched, a file being saved. While there is any, the
 * screen blurs under the logo drawing itself (BusyOverlay, in the layout),
 * which says what it is waiting for to screen readers.
 */
const waits = reactive(new Map())
let count = 0

const busy = computed(() => waits.size > 0)
const label = computed(() => [...waits.values()].at(-1) ?? '')

export function useBusy() {
  /** Starts a wait, said to screen readers as `what`. Returns its end. */
  function start(what) {
    const id = count++
    waits.set(id, what)

    return () => { waits.delete(id) }
  }

  return { busy, label, start }
}
