import { createHead, transformHtmlTemplate } from '@unhead/vue/server'
import { renderToString } from 'vue/server-renderer'

import { createStalki } from './app'
import { guides } from './guides'
import router from './router'

export { SITE_URL } from './composables/usePageMeta'
export { guides }

// The pages search engines list, the homepage first.
export const pages = ['/', ...guides.map(guide => `/${guide.slug}`)]

/** The page at `path`, whole: `template` (the built index.html) with the
 *  page in it and its title and meta in place of the template's own. */
export async function render(path, template) {
  const head = createHead()
  const app = createStalki({ head })

  // Anything that goes wrong stops the build. Vue would only log it, and a
  // page with a hole in it would go out.
  app.config.throwUnhandledErrorInProduction = true

  await router.push(path)
  if (router.currentRoute.value.name === 'not-found') throw new Error(`${path} leads to the 404 page`)

  const html = await renderToString(app)

  return transformHtmlTemplate(head, template.replace('<div id="app"></div>', () => `<div id="app">${html}</div>`))
}
