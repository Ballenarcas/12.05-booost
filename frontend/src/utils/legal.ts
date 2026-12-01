// Terms of Service and Privacy Policy pages, set at build time (VITE_TERMS_URL, VITE_PRIVACY_URL).
// Only https links are used.

function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

// Without an outside page, the app's own /terms and /privacy pages are used.
export const TERMS_URL = httpsUrl(import.meta.env.VITE_TERMS_URL) ?? '/terms'
export const PRIVACY_URL = httpsUrl(import.meta.env.VITE_PRIVACY_URL) ?? '/privacy'

// Where support requests go (VITE_SUPPORT_EMAIL). Unset, the FAQ hides its contact section.
const configuredEmail = typeof import.meta.env.VITE_SUPPORT_EMAIL === 'string' ? import.meta.env.VITE_SUPPORT_EMAIL.trim() : ''
export const SUPPORT_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(configuredEmail) ? configuredEmail : null
