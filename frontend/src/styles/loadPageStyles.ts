import { PAGE_STYLES, SCREEN_ORDER, type ScreenStyle } from './pageStyles'

export type PageName = keyof typeof PAGE_STYLES

const urls = import.meta.glob<string>('./screens/*.css', { query: '?url', import: 'default', eager: true })
const loading = new Map<ScreenStyle, Promise<void>>()

function loadScreen(name: ScreenStyle): Promise<void> {
  const started = loading.get(name)
  if (started) return started
  const request = new Promise<void>((resolve, reject) => {
    const order = SCREEN_ORDER.indexOf(name)
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = urls[`./screens/${name}.css`]
    link.dataset.screenOrder = String(order)
    link.onload = () => resolve()
    link.onerror = () => {
      loading.delete(name)
      link.remove()
      // Same recovery as a missing page file after a redeploy (main.tsx).
      window.dispatchEvent(new Event('vite:preloadError', { cancelable: true }))
      reject(new Error(`Could not load ${name}.css`))
    }
    // In the body because the main stylesheet is there too (vite.config.ts) and must come first.
    // Kept in the cascade's order, so a page looks the same whichever screens were opened before it.
    const next = [...document.body.querySelectorAll<HTMLLinkElement>('link[data-screen-order]')]
      .find((other) => Number(other.dataset.screenOrder) > order)
    document.body.insertBefore(link, next ?? null)
  })
  loading.set(name, request)
  return request
}

/** Loads the screen stylesheets a page needs; resolves when they apply. */
export async function loadPageStyles(page: PageName): Promise<void> {
  await Promise.all(PAGE_STYLES[page].map(loadScreen))
}
