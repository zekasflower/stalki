import { createApp, createSSRApp } from 'vue'
import { createPinia } from 'pinia'
import ui from '@nuxt/ui/vue-plugin'

import App from './App.vue'
import router from './router'

/**
 * The app, ready to mount, or to be written out as HTML with the `head` its
 * title and meta go to (src/entry-server.js). In the browser Nuxt UI brings
 * that head itself.
 */
export function createStalki(head) {
  const app = head ? createSSRApp(App) : createApp(App)

  if (head) app.use(head)

  app.use(ui)
  app.use(createPinia())
  app.use(router)

  return app
}
