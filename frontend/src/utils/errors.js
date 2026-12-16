import { t } from '../i18n'

const TIMEOUT = /timed out|timeout/i
const NETWORK_FAILURE = /failed to fetch|load failed|network ?error|networkrequestfailed|connection (refused|reset|aborted)/i
const TECHNICAL_DETAIL = /failed to|\b(database|sql|table|supabase|postgrest|http|json|exception|traceback|undefined|null)\b|server error|status \d{3}/i

/**
 * Turns any thrown value into a short message that is safe and useful for the user.
 * Technical details never reach the screen: they fall back to the provided sentence.
 * @param {unknown} error
 * @param {string} fallback
 * @returns {string}
 */
export function describeError(error, fallback) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return t('api.offline')
  }

  const message = error instanceof Error ? error.message.trim() : ''
  if (!message) return fallback
  // A slow answer is not the user's connection, so it does not say so.
  if (TIMEOUT.test(message)) return t('api.slow')
  if (NETWORK_FAILURE.test(message)) return t('api.unreachable')
  if (TECHNICAL_DETAIL.test(message)) return fallback
  return message
}
