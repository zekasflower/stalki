// The font, served from here rather than Google's: Google's stylesheet held
// up the first paint while a second site was reached. Its letters come in
// the app's own stylesheet, a file per alphabet, each fetched only when a
// page shows one of its letters.
import '@fontsource-variable/crimson-pro/wght.css'
import '@fontsource-variable/crimson-pro/wght-italic.css'
import './css/style.css'

import { createStalki } from './app'
import router from './router'
import { adsOn, putSocialBar } from './utils/ads'

const root = document.querySelector('#app')

// The homepage and the guides arrive already written out
// (scripts/prerender.js). The app takes over that HTML as it is (hydration)
// rather than drawing the page again: nothing on screen is replaced, so
// nothing blinks, and the page's first paint stays its largest one, which is
// what PageSpeed times. It waits for the router so it's on the same page.
const writtenOut = Boolean(root.firstElementChild)
const app = createStalki({ hydrate: writtenOut })

if (writtenOut) await router.isReady()

app.mount(root)

// Adsterra's floating ads, on every page (src/utils/ads.js), once the page
// itself has loaded, so they hold up nothing of it.
if (adsOn()) {
  if (document.readyState === 'complete') putSocialBar()
  else window.addEventListener('load', putSocialBar, { once: true })
}
