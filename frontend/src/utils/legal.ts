// Terms of Service and Privacy Policy pages, set at build time (VITE_TERMS_URL, VITE_PRIVACY_URL).
// Only https links are used; without one, the screens hide that link instead of showing a dead one.

function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

export const TERMS_URL = httpsUrl(import.meta.env.VITE_TERMS_URL)
export const PRIVACY_URL = httpsUrl(import.meta.env.VITE_PRIVACY_URL)

// Where support requests go (VITE_SUPPORT_EMAIL). The fallback is the address the app showed before.
const configuredEmail = typeof import.meta.env.VITE_SUPPORT_EMAIL === 'string' ? import.meta.env.VITE_SUPPORT_EMAIL.trim() : ''
export const SUPPORT_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(configuredEmail) ? configuredEmail : 'support@setandplate.com'
