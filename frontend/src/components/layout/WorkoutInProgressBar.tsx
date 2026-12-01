import { ArrowUp, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { activeWorkoutStorageKey } from '../../services/api'
import { usePageNavigate } from '../../utils/usePageNavigate'
import { useT } from '../../i18n'
import { useDialogBehavior } from '../../utils/useDialogBehavior'

type ActiveWorkoutSummary = { name: string; startedAt: string }

function readActiveWorkout(): ActiveWorkoutSummary | null {
  try {
    const key = activeWorkoutStorageKey()
    if (!key) return null
    const stored = localStorage.getItem(key)
    if (!stored) return null
    const session = JSON.parse(stored) as Partial<ActiveWorkoutSummary>
    if (typeof session.startedAt !== 'string') return null
    return { name: session.name || '', startedAt: session.startedAt }
  } catch {
    return null
  }
}

function formatElapsed(startedAt: string, now: number): string {
  const elapsedSeconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000))
  const hours = Math.floor(elapsedSeconds / 3600)
  const minutes = Math.floor((elapsedSeconds % 3600) / 60)
  const seconds = elapsedSeconds % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`
}

export default function WorkoutInProgressBar() {
  const t = useT()
  const navigate = usePageNavigate()
  const { pathname } = useLocation()
  const [workout, setWorkout] = useState(readActiveWorkout)
  const [now, setNow] = useState(Date.now)
  const [isDiscardOpen, setIsDiscardOpen] = useState(false)

  useEffect(() => {
    const refresh = () => {
      const next = readActiveWorkout()
      setWorkout((current) => current?.startedAt === next?.startedAt && current?.name === next?.name ? current : next)
      setNow(Date.now())
    }
    refresh()
    const timer = window.setInterval(refresh, 1000)
    return () => window.clearInterval(timer)
  }, [])

  // The exercise guide is read mid-workout; the bar would cover its instructions.
  const discardDialogRef = useDialogBehavior(isDiscardOpen, () => setIsDiscardOpen(false))
  if (!workout || pathname.startsWith('/workouts/active') || pathname.endsWith('/guide')) return null
  const workoutName = workout.name || t('progressBar.inProgress')

  function discardWorkout() {
    const key = activeWorkoutStorageKey()
    if (key) localStorage.removeItem(key)
    sessionStorage.removeItem('booost_pending_exercise')
    sessionStorage.removeItem('booost_reopen_exercise_modal')
    setWorkout(null)
    setIsDiscardOpen(false)
  }

  return (
    <>
      <section className="workout-progress-bar" aria-label={t('progressBar.inProgress')}>
        <button className="workout-progress-resume" type="button" onClick={() => navigate('/workouts/active')} aria-label={t('progressBar.resume', { name: workoutName })}>
          <ArrowUp size={25} strokeWidth={2.5} aria-hidden="true" />
        </button>
        <div className="workout-progress-copy">
          <div className="workout-progress-heading">
            <span className="workout-progress-indicator" aria-hidden="true" />
            <strong>{workoutName}</strong>
          </div>
          <small>{t('progressBar.inProgress')}</small>
        </div>
        <time className="workout-progress-time" aria-label={t('progressBar.duration')}>{formatElapsed(workout.startedAt, now)}</time>
        <button className="workout-progress-discard" type="button" onClick={() => setIsDiscardOpen(true)} aria-label={t('progressBar.discard')}>
          <Trash2 size={18} aria-hidden="true" />
        </button>
      </section>

      {isDiscardOpen && (
        <div className="modal-backdrop">
          <div className="confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="discard-workout-title" ref={discardDialogRef} tabIndex={-1}>
            <p className="eyebrow">{t('progressBar.inProgress')}</p>
            <h2 id="discard-workout-title">{t('progressBar.discardQuestion')}</h2>
            <p>{t('progressBar.discardBody', { name: workoutName })}</p>
            <div className="modal-actions">
              <button className="secondary-action" type="button" onClick={() => setIsDiscardOpen(false)}>
                {t('progressBar.keep')}
              </button>
              <button className="danger-action" type="button" onClick={discardWorkout}>
                {t('progressBar.discard')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
