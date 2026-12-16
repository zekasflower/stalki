import { useRoute, useRouter } from 'vue-router'

/** A query value as text: "" when it isn't there, the first when it's given
 *  more than once. */
export function textOf(value) {
  return String((Array.isArray(value) ? value[0] : value) ?? '').trim()
}

// The change on its way to the address, if any. Shared by the whole app: the
// router takes a moment to move, and a second change made meanwhile cancels
// the first, so it has to bring the first one along.
let waiting = null

/*
 * The address's query, where a page keeps how it is shown, so a link or a
 * reload opens it the same way. Reading is the route's own; this is for
 * writing to it.
 */
export function useQuery() {
  const route = useRoute()
  const router = useRouter()

  /**
   * Sets the keys in `changes`, dropping any that come to nothing, and leaves
   * the rest of the query as it is. It takes the place of the address it
   * changes, so Back still leaves the page, unless `push` says it is somewhere
   * to come back from. `to` is another page to take the query to.
   */
  async function change(changes, { push = false, to = null } = {}) {
    const mine = {
      changes: { ...waiting?.changes, ...changes },
      push: push || Boolean(waiting?.push),
      to: to ?? waiting?.to ?? null,
    }
    waiting = mine

    const query = Object.fromEntries(
      Object.entries({ ...route.query, ...mine.changes }).filter(([, value]) => value != null && value !== '')
    )
    const address = { ...(mine.to ?? { path: route.path, hash: route.hash }), query }

    try {
      await (mine.push ? router.push(address) : router.replace(address))
    } finally {
      if (waiting === mine) waiting = null
    }
  }

  return { route, router, change }
}
