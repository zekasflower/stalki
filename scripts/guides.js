import { basename } from 'node:path'
import { parse } from 'yaml'

/*
 * The first parts of an address the app, the server or the host already use.
 * A guide sits at the root (stalki.app/its-file-name), so none can be called
 * one of these. A new page at the root of the router goes here too.
 */
const RESERVED = [
  // src/router/index.js
  'target', 'targets', 'bookmarks',
  // api/, and what Vercel serves
  'api', '_vercel',
  // folders and pages in the build
  'assets', 'guides', 'index', 'app',
]

const REQUIRED = ['order', 'label', 'title', 'description', 'h1', 'answer', 'faq', 'related']

/** What's wrong with a guide, or nothing. */
function problemWith(slug, guide) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return 'its file name has to be lowercase words joined by dashes'
  if (RESERVED.includes(slug)) return `/${slug} is already a page of the app`

  const missing = REQUIRED.filter(field => guide?.[field] == null)
  if (missing.length) return `it has no ${missing.join(', ')}`

  const { image } = guide
  if (image && !(image.src && image.alt && image.width && image.height)) {
    return 'its image needs src, alt, width and height'
  }
}

/**
 * Lets the app import the guides in content/guides as plain objects, each
 * with its file's name as its `slug`. One that can't work stops the build
 * and says why.
 */
export function guides() {
  return {
    name: 'stalki:guides',

    transform(code, id) {
      const file = id.split('?')[0]
      if (!/\/content\/guides\/[^/]+\.yml$/.test(file)) return

      const slug = basename(file, '.yml')
      const guide = parse(code)
      const problem = problemWith(slug, guide)
      if (problem) this.error(`content/guides/${slug}.yml: ${problem}`)

      return { code: `export default ${JSON.stringify({ slug, ...guide })}`, map: null }
    },
  }
}
