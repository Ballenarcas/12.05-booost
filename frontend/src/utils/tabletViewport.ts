// The app is a 28rem phone column. On a tablet, lay it out on a narrower page and let the browser enlarge it
// to fill the screen. Computers ignore the viewport tag, and phones keep the one in index.html.
const TABLET_MIN_SIDE = 600
const PAGE_WIDTH = 420 // the app column: 28rem at its 15px root size
const MIN_PAGE_HEIGHT = 560

export const tabletPageWidth = (width: number, height: number): number | null => {
  if (Math.min(width, height) < TABLET_MIN_SIDE) return null
  // Held sideways, the height limits the enlargement so the dock and dialogs still fit.
  const scale = Math.max(1, Math.min(width / PAGE_WIDTH, height / MIN_PAGE_HEIGHT))
  return Math.round(width / scale)
}

const apply = () => {
  // From the screen, not the window: the on-screen keyboard shrinks the window.
  const short = Math.min(screen.width, screen.height)
  const long = Math.max(screen.width, screen.height)
  const landscape = screen.orientation?.type.startsWith('landscape') ?? screen.width > screen.height
  const screenWidth = landscape ? long : short
  const width = tabletPageWidth(screenWidth, landscape ? short : long)
  if (!width) return
  // The minimum stops the browser from zooming out while a page slides in from the side. Zooming in still works.
  const scale = (screenWidth / width).toFixed(4)
  document.querySelector('meta[name="viewport"]')
    ?.setAttribute('content', `width=${width}, initial-scale=${scale}, minimum-scale=${scale}`)
}

export const fitTabletViewport = () => {
  apply()
  screen.orientation?.addEventListener('change', apply)
}
