import { useEffect, useState } from 'react'
import { usePageNavigate } from '../utils/usePageNavigate'
import AiTipCard from '../components/home/AiTipCard'
import HydrationSummary from '../components/home/HydrationSummary'
import IntakeCard from '../components/nutrition/IntakeCard'
import { percent } from '../utils/percent'
import PremiumUpsellButton from '../components/premium/PremiumUpsellButton'
import { fetchDashboardSummary, getActiveDeloadPct, getCachedDashboardSummary, getCurrentUser, planTodaysWorkout, type DashboardSummary } from '../services/api'
import { describeError } from '../utils/errors.js'
import { OvertrainingPopup } from '../components/workout/OvertrainingPopup'
import WorkoutPhoto from '../components/workout/WorkoutPhoto'
import { planWorkoutState } from '../utils/workoutPlan'
import { hasNutrition, hasWorkouts } from '../utils/appMode'
import { useAppMode } from '../utils/useAppMode'
import { locale, useT } from '../i18n'


function ProgressBar({ value }: { value: number }) {
  return (
    <span className="hifi-bar" aria-hidden="true">
      <span style={{ width: `${value * 100}%` }} />
    </span>
  )
}

/** Today against the 7-day average: Health Connect gives no daily goal to measure against. */
function ActivityStat({ value, average, unit }: { value: number; average: number; unit: string }) {
  const t = useT()
  return (
    <div className="home-activity-stat">
      <strong>{value.toLocaleString(locale())}</strong>
      <span>{t('home.average', { value: average.toLocaleString(locale()), unit })}</span>
      <ProgressBar value={percent(value, average)} />
    </div>
  )
}

