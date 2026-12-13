import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import ui from '@nuxt/ui/vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Loaded with an empty prefix so non-VITE_ variables come through too. These
  // stay in the Node process — nothing here is inlined into the client bundle.
  const env = loadEnv(mode, process.cwd(), '')

  // Without the key every lookup is rejected, so say it here at start-up,
  // where the cause is obvious.
  if (!env.TWITTERAPI_KEY) {
    console.warn('\n[stalki] TWITTERAPI_KEY is not set in .env, so lookups will fail.\n')
  }

  return {
    plugins: [
      vue(),
      ui({
        // The icons that aren't Lucide's are built into the bundle from
        // the installed @iconify-json/game-icons, rather than fetched from
        // Iconify's API when a page first shows them.
        icon: {
          clientBundle: {
            icons: [
              'game-icons:dagger-rose',
              'game-icons:cave-entrance',
              'game-icons:potion-of-madness',
              'game-icons:mona-lisa',
              'game-icons:stabbed-note'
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
    server: {
      proxy: {
        // twitterapi.io sends no CORS headers, so the browser cannot call it
        // directly. This proxy also keeps the API key out of the bundle.
        // In production api/twitter.js does this, and adds the lookup cap.
        '/api/twitter': {
          target: 'https://api.twitterapi.io',
          changeOrigin: true,
          rewrite: path => path.replace(/^\/api\/twitter/, '/twitter'),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => {
              proxyReq.setHeader('X-API-Key', env.TWITTERAPI_KEY ?? '')
            })
          },
        },
      },
    },
  }
})
