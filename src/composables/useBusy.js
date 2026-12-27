import { computed, reactive } from 'vue'

import { adsOn } from '@/utils/ads'

/*
 * The waits between a click and what it opens: a profile being looked up,
 * the media being fetched, a file being saved. While there is any, the
 * screen blurs under the logo drawing itself (BusyOverlay, in the layout),
 * which says what it is waiting for to screen readers.
 *
 * Four of them show an ad under the logo, with a line saying what is
 * loading: a profile opened from the form, See all media, sorting by oldest
 * and a stretch of dates picked (startWithAd). Such a wait lasts three
 * seconds whatever it waits for, what is here already included, then moves
 * on by itself. A visitor meets one in thirty seconds at most: until the
 * next is due, the same four wait only as long as they have to, with no ad,
 * as they did before there were any.
 */
const waits = reactive(new Map())
let count = 0

const busy = computed(() => waits.size > 0)
const label = computed(() => [...waits.values()].at(-1)?.what ?? '')
// The wait an ad is up for, if there is one: its `id` and its `line`.
const withAd = computed(() => [...waits.values()].filter(wait => wait.line).at(-1) ?? null)

// How long a wait with an ad lasts, and how far apart two of them start.
const AD_WAIT_MS = 3000
const AD_EVERY_MS = 30_000

// When the last one started. Kept for the visitor, not the page, so a reload
// or another tab doesn't bring the next one sooner.
const LAST_AD = 'stalki:ad-wait-at'
let lastAd = 0
// Their script couldn't be fetched (an ad blocker): no more are tried.
let blocked = false

function adDue() {
  if (blocked || !adsOn()) return false

  let kept = 0

  try {
    kept = Number(localStorage.getItem(LAST_AD)) || 0
  } catch {
    // Nothing kept: this page's own count stands.
  }

  const now = Date.now()
  const last = Math.max(lastAd, kept)

  // A time yet to come is a clock put back since, and counts for nothing.
  return last > now || now - last >= AD_EVERY_MS
}

export function useBusy() {
  /** Starts a wait, said to screen readers as `what`. Returns its end. */
  function start(what) {
    const id = count++
    waits.set(id, { id, what })

    return () => { waits.delete(id) }
  }

  /**
   * Starts a wait that shows an ad, with `line` under the logo, where one is
   * due. It ends three seconds on, or when the end it returns is called if
   * that comes later; the end returns a promise, kept once the wait is over.
   *
   * Where none is due it is an ordinary wait, or none at all when there is
   * nothing to wait for (`needed` false: what was asked for is here already).
   */
  function startWithAd(line, { what = line, needed = true } = {}) {
    if (!adDue()) return needed ? start(what) : () => {}

    lastAd = Date.now()

    try {
      localStorage.setItem(LAST_AD, String(lastAd))
    } catch {
      // Counted for this page alone, then.
    }

    const id = count++
    let timeUp = false
    let finish = null

    const end = () => {
      timeUp = true
      finish?.()
    }
    const timer = setTimeout(end, AD_WAIT_MS)
    const cut = () => {
      clearTimeout(timer)
      end()
    }

    waits.set(id, { id, what, line, cut })

    return () => new Promise((resolve) => {
      finish = () => {
        waits.delete(id)
        resolve()
      }

      if (timeUp) finish()
    })
  }

  /** There is no ad to be had: waits kept up for one end with their work. */
  function cutAd() {
    blocked = true
    for (const wait of waits.values()) wait.cut?.()
  }

  return { busy, label, withAd, start, startWithAd, cutAd }
}
