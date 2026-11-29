import { MessageCircle } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { Outlet, useLocation, useNavigationType } from 'react-router-dom'
import { useT } from '../../i18n'
import { hasWorkouts } from '../../utils/appMode'
import { useAppMode } from '../../utils/useAppMode'
import { usePageDirection, usePageNavigate } from '../../utils/usePageNavigate'
import GlassDock from './GlassDock'
import GlassRefraction from '../ui/GlassRefraction'
import WorkoutInProgressBar from './WorkoutInProgressBar'

function MainLayout() {
  const t = useT()
  const navigate = usePageNavigate()
  const { pathname } = useLocation()
  const navigationType = useNavigationType()
  const appMode = useAppMode()
  usePageDirection()
  const coachRef = useRef<HTMLButtonElement>(null)
  // A new page starts at its top; Back keeps wherever the browser puts it.
  useLayoutEffect(() => {
    if (navigationType !== 'POP') window.scrollTo(0, 0)
  }, [pathname, navigationType])
  const hideDock = pathname.startsWith('/workouts/active') || pathname === '/premium' || pathname.startsWith('/coach')
  return (
    <div className={`app-shell${hideDock ? ' session-shell' : ''}`}>
      <main className={`app-main${hideDock ? ' session-main' : ''}`}><Outlet /></main>
      {hideDock ? null : <>
        {hasWorkouts(appMode) && <WorkoutInProgressBar />}
        <GlassRefraction target={coachRef} borderWidth={0.12} />
        <button ref={coachRef} type="button" className="coach-fab" aria-label={t('coach.ask')} title={t('coach.ask')} onClick={() => navigate('/coach')}>
          <MessageCircle size={26} aria-hidden="true" />
        </button>
        <GlassDock />
      </>}
    </div>
  )
}

export default MainLayout
