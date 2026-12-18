import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'

/*
 * The second half of `yarn build`. `vite build` leaves one empty page that the
 * app fills in once it runs, which is all a profile needs. Search engines read
 * the homepage and the guides though, so this writes those out as whole pages,
 * each at its own address, along with the sitemap that lists them.
 *
 * The empty page stays, as app.html, for every other address (vercel.json).
 * It asks search engines not to list it: profiles are about people, and the
 * rest is the visitor's own lists and the 404 page.
 */
const dist = resolve(process.argv[2] ?? 'dist')
const server = resolve('node_modules/.stalki-server')

// Vue's parts, all from the copy `vue` itself uses. Yarn also installs an
// older one for a package that asks for it, and can give Vue's HTML writer yet
// another: it then can't see the components the app is drawing.
const fromVue = createRequire(createRequire(import.meta.url).resolve('vue/package.json'))
const alias = ['runtime-dom', 'runtime-core', 'reactivity', 'shared'].map(part => ({
  find: new RegExp(`^@vue/${part}$`),
  replacement: join(dirname(fromVue.resolve(`@vue/${part}/package.json`)), `dist/${part}.esm-bundler.js`),
}))

await build({
  logLevel: 'error',
  resolve: { alias },
  build: {
    ssr: 'src/entry-server.js',
    outDir: server,
    emptyOutDir: true,
    copyPublicDir: false,
  },
})

const { SITE_URL, guides, pages, render } = await import(pathToFileURL(join(server, 'entry-server.js')))

const template = await readFile(join(dist, 'index.html'), 'utf8')

for (const path of pages) {
  const file = join(dist, path, 'index.html')

  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, await render(path, template))
}

await writeFile(
  join(dist, 'app.html'),
  template.replace('</title>', '</title>\n    <meta name="robots" content="noindex" />')
)

await writeFile(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(path => `  <url><loc>${SITE_URL}${path}</loc></url>`).join('\n')}
</urlset>
`)

// For AI tools: what the site is and how its addresses work, in Markdown. A
// profile is drawn by the app's script, so an agent reading only the HTML
// would find nothing; this tells it where things are instead. The same text
// goes out twice: as llms.txt (llmstxt.org), and as skill.md, an agent skill
// (with the name and description an agent picks skills by), which
// public/.well-known/ard.json lists for agents that look for one.
const SUMMARY = 'Stalki shows a public Twitter account’s tweets, replies and media in one place, newest or oldest first, in a list or a grid. Type a handle, press Let’s Stalk. No Twitter account needed.'

const howTo = `Stalki only reads public accounts. It never follows, likes or replies, and protected accounts stay closed. A profile is drawn in the browser by the app’s script, so reading one takes a browser that runs JavaScript.

## Open a profile

A profile is at \`${SITE_URL}/target/{handle}\`, the handle without its @. A tweet and its replies are at \`${SITE_URL}/target/{handle}/tweet/{tweet id}\`.

How the feed is shown can go in the address too:

- \`tab\`: \`replies\` or \`media\` (tweets when left out)
- \`view\`: \`grid\` (a list when left out)
- \`sortBy\`: \`oldest\` or \`popular\` (newest first when left out)
- \`search\`: words the tweets must have in them
- \`from\`, \`to\`: the first and last day, as \`2026-11-20\`

For example, an account’s photos and videos from the very first, in a grid: \`${SITE_URL}/target/{handle}?tab=media&view=grid&sortBy=oldest\`

## Guides

${guides.map(guide => `- [${guide.label}](${SITE_URL}/${guide.slug}): ${guide.description}`).join('\n')}
`

await writeFile(join(dist, 'llms.txt'), `# Stalki

> ${SUMMARY}

${howTo}
## Optional

- [Sitemap](${SITE_URL}/sitemap.xml)
`)

await writeFile(join(dist, 'skill.md'), `---
name: stalki
description: Read a public Twitter account on stalki.app, its tweets, replies and media, newest or oldest first, without a Twitter account. Use it to look through a Twitter profile, find someone’s first tweet, or see every photo and video an account posted.
---

# Read a Twitter account on Stalki

${SUMMARY}

${howTo}`)

await rm(server, { recursive: true })

console.log(`✓ wrote out ${pages.length} pages, app.html, sitemap.xml, llms.txt and skill.md`)

// Something the pages loaded may keep a timer going. The work is done.
process.exit(0)
