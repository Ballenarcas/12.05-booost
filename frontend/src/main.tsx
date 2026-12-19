import './styles/main.css'
import { loadLanguage } from './i18n'
import { loadFirstPage } from './pages'
import { applyLiteMode } from './utils/liteMode'
import { applyTheme, getTheme } from './utils/theme'

applyTheme(getTheme())
applyLiteMode()

// After a redeploy an open tab still asks for the old page files, which no longer exist. Reload once
// to pick up the new build; the 10 s guard stops a reload loop if the server itself is down.
window.addEventListener('vite:preloadError', (event) => {
  const last = Number(sessionStorage.getItem('booost-chunk-reload') || 0)
  if (Date.now() - last < 10_000) return
  event.preventDefault()
  sessionStorage.setItem('booost-chunk-reload', String(Date.now()))
  window.location.reload()
})

// This file stays tiny so it runs early: the app, its texts and the page being opened then download
// together instead of one after another. vite.config.ts preloads the app itself from index.html.
const language = loadLanguage().catch(() => {
  // Reloads once, as for any missing file. Otherwise the app still opens, showing text keys.
  window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }))
})
loadFirstPage()
void Promise.all([import('./render'), language]).then(([{ render }]) => render())
