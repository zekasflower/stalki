/*
 * What a profile's address can hold besides the handle, so a link opens its
 * feed just so (useFeedAddress reads and writes them):
 *
 *   tab     replies, media
 *   view    grid
 *   sortBy  oldest, popular
 *   search  the words its tweets are kept to
 *   from    the first day, as 2026-11-20
 *   to      the last day, the same way
 *
 * What isn't there is as the profile opens by itself: its tweets, in a list,
 * newest first, all of them.
 */
const KEYS = ['tab', 'view', 'sortBy', 'search', 'from', 'to']

/** Only those of `query`, to take along to another page of the same profile. */
export function feedQuery(query) {
  return Object.fromEntries(KEYS.filter(key => query[key] != null).map(key => [key, query[key]]))
}
