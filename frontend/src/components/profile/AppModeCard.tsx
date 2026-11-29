import { useEffect, useState } from 'react'
import { fetchAppMode, saveAppMode } from '../../services/api'
import { useT } from '../../i18n'
import type { AppMode } from '../../types'
import { describeError } from '../../utils/errors'
import { useAppMode } from '../../utils/useAppMode'
import AppModePicker from '../common/AppModePicker'

/** Lets the user switch between Workouts, Nutrition, or Full BOOOST in Settings. */
export default function AppModeCard() {
  const t = useT()
  const storedMode = useAppMode()
  const [pendingMode, setPendingMode] = useState<AppMode | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mode = pendingMode ?? storedMode
  const busy = pendingMode !== null

  useEffect(() => {
    void fetchAppMode().catch(() => undefined)
  }, [])

  async function choose(nextMode: AppMode) {
    if (nextMode === mode || busy) return
    setPendingMode(nextMode)
    setStatus(null)
    setError(null)
    try {
      await saveAppMode(nextMode)
      setStatus(t('appMode.saved'))
    } catch (failure) {
      setError(describeError(failure, t('api.saveSettings')))
    } finally {
      setPendingMode(null)
    }
  }

  return (
    <section className="section" aria-labelledby="profile-app-mode">
      <h3 className="section-title" id="profile-app-mode">{t('appMode.section')}</h3>
      <div className="settings-card">
        <AppModePicker
          name="settings-app-mode"
          legend={t('appMode.title')}
          hint={t('appMode.settingsHint')}
          value={mode}
          disabled={busy}
          onChange={(nextMode) => void choose(nextMode)}
        />
      </div>
      {status && <p className="app-mode-status" role="status">{status}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  )
}
