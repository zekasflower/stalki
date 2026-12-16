import { feedQuery } from '@/utils/feedQuery'

/**
 * How a tweet is shown on a profile's pages: someone else's names its
 * author, the profile's own (`handle`) goes without.
 */
export function variantFor(tweet, handle) {
  return tweet.author.handle.toLowerCase() === handle.toLowerCase() ? 'own' : 'byline'
}

/**
 * A tweet's page in the app. It stays with the profile it is opened from
 * (the route's), so a repost's page sits under whoever reposted it.
 */
export function tweetPagePath(route, tweet) {
  return `/target/${route.params.username || tweet.author.handle}/tweet/${tweet.id}`
}

/**
 * The same page, to open from here: the profile's feed beside it stays as it
 * is shown now, and is there to come back to. The path alone is the link to
 * share.
 */
export function tweetPageTo(route, tweet) {
  return {
    path: tweetPagePath(route, tweet),
    query: route.params.username ? feedQuery(route.query) : {},
  }
}
