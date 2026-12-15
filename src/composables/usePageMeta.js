import { useHead, useSeoMeta } from '@unhead/vue'

// The live site's address. Search engines and link previews need whole ones,
// and a page is written out (scripts/prerender.js) before it has any.
export const SITE_URL = 'https://stalki.app'

/**
 * What a page that search engines list says about itself: its title and
 * description, the same two for a shared link's card, and its one true
 * address. The card's picture stays the one in index.html.
 */
export function usePageMeta({ title, description, path }) {
  const url = () => SITE_URL + path()

  useSeoMeta({
    title,
    description,
    ogTitle: title,
    ogDescription: description,
    ogUrl: url,
  })

  useHead({ link: [{ rel: 'canonical', href: url }] })
}