// Nothing shows while loading; screen readers still hear it.
function Home() {
  const t = useT()
  const [summary, setSummary] = useState<DashboardSummary | null>(() => getCachedDashboardSummary())
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [planning, setPlanning] = useState(false)
  const user = getCurrentUser()
  const userId = user?.id
  const appMode = useAppMode()
  const workoutsEnabled = hasWorkouts(appMode)
  const nutritionEnabled = hasNutrition(appMode)
  const [activeDeloadPct, setActiveDeloadPct] = useState<number>(() => getActiveDeloadPct(userId))
  const navigate = usePageNavigate()

  useEffect(() => {
    let isMounted = true

    fetchDashboardSummary()
      .then(async (data) => {
        if (!isMounted) return
        setSummary(data)
        if (!workoutsEnabled || data.plan || data.completed_workout_today || !userId) return
        setPlanning(true)
        try {
          await planTodaysWorkout(userId)
          const refreshed = await fetchDashboardSummary({ forceRefresh: true })
          if (isMounted) setSummary(refreshed)
        } catch {
          // Keep the dashboard available when planning is temporarily unavailable.
        } finally {
          if (isMounted) setPlanning(false)
        }
      })
      .catch((requestError: Error) => {
        if (isMounted && !getCachedDashboardSummary()) {
          setError(describeError(requestError, t('home.errorLoad')))
        }
      })

    return () => {
      isMounted = false
    }
  }, [userId, workoutsEnabled, t, reloadKey])

  if (error) {
    return (
      <div className="screen hifi-screen home-screen">
        <div className="hifi-card" role="alert">
          <p className="hifi-muted">{error}</p>
          <button className="hifi-pill" type="button" onClick={() => { setError(null); setReloadKey((key) => key + 1) }}>
            {t('common.retry')}
          </button>
        </div>
      </div>
    )
  }

  // The page is drawn straight away; only the parts that need the dashboard wait for it, and the
  // tip and hydration load at the same time instead of after it.
  const nutrition = summary?.nutrition
  const plan = summary?.plan
  const completedWorkoutToday = summary?.completed_workout_today
  const activity = summary?.activity
  const consumed = nutrition ? nutrition.target_kcals - nutrition.remaining_kcals : 0
  const kcalGoal = nutrition?.target_kcals ?? 0
  const macros = [
    { label: t('macro.protein'), current: nutrition?.current_protein ?? 0, target: nutrition?.target_protein ?? 0 },
    { label: t('macro.carbs'), current: nutrition?.current_carbs ?? 0, target: nutrition?.target_carbs ?? 0 },
    { label: t('macro.fat'), current: nutrition?.current_fat ?? 0, target: nutrition?.target_fat ?? 0 },
  ]
  const firstName = (summary?.user_name || user?.name || '').split(' ')[0]
  // Formatted here, not taken from the server, so it follows the app language.
  const today = new Date().toLocaleDateString(locale(), { weekday: 'long', month: 'short', day: 'numeric' })
  const hour = new Date().getHours()
  const greeting = hour < 12 ? t('home.goodMorning') : hour < 19 ? t('home.goodAfternoon') : t('home.goodEvening')
  // The dashboard's routine estimate only describes the plan when both name the same workout.
  const duration = summary?.workout && summary.workout.title === plan?.title ? summary.workout.estimated_duration_minutes : null

  return (
    <div className="screen hifi-screen home-screen">
      <header className="home-header">
        <div>
          <p className="home-date">{today}</p>
          <h1 className="home-greeting">{greeting}{firstName ? `, ${firstName}` : ''}</h1>
        </div>
        <PremiumUpsellButton />
      </header>

      <h2 className="home-heading">{t('home.dailyOverview')}</h2>
      <div className="home-cards">
        {nutritionEnabled && (
          <IntakeCard
            label={t('welcome.nutrition')}
            consumed={consumed}
            goal={kcalGoal}
            macros={macros}
            pending={!nutrition}
            footer={<>
              <p className="hifi-caption">{nutrition ? t('welcome.ofGoal', { value: Math.round(percent(consumed, kcalGoal) * 100) }) : ' '}</p>
              <button className="hifi-pill" type="button" onClick={() => navigate('/log-meals')}>{t('home.logMeal')}</button>
            </>}
          />
        )}

        <AiTipCard key={appMode} onApplied={() => fetchDashboardSummary({ forceRefresh: true }).then(setSummary).catch(() => undefined)} />

        {workoutsEnabled && (
          <OvertrainingPopup
            onStatusChange={(next) => setActiveDeloadPct(next.deload_active ? next.volume_reduction_pct : 0)}
          />
        )}

        <section className="hifi-card" aria-labelledby="home-activity" aria-busy={!summary}>
          <h2 className="hifi-card-label" id="home-activity">{t('home.activity')}</h2>
          {activity?.connected ? (
            <>
              <div className="home-activity">
                <ActivityStat value={activity.steps_today} average={activity.steps_avg_7d} unit={t('home.steps')} />
                <ActivityStat value={activity.active_calories_today} average={activity.active_calories_avg_7d} unit="kcal" />
              </div>
              {activity.source === 'preview' && (
                <p className="hifi-caption">{t('home.previewActivity')}</p>
              )}
            </>
          ) : (
            <div className="hifi-card-footer">
              <p className="hifi-muted">{t('home.connectHealth')}</p>
              <button className="hifi-pill" type="button" onClick={() => navigate('/profile?settings=1')} disabled={!summary}>{t('home.connect')}</button>
            </div>
          )}
        </section>

        {workoutsEnabled && (
          <section className="hifi-card" aria-labelledby="home-workout">
            <h2 className="hifi-card-label" id="home-workout">{t('welcome.aiWorkout')}</h2>
            {!summary || (planning && !plan && !completedWorkoutToday) ? (
              // Same card shape straight away, so nothing jumps in later at the bottom of the page.
              <p className="hifi-muted" role="status" aria-busy="true">
                {summary ? t('home.planning') : t('home.loadingWorkout')}
              </p>
            ) : completedWorkoutToday ? (
              <p className="home-plan-intro">{t('home.completedToday')}<span>{completedWorkoutToday.name}</span></p>
            ) : plan?.is_rest_day ? (
              <>
                <p className="home-plan-intro">{t('home.restDay')}<span>{t('home.restDayReason')}</span></p>
                {plan.ai_reasoning && <p className="hifi-muted">{plan.ai_reasoning}</p>}
              </>
            ) : plan ? (
              <>
                <p className="home-plan-intro">{t('home.todaysPlan')}<span>{t('home.todaysPlanReason')}</span></p>
                <div className="home-workout">
                  <WorkoutPhoto name={plan.title} exercises={plan.exercises} size={88} />
                  <div className="home-workout-body">
                    <h3>{plan.title}</h3>
                    {plan.routine_id === null ? (
                      <span className="hifi-badge">{t('home.aiGenerated')}</span>
                    ) : plan.ai_adjusted && <span className="hifi-badge">{t('home.aiAdjusted')}</span>}
                    <div className="home-workout-meta">
                      <p className="hifi-caption">
                        {duration ? <span>{t('home.minutes', { value: duration })}</span> : null}
                        <span>{t(plan.exercises.length === 1 ? 'workouts.exerciseOne' : 'workouts.exerciseCount', { count: plan.exercises.length })}</span>
                      </p>
                      <button className="hifi-pill" type="button" onClick={() => navigate('/workouts/active', { state: planWorkoutState(plan, activeDeloadPct) })}>{t('home.start')}</button>
                    </div>
                  </div>
                </div>
                {plan.ai_adjusted && plan.ai_reasoning && <p className="hifi-muted">{plan.ai_reasoning}</p>}
              </>
            ) : (
              <div className="hifi-card-footer">
                <p className="hifi-muted">{t('home.noWorkout')}</p>
                <button className="hifi-pill" type="button" onClick={() => navigate('/workouts')}>{t('profile.workouts')}</button>
              </div>
            )}
          </section>
        )}

        {nutritionEnabled && <HydrationSummary />}
      </div>
    </div>
  )
}

export default Home
