import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/main.css'
import App from './App.tsx'
import { loadLanguage } from './i18n'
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

// The texts load first. If they cannot, reload once as for any missing file; otherwise start anyway.
void loadLanguage().catch(() => {
  window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }))
}).then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
