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

const { SITE_URL, pages, render } = await import(pathToFileURL(join(server, 'entry-server.js')))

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

await rm(server, { recursive: true })

console.log(`✓ wrote out ${pages.length} pages, app.html and sitemap.xml`)

// Something the pages loaded may keep a timer going. The work is done.
process.exit(0)
