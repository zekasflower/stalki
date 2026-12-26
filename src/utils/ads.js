/*
 * Adsterra's ads, in for the spike of visitors at the end of 2026 (AdSense
 * is out meanwhile). Each unit's code is Adsterra's own, as its dashboard
 * gives it: a page's template can't run a script, so its tags are made here.
 *
 *   the Social Bar   their floating ads, on every page (src/main.js)
 *   the banners      728x90, 320x50 and 300x250, where AdSlot.vue stands
 *   the native one   its tiles, once on a page. Not on any page for now: it
 *                    came as four ads one above the other (TargetPage.vue).
 *
 * Only on the live site. In development nothing of theirs is loaded, unless
 * it is asked for in the console: localStorage.setItem('stalki:ads', 'on').
 */
const HOST = 'https://bicea.org'

const SOCIAL_BAR = '09a47f2fa3ae52ce8435fd8a43aec65a'
const NATIVE = '333b74a90bd74b6dac55baa8ec2ced74'

/** The banners, by name, each with the room it takes. */
export const BANNERS = {
  wide: { key: 'e348cf852540f95ffa40d746785fd898', width: 728, height: 90 },
  small: { key: '4bc95a4c96aa49ec7da11dfb27c27d48', width: 320, height: 50 },
  box: { key: '0144137980a84e61c185f02114494825', width: 300, height: 250 },
}

/** Whether ads are shown here. For the browser: asked once a page is up. */
export function adsOn() {
  if (import.meta.env.PROD) return true

  try {
    return localStorage.getItem('stalki:ads') === 'on'
  } catch {
    return false
  }
}

/** A script tag of theirs, as their code writes it. */
function theirs(path) {
  const script = document.createElement('script')
  script.dataset.cfasync = 'false'
  script.src = `${HOST}/${path}`

  return script
}

/** The floating ads: one tag at the end of the page, as Adsterra asks. */
export function putSocialBar() {
  document.body.append(theirs(`14/${SOCIAL_BAR}`))
}

// A banner's script reads which banner it is from one name every banner
// shares, atOptions, as it runs. So they go in one at a time: the next waits
// until the one before it has run, or failed, or five seconds are up.
let line = Promise.resolve()

/**
 * Puts the banner called `name` (see BANNERS) in `holder`. `blocked` is
 * called if its script can't be fetched, as with an ad blocker: there is
 * nothing to keep room for then.
 */
export function putBanner(holder, name, blocked) {
  const { key, width, height } = BANNERS[name]

  line = line.then(() => new Promise((done) => {
    // The page moved on while this one waited its turn.
    if (!holder.isConnected) return done()

    const options = document.createElement('script')
    options.text = `atOptions = { 'key' : '${key}', 'format' : 'iframe', 'height' : ${height}, 'width' : ${width}, 'params' : {} };`

    const script = theirs(`22/${key}`)
    script.onload = done
    script.onerror = () => { blocked?.(); done() }
    setTimeout(done, 5000)

    holder.append(options, script)
  }))
}

/** Puts the native banner in `holder`. `blocked` as for a banner. */
export function putNative(holder, blocked) {
  const id = `container-${NATIVE}`

  // Its script finds its box by this id, so a page has one: a box left by a
  // view that is on its way out goes first.
  document.getElementById(id)?.remove()

  const script = theirs(`21/${NATIVE}`)
  script.async = true
  script.setAttribute('fetchpriority', 'high')
  script.onerror = () => blocked?.()

  const box = document.createElement('div')
  box.id = id
  // As wide as the column, whatever the row around it does with its parts.
  box.style.width = '100%'

  holder.append(script, box)
}
