import './css/style.css'

import { createStalki } from './app'
import router from './router'

const app = createStalki()
const root = document.querySelector('#app')

// The homepage and the guides arrive already written out
// (scripts/prerender.js). Mounting clears what's there, so the app waits until
// it can draw the same page in its place, and nothing blinks.
if (root.firstElementChild) await router.isReady()

app.mount(root)
