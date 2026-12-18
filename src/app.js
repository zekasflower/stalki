import { createApp, createSSRApp } from 'vue'
import { createPinia } from 'pinia'
import ui from '@nuxt/ui/vue-plugin'

import App from './App.vue'
import router from './router'

/**
 * The app, ready to mount, or to be written out as HTML with the `head` its
 * title and meta go to (src/entry-server.js). In the browser Nuxt UI brings
 * that head itself. `hydrate` is for a page that arrived written out: the app
 * then takes over the HTML that's there rather than drawing it again.
 */
export function createStalki({ head, hydrate = false } = {}) {
  const app = head || hydrate ? createSSRApp(App) : createApp(App)

  if (head) app.use(head)

  app.use(ui)
  app.use(createPinia())
  app.use(router)

  return app
}
