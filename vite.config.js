import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import ui from '@nuxt/ui/vite'

import { guides } from './scripts/guides.js'

/**
 * The font's Latin letters, asked for in the page's head (and so in every
 * page written out from it), rather than only once the stylesheet has been
 * read: the text is then drawn in it sooner. They are on every page.
 */
function preloadFont() {
  return {
    name: 'stalki:preload-font',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        const font = Object.keys(bundle ?? {}).find(name => /crimson-pro-latin-wght-normal-[^/]*\.woff2$/.test(name))
        if (!font) throw new Error('[stalki] the font to preload is not in the build')

        return [{
          tag: 'link',
          attrs: { rel: 'preload', href: `/${font}`, as: 'font', type: 'font/woff2', crossorigin: true },
          injectTo: 'head',
        }]
      },
    },
  }
}

// https://vite.dev/config/
// What the app says with a lookup for the stats (src/api/twitter.js). It is
// said to api/twitter.js, which this proxy stands in for: the services
// themselves are not told.
const forOurs = ['x-stalki-from', 'x-stalki-used']

export default defineConfig(({ mode }) => {
  // Loaded with an empty prefix so non-VITE_ variables come through too. These
  // stay in the Node process — nothing here is inlined into the client bundle.
  const env = loadEnv(mode, process.cwd(), '')

  // Without the key every lookup is rejected, so say it here at start-up,
  // where the cause is obvious.
  if (!env.GETXAPI_API_KEY) {
    console.warn('\n[stalki] GETXAPI_API_KEY is not set in .env.local, so lookups will fail.\n')
  }

  // The search has a key of its own (see the proxy below).
  if (!env.SOCIALDATA_API_KEY) {
    console.warn('\n[stalki] SOCIALDATA_API_KEY is not set in .env.local, so searches (words, dates, another order) will fail.\n')
  }

  return {
    plugins: [
      vue(),
      guides(),
      preloadFont(),
      ui({
        // Icons are built into the bundle rather than fetched from
        // Iconify's API when first shown. Nuxt UI's own (the color mode's
        // sun and moon, the arrows, the close button) come from the
        // installed @iconify-json/lucide by themselves; the others are
        // named here: the white page's cloud from the same set, the rest
        // from @iconify-json/game-icons.
        icon: {
          clientBundle: {
            icons: [
              'lucide:cloud',
              'game-icons:dagger-rose',
              'game-icons:cave-entrance',
              'game-icons:potion-of-madness',
              'game-icons:mona-lisa'
            ]
          }
        },
        ui: {
          button: {
            slots: {
              base: 'rounded-none'
            },
            compoundVariants: [
              {
                color: 'primary',
                variant: 'solid',
                class: 'text-secondary'
              },
            ]
          }
        }
      })
    ],
    resolve: { alias: { '@': '/src' } },
    // For the pages written out at build time (scripts/prerender.js): Nuxt
    // UI's components come as .vue files, which Node can't read by itself.
    ssr: { noExternal: true },
    server: {
      proxy: {
        // GetXAPI takes its key with every request, and a key the browser
        // holds is readable by every visitor, so the browser asks this proxy
        // and the proxy adds the key. In production api/twitter.js does
        // this, and adds the lookup cap.
        //
        // The search alone is SocialData's, with a key of its own. It comes
        // first: the first address that fits is the one used.
        '/api/twitter/search': {
          target: 'https://api.socialdata.tools',
          changeOrigin: true,
          rewrite: path => path.replace(/^\/api\/twitter/, '/twitter'),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              proxyReq.setHeader('Authorization', `Bearer ${env.SOCIALDATA_API_KEY ?? ''}`)
              proxyReq.setHeader('Accept', 'application/json')
              forOurs.forEach(name => proxyReq.removeHeader(name))
            })
          },
        },
        '/api/twitter': {
          target: 'https://api.getxapi.com',
          changeOrigin: true,
          rewrite: path => path.replace(/^\/api\/twitter/, '/twitter'),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              proxyReq.setHeader('Authorization', `Bearer ${env.GETXAPI_API_KEY ?? ''}`)
              forOurs.forEach(name => proxyReq.removeHeader(name))
            })
          },
        },
      },
    },
  }
})
