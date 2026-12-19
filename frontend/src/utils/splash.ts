import { pendingRequests } from '../services/api'

// The start screen lives in index.html, so it paints before any of the app has downloaded.
const CHECK_MS = 80
const FADE_MS = 260
/** Something slow, such as the trainer writing today's plan, must not keep the rest of the page hidden. */
const MAX_WAIT_MS = 4000

/** Takes the start screen away once the page is on screen and its data has arrived. */
export function hideSplashWhenReady(): void {
  const splash = document.getElementById('splash')
  if (!splash) return
  const start = performance.now()
  let quiet = 0
  const timer = window.setInterval(() => {
    const busy = pendingRequests() > 0 || document.querySelector('[data-page-loading]') !== null
    quiet = busy ? 0 : quiet + 1
    // Two quiet checks in a row: a page often asks for one thing with the answer to another.
    if (quiet < 2 && performance.now() - start < MAX_WAIT_MS) return
    window.clearInterval(timer)
    splash.classList.add('is-leaving')
    window.setTimeout(() => splash.remove(), FADE_MS)
  }, CHECK_MS)
}
