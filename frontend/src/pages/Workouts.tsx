import { CalendarRange, ChevronDown, Crown } from 'lucide-react'
import Collapse from '../components/ui/Collapse'
import { useEffect, useMemo, useState } from 'react'
import { usePageNavigate } from '../utils/usePageNavigate'
import PremiumUpsellButton from '../components/premium/PremiumUpsellButton'
import { activeWorkoutStorageKey, deleteRoutine, deleteWorkoutHistoryEntry, fetchDashboardSummary, fetchRoutines, fetchWorkoutHistory, getActiveDeloadPct, getCachedDashboardSummary, getCurrentUser, planTodaysWorkout, readSavedCopy, type DashboardSummary } from '../services/api'
import { describeError } from '../utils/errors.js'
import { lastLifts, type LastLift } from '../utils/lastLifts'
import { OvertrainingBanner } from '../components/workout/OvertrainingBanner'
import WorkoutPhoto from '../components/workout/WorkoutPhoto'
import { planWorkoutState } from '../utils/workoutPlan'
import { locale, t as tr, useT } from '../i18n'
import type { ActiveExercise, JointLocation, Routine, WorkoutHistoryEntry } from '../types/workout'
import { useDialogBehavior } from '../utils/useDialogBehavior'

function formatWorkoutDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return tr('workouts.unavailable')
  return formatMinutes(Math.round(seconds / 60))
}

function formatWorkoutDate(value: string): string {
  return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return tr('time.minutes', { m: minutes })
  return rest === 0 ? tr('time.hours', { h: hours }) : tr('time.hoursMinutes', { h: hours, m: rest })
}

/** "Today", "Yesterday" or a short date such as "Nov 16", as in the mockup's recent workouts. */
function formatRelativeDay(value: string): string {
  const day = new Date(value)
  const startOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const daysAgo = Math.round((startOf(new Date()) - startOf(day)) / 86_400_000)
  if (daysAgo === 0) return tr('common.today')
  if (daysAgo === 1) return tr('common.yesterday')
  return new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric' }).format(day)
}

function isCardioExercise(exercise: WorkoutHistoryEntry['exercises'][number]): boolean {
  return Boolean(
    exercise.is_cardio ||
    exercise.sets.some((set) => (set.duration_seconds ?? 0) > 0 || (set.distance_km ?? 0) > 0),
  )
}

function formatCardioDuration(seconds: number | null | undefined): string | null {
  if (!seconds || seconds <= 0) return null
  if (seconds < 60) return `${Math.round(seconds)}s`
  const mins = Math.floor(seconds / 60)
  const rem = Math.round(seconds % 60)
  return rem > 0 ? `${mins}m ${rem}s` : `${mins} min`
}

function formatCardioSummary(sets: WorkoutHistoryEntry['exercises'][number]['sets']): string {
  const set = sets.find((item) => item.is_completed)
  if (!set) return tr('workouts.cardio')
  const parts: string[] = []
  const duration = formatCardioDuration(set.duration_seconds)
  if (duration) parts.push(duration)
  if (set.distance_km != null && set.distance_km > 0) {
    const km = Number.isInteger(set.distance_km) ? String(set.distance_km) : String(Number(set.distance_km.toFixed(2)))
    parts.push(`${km} km`)
  }
  return parts.length > 0 ? parts.join(' · ') : tr('workouts.cardio')
}

function applyOvertrainingVolumeReduction(targetSets: number, userId?: string): number {
  const modPct = getActiveDeloadPct(userId)
  if (modPct > 0 && targetSets >= 2) {
    // At least one set fewer (or -15%) once there are 2 sets or more.
    return Math.max(1, Math.min(targetSets - 1, Math.round(targetSets * (1 - modPct / 100))))
  }
  return targetSets
}

function applyOvertrainingWeightReduction(weightKg: number, userId?: string): number {
  const modPct = getActiveDeloadPct(userId)
  if (modPct > 0 && weightKg > 0) {
    // Lower the load by the deload percentage, rounded to 0.5 kg.
    const reduced = weightKg * (1 - modPct / 100)
    return Math.max(0, Math.round(reduced * 2) / 2)
  }
  return weightKg
}

// Routines store no weight, so each exercise starts from the last weight the user lifted for it,
// lowered while an overtraining deload is active.
function createActiveExercises(routine: Routine, lifts: Map<string, LastLift>, userId?: string): ActiveExercise[] {
  const modActive = getActiveDeloadPct(userId) > 0
  return routine.exercises.map((exercise) => {
    const adjustedSets = applyOvertrainingVolumeReduction(exercise.target_sets ?? 1, userId)
    const lastWeight = lifts.get(exercise.exercise_id)?.weight_kg ?? null
    return {
      exercise_id: exercise.exercise_id,
      name: exercise.name,
      previous_weight_kg: lastWeight,
      previous_reps: lifts.get(exercise.exercise_id)?.reps ?? null,
      target_sets: adjustedSets,
      target_reps: exercise.target_reps,
      sets: Array.from({ length: adjustedSets }, (_, index) => ({
        set_number: index + 1,
        weight_kg: applyOvertrainingWeightReduction(lastWeight ?? 0, userId),
        reps: exercise.reps_by_set?.[index] ?? exercise.target_reps ?? 0,
        rpe: modActive ? 6 : undefined,
        is_completed: false,
      })),
    }
  })
}

type SetSummary = { text: string; label: string }

/** "3 × 8–10 · 40 kg"; the label spells it out for screen readers. */
function describeSets(sets: number, reps: number[], weightKg: number | null): SetSummary {
  const counted = reps.filter((rep) => rep > 0)
  const low = Math.min(...counted)
  const high = Math.max(...counted)
  const repText = counted.length === 0 ? null : low === high ? `${low}` : `${low}–${high}`
  const weight = weightKg && weightKg > 0 ? `${weightKg.toLocaleString(locale())} kg` : null
  const setText = tr(sets === 1 ? 'workouts.setOne' : 'workouts.setMany', { count: sets })
  return {
    text: [repText ? `${sets} × ${repText}` : setText, weight].filter(Boolean).join(' · '),
    label: [setText, repText && tr('workouts.reps', { reps: repText }), weight].filter(Boolean).join(', '),
  }
}

function summarizeSets(sets: WorkoutHistoryEntry['exercises'][number]['sets']): SetSummary {
  const completed = sets.filter((set) => set.is_completed)
  if (completed.length === 0) {
    const none = tr('workouts.setMany', { count: 0 })
    return { text: none, label: none }
  }
  return describeSets(completed.length, completed.map((set) => set.reps), Math.max(0, ...completed.map((set) => set.weight_kg)))
}

const LIST_PREVIEW_SIZE = 3

function Workouts() {
  const t = useT()
  const navigate = usePageNavigate()
  const currentUserId = getCurrentUser()?.id
  // Last copies saved on this device show at once; the requests below refresh them.
  const [savedRoutines] = useState(() => (currentUserId ? readSavedCopy<Routine[]>(`routines:${currentUserId}`) : null))
  const [savedHistory] = useState(() => (currentUserId ? readSavedCopy<WorkoutHistoryEntry[]>(`history:${currentUserId}`) : null))
  const [routines, setRoutines] = useState<Routine[]>(savedRoutines ?? [])
  const [workoutHistory, setWorkoutHistory] = useState<WorkoutHistoryEntry[]>(savedHistory ?? [])
  const [showAllHistory, setShowAllHistory] = useState(false)
  const [showAllRoutines, setShowAllRoutines] = useState(false)
  const lifts = useMemo(() => lastLifts(workoutHistory), [workoutHistory])
  const [isLoading, setIsLoading] = useState(!savedRoutines)
  const [error, setError] = useState<string | null>(null)
  const [isHistoryLoading, setIsHistoryLoading] = useState(() => Boolean(currentUserId) && !savedHistory)
  const [historyError, setHistoryError] = useState<string | null>(() => (
    getCurrentUser()?.id ? null : tr('workouts.signInHistory')
  ))
  const [showDiscardActiveWorkout, setShowDiscardActiveWorkout] = useState(false)
  const [ongoingWorkoutName, setOngoingWorkoutName] = useState(() => tr('workouts.yourWorkout'))
  const [routineToDelete, setRoutineToDelete] = useState<Routine | null>(null)
  const [isDeletingRoutine, setIsDeletingRoutine] = useState(false)
  const [routineDeleteError, setRoutineDeleteError] = useState<string | null>(null)
  const [workoutToDelete, setWorkoutToDelete] = useState<WorkoutHistoryEntry | null>(null)
  const [isDeletingWorkout, setIsDeletingWorkout] = useState(false)
  const [workoutDeleteError, setWorkoutDeleteError] = useState<string | null>(null)
  const [openRoutineId, setOpenRoutineId] = useState<string | null>(null)
  const [openWorkoutId, setOpenWorkoutId] = useState<string | null>(null)
  const [summary, setSummary] = useState<DashboardSummary | null>(() => getCachedDashboardSummary())
  const [activeDeloadPct, setActiveDeloadPct] = useState<number>(() => getActiveDeloadPct(currentUserId))

  const [planning, setPlanning] = useState(false)

  useEffect(() => {
    let isMounted = true
    fetchDashboardSummary()
      .then(async (data) => {
        if (!isMounted) return
        setSummary(data)
        // Same as Home: without a plan for today, the trainer makes one, so this tab never waits on Home.
        if (data.plan || data.completed_workout_today || !currentUserId) return
        setPlanning(true)
        try {
          await planTodaysWorkout(currentUserId)
          const refreshed = await fetchDashboardSummary({ forceRefresh: true })
          if (isMounted) setSummary(refreshed)
        } catch {
          // Routines and history still work when planning is unavailable.
        } finally {
          if (isMounted) setPlanning(false)
        }
      })
      .catch(() => undefined) // The AI card keeps its loading text; routines and history still work.
    return () => {
      isMounted = false
    }
  }, [currentUserId])

  useEffect(() => {
    fetchRoutines()
      .then(setRoutines)
      .catch((requestError: Error) => setError(describeError(requestError, t('workouts.errorRoutines'))))
      .finally(() => setIsLoading(false))
  }, [currentUserId, t])

  useEffect(() => {
    // Signed out: the initial state already shows the sign-in message.
    if (!currentUserId) return

    let isMounted = true
    fetchWorkoutHistory(currentUserId)
      .then((items) => { if (isMounted) setWorkoutHistory(items) })
      .catch((requestError: Error) => {
        if (isMounted) setHistoryError(describeError(requestError, t('workouts.errorHistory')))
      })
      .finally(() => {
        if (isMounted) setIsHistoryLoading(false)
      })

    return () => {
      isMounted = false
    }
  }, [currentUserId, t])

  function startWorkout(routine?: Routine) {
    const deloadPct = getActiveDeloadPct(currentUserId)
    const modActive = deloadPct > 0
    const baseName = routine?.name ?? t('workouts.emptyWorkout')
    navigate('/workouts/active', {
      state: {
        routineId: routine?.id,
        name: modActive && routine ? t('workouts.deloadName', { name: baseName, pct: deloadPct }) : baseName,
        startedAt: new Date().toISOString(),
        exercises: routine ? createActiveExercises(routine, lifts, currentUserId) : [],
      },
    })
  }

  function repeatWorkout(workout: WorkoutHistoryEntry) {
    const deloadPct = getActiveDeloadPct(currentUserId)
    const modActive = deloadPct > 0
    const completedOnly = workout.exercises
      .map((exercise) => ({ ...exercise, sets: exercise.sets.filter((set) => set.is_completed) }))
      .filter((exercise) => exercise.sets.length > 0)
    const sourceExercises = completedOnly.length > 0 ? completedOnly : workout.exercises
    const exercises: ActiveExercise[] = sourceExercises.map((exercise) => {
      const isCardio = isCardioExercise(exercise)
      const previousSets = [...exercise.sets].sort((first, second) => first.set_number - second.set_number)
      const lastSet = previousSets[previousSets.length - 1]
      if (isCardio) {
        return {
          exercise_id: exercise.exercise_id,
          name: exercise.name,
          is_cardio: true,
          previous_weight_kg: null,
          previous_reps: null,
          target_sets: 1,
          target_reps: null,
          sets: [{
            set_number: 1,
            weight_kg: 0,
            reps: 0,
            // Start empty: a copied time would be saved as if this block was done again.
            duration_seconds: null,
            distance_km: null,
            cardio_status: 'idle',
            cardio_accumulated: 0,
            is_completed: false,
          }],
        }
      }
      const targetCount = applyOvertrainingVolumeReduction(previousSets.length || 1, currentUserId)
      const slicedSets = previousSets.slice(0, targetCount)

      return {
        exercise_id: exercise.exercise_id,
        name: exercise.name,
        is_cardio: false,
        previous_weight_kg: lastSet?.weight_kg ?? null,
        previous_reps: lastSet?.reps ?? null,
        target_sets: targetCount,
        target_reps: lastSet?.reps ?? null,
        sets: slicedSets.length > 0
          ? slicedSets.map((set, index) => ({
            set_number: index + 1,
            weight_kg: applyOvertrainingWeightReduction(set.weight_kg, currentUserId),
            reps: set.reps,
            rpe: modActive ? 6 : undefined,
            is_completed: false,
          }))
          : [{ set_number: 1, weight_kg: 0, reps: 0, is_completed: false }],
      }
    })

    navigate('/workouts/active', {
      state: {
        name: modActive ? t('workouts.deloadName', { name: workout.name, pct: deloadPct }) : workout.name,
        startedAt: new Date().toISOString(),
        exercises,
      },
    })
  }

  function editWorkout(workout: WorkoutHistoryEntry) {
    const exercises: ActiveExercise[] = workout.exercises.map((exercise) => {
      const isCardio = isCardioExercise(exercise)
      const sets = [...exercise.sets]
        .sort((first, second) => first.set_number - second.set_number)
        .map((set, index) => ({
          set_number: index + 1,
          weight_kg: set.weight_kg,
          reps: set.reps,
          rpe: set.rpe,
          duration_seconds: set.duration_seconds ?? null,
          distance_km: set.distance_km ?? null,
          cardio_status: isCardio ? ((set.duration_seconds ?? 0) > 0 || set.is_completed ? 'finished' as const : 'manual' as const) : undefined,
          cardio_accumulated: isCardio ? (set.duration_seconds ?? 0) : undefined,
          is_completed: set.is_completed,
        }))

      return {
        exercise_id: exercise.exercise_id,
        name: exercise.name,
        is_cardio: isCardio,
        previous_weight_kg: isCardio ? null : (sets[sets.length - 1]?.weight_kg ?? null),
        previous_reps: isCardio ? null : (sets[sets.length - 1]?.reps ?? null),
        target_sets: sets.length || 1,
        target_reps: isCardio ? null : (sets[sets.length - 1]?.reps ?? null),
        sets: sets.length > 0
          ? sets
          : [{ set_number: 1, weight_kg: 0, reps: 0, ...(isCardio ? { cardio_status: 'manual' as const } : {}), is_completed: false }],
      }
    })

    navigate('/workouts/active', {
      state: {
        editWorkoutId: workout.id,
        name: workout.name,
        startedAt: new Date().toISOString(),
        fatigueLevel: workout.fatigue_level,
        jointPain: (workout.joint_pain ?? []) as JointLocation[],
        exercises,
      },
    })
  }

  function requestEmptyWorkout() {
    const workoutKey = activeWorkoutStorageKey(currentUserId)
    const saved = workoutKey ? localStorage.getItem(workoutKey) : null
    if (saved) {
      try {
        const activeWorkout = JSON.parse(saved) as { name?: string; exercises?: unknown[]; startedAt?: string }
        if (activeWorkout.startedAt && Array.isArray(activeWorkout.exercises)) {
          setOngoingWorkoutName(activeWorkout.name || t('workouts.yourWorkout'))
          setShowDiscardActiveWorkout(true)
          return
        }
      } catch {
        if (workoutKey) localStorage.removeItem(workoutKey)
      }
    }
    startWorkout()
  }

  function discardAndStartEmptyWorkout() {
    const workoutKey = activeWorkoutStorageKey(currentUserId)
    if (workoutKey) localStorage.removeItem(workoutKey)
    sessionStorage.removeItem('booost_pending_exercise')
    sessionStorage.removeItem('booost_reopen_exercise_modal')
    setShowDiscardActiveWorkout(false)
    startWorkout()
  }

  async function confirmDeleteRoutine() {
    if (!routineToDelete) return
    setIsDeletingRoutine(true)
    setRoutineDeleteError(null)
    try {
      await deleteRoutine(routineToDelete.id)
      setRoutines((current) => current.filter((routine) => routine.id !== routineToDelete.id))
      setRoutineToDelete(null)
    } catch (requestError) {
      setRoutineDeleteError(requestError instanceof Error ? requestError.message : t('workouts.errorDeleteRoutine'))
    } finally {
      setIsDeletingRoutine(false)
    }
  }

  async function confirmDeleteWorkout() {
    if (!workoutToDelete || !currentUserId) return
    setIsDeletingWorkout(true)
    setWorkoutDeleteError(null)
    try {
      await deleteWorkoutHistoryEntry(currentUserId, workoutToDelete.id)
      setWorkoutHistory((current) => current.filter((workout) => workout.id !== workoutToDelete.id))
      setWorkoutToDelete(null)
    } catch (requestError) {
      setWorkoutDeleteError(requestError instanceof Error ? requestError.message : t('workouts.errorDeleteWorkout'))
    } finally {
      setIsDeletingWorkout(false)
    }
  }

  const visibleRoutines = showAllRoutines ? routines : routines.slice(0, LIST_PREVIEW_SIZE)
  const visibleHistory = showAllHistory ? workoutHistory : workoutHistory.slice(0, LIST_PREVIEW_SIZE)
  const plan = summary?.plan
  const completedToday = summary?.completed_workout_today
  const planDuration = summary?.workout && summary.workout.title === plan?.title ? summary.workout.estimated_duration_minutes : null

  const deleteWorkoutDialogRef = useDialogBehavior(Boolean(workoutToDelete), () => { if (!isDeletingWorkout) setWorkoutToDelete(null) })
  const deleteRoutineDialogRef = useDialogBehavior(Boolean(routineToDelete), () => { if (!isDeletingRoutine) setRoutineToDelete(null) })
  const discardDialogRef = useDialogBehavior(showDiscardActiveWorkout, () => setShowDiscardActiveWorkout(false))

  return (
    <div className="screen hifi-screen workouts-screen">
      <header className="hifi-page-header">
        <h1 className="hifi-page-title">{t('nav.workouts')}</h1>
        <span className="hifi-card-actions">
          <PremiumUpsellButton compact />
          <button className="hifi-pill" type="button" onClick={requestEmptyWorkout}>{t('workouts.create')}</button>
        </span>
      </header>

      <OvertrainingBanner
        workouts={workoutHistory}
        onStatusChange={(next) => setActiveDeloadPct(next.deload_active ? next.volume_reduction_pct : 0)}
      />

      <section className="hifi-section" aria-labelledby="ai-workout-title">
        <div className="hifi-section-heading">
          <h2 className="hifi-section-title" id="ai-workout-title">{t('welcome.aiWorkout')}</h2>
        </div>
        <div className="hifi-card workouts-ai-card">
          {!summary || (planning && !plan && !completedToday) ? (
            <p className="hifi-muted" role="status" aria-busy="true">{summary ? t('home.planning') : t('home.loadingWorkout')}</p>
          ) : completedToday ? (
            <p className="workouts-plan-intro">{t('home.completedToday')}<span>{completedToday.name}</span></p>
          ) : plan?.is_rest_day ? (
            <>
              <p className="workouts-plan-intro">{t('home.restDay')}<span>{t('home.restDayReason')}</span></p>
              {plan.ai_reasoning && <p className="hifi-muted">{plan.ai_reasoning}</p>}
            </>
          ) : plan ? (
            <>
              <p className="workouts-plan-intro">{t('workouts.nextSession')}<span>{t('home.todaysPlanReason')}</span></p>
              <div className="workouts-plan">
                <WorkoutPhoto name={plan.title} exercises={plan.exercises} size={88} />
                <div className="workouts-plan-body">
                  <h3>{plan.title}</h3>
                  {plan.routine_id === null ? (
                    <span className="hifi-badge">{t('home.aiGenerated')}</span>
                  ) : plan.ai_adjusted && <span className="hifi-badge">{t('home.aiAdjusted')}</span>}
                  <div className="hifi-card-footer is-wrapping">
                    <p className="hifi-caption">
                      {planDuration ? <span>{t('home.minutes', { value: planDuration })}</span> : null}
                      <span>{t(plan.exercises.length === 1 ? 'workouts.exerciseOne' : 'workouts.exerciseCount', { count: plan.exercises.length })}</span>
                    </p>
                    <button className="hifi-pill" type="button" onClick={() => navigate('/workouts/active', { state: planWorkoutState(plan, activeDeloadPct) })}>{t('home.start')}</button>
                  </div>
                </div>
              </div>
              {plan.ai_adjusted && plan.ai_reasoning && <p className="hifi-muted">{plan.ai_reasoning}</p>}
            </>
          ) : (
            <p className="hifi-muted">{t('home.noWorkout')}</p>
          )}
        </div>
      </section>

      {isLoading && <p className="visually-hidden" role="status">{t('workouts.loadingRoutines')}</p>}
      {error && <div className="card state-card" role="alert">{error}</div>}
      {routineDeleteError && <div className="card routine-delete-error" role="alert">{routineDeleteError}</div>}

      <section className="hifi-section" aria-labelledby="saved-routines-title">
        <div className="hifi-section-heading">
          <h2 className="hifi-section-title" id="saved-routines-title">{t('workouts.myRoutines')}</h2>
          {routines.length > LIST_PREVIEW_SIZE && (
            <button className="hifi-link-button" type="button" aria-expanded={showAllRoutines} onClick={() => setShowAllRoutines((current) => !current)}>
              {showAllRoutines ? t('workouts.showLess') : t('workouts.seeAll')}
            </button>
          )}
        </div>
        <div className="workouts-ai-weekly-banner">
          <div className="workouts-ai-weekly-copy">
            <p className="workouts-ai-weekly-title">
              <CalendarRange size={16} aria-hidden="true" />
              <span>{t('workouts.aiWeeklyTitle')}</span>
              <span className="workouts-ai-weekly-badge">
                <Crown size={11} aria-hidden="true" />
                {t('workouts.aiWeeklyPremiumTag')}
              </span>
            </p>
            <p className="hifi-muted">{t('workouts.aiWeeklyBody')}</p>
          </div>
          <button className="hifi-pill" type="button" onClick={() => navigate('/workouts/ai-weekly')}>
            {t('workouts.aiWeeklyCta')}
          </button>
        </div>
        {!isLoading && !error && routines.length === 0 && <p className="hifi-card hifi-muted">{t('workouts.noRoutines')}</p>}
        <div className="workouts-list">
          {visibleRoutines.map((routine) => {
            const isOpen = openRoutineId === routine.id
            return (
              <article className="hifi-card workouts-item" key={routine.id}>
                <button className="workouts-item-toggle" type="button" aria-expanded={isOpen} onClick={() => setOpenRoutineId(isOpen ? null : routine.id)}>
                  <WorkoutPhoto name={routine.name} exercises={routine.exercises} size={64} />
                  <span className="workouts-item-text">
                    <span className="workouts-item-name">{routine.name}</span>
                    <span className="workouts-item-meta">
                      {routine.estimated_duration_minutes !== null && <span>{formatMinutes(routine.estimated_duration_minutes)}</span>}
                      <span>{t(routine.exercises.length === 1 ? 'workouts.exerciseOne' : 'workouts.exerciseCount', { count: routine.exercises.length })}</span>
                    </span>
                  </span>
                  <ChevronDown className="workouts-item-chevron" size={20} aria-hidden="true" />
                </button>
                <Collapse open={isOpen}>
                  <div className="workouts-item-details">
                    <ul className="workouts-history-rows">
                      {routine.exercises.map((exercise) => {
                        const summary = describeSets(
                          exercise.target_sets ?? 0,
                          exercise.reps_by_set?.length ? exercise.reps_by_set : [exercise.target_reps ?? 0],
                          lifts.get(exercise.exercise_id)?.weight_kg ?? null,
                        )
                        return (
                          <li key={exercise.exercise_id}>
                            <span>{exercise.name}</span>
                            {exercise.target_sets ? <span aria-label={summary.label}>{summary.text}</span> : null}
                          </li>
                        )
                      })}
                    </ul>
                    <div className="hifi-card-footer">
                      <span className="hifi-card-actions">
                        <button className="hifi-link-button" type="button" onClick={() => navigate('/workouts/create', { state: { routine } })}>{t('common.edit')}</button>
                        <button className="hifi-link-button" type="button" onClick={() => { setRoutineDeleteError(null); setRoutineToDelete(routine) }}>{t('common.delete')}</button>
                      </span>
                      <button className="hifi-pill" type="button" onClick={() => startWorkout(routine)}>{t('workouts.startWorkout')}</button>
                    </div>
                  </div>
                </Collapse>
              </article>
            )
          })}
        </div>
        <button className="hifi-link-button workouts-create-routine" type="button" onClick={() => navigate('/workouts/create')}>{t('workouts.createRoutineLink')}</button>
      </section>

      <section className="hifi-section" aria-labelledby="workout-history-title">
        <div className="hifi-section-heading">
          <h2 className="hifi-section-title" id="workout-history-title">{t('workouts.recent')}</h2>
          {!historyError && workoutHistory.length > LIST_PREVIEW_SIZE && (
            <button className="hifi-link-button" type="button" aria-expanded={showAllHistory} onClick={() => setShowAllHistory((current) => !current)}>
              {showAllHistory ? t('workouts.showLess') : t('workouts.seeAll')}
            </button>
          )}
        </div>
        {isHistoryLoading && <p className="visually-hidden" role="status">{t('workouts.loadingHistory')}</p>}
        {historyError && <div className="card state-card" role="alert">{historyError}</div>}
        {!isHistoryLoading && !historyError && workoutHistory.length === 0 && (
          <p className="hifi-card hifi-muted">{t('workouts.noHistory')}</p>
        )}
        {!historyError && workoutHistory.length > 0 && (
          <div className="workouts-list">
            {visibleHistory.map((workout) => {
              const isOpen = openWorkoutId === workout.id
              const completedExercises = workout.exercises
                .map((exercise) => ({ ...exercise, sets: exercise.sets.filter((set) => set.is_completed) }))
                .filter((exercise) => exercise.sets.length > 0)
              return (
                <article className="hifi-card workouts-item is-history" key={workout.id}>
                  <button className="workouts-item-toggle" type="button" aria-expanded={isOpen} onClick={() => setOpenWorkoutId(isOpen ? null : workout.id)}>
                    <span className="workouts-item-text">
                      <span className="workouts-item-name">{workout.name}</span>
                      <span className="workouts-item-meta is-muted">
                        <span>{formatWorkoutDuration(workout.duration_seconds)}</span>
                        <span>{t(completedExercises.length === 1 ? 'workouts.exerciseOne' : 'workouts.exerciseCount', { count: completedExercises.length })}</span>
                      </span>
                    </span>
                    <span className="workouts-item-date">{formatRelativeDay(workout.started_at)}</span>
                  </button>
                  {isOpen && (
                    <div className="workouts-item-details">
                      {completedExercises.length > 0 && (
                        <ul className="workouts-history-rows">
                          {completedExercises.map((exercise) => (
                            <li key={exercise.exercise_id}>
                              <span>{exercise.name}</span>
                              {isCardioExercise(exercise)
                                ? <span>{formatCardioSummary(exercise.sets)}</span>
                                : <span aria-label={summarizeSets(exercise.sets).label}>{summarizeSets(exercise.sets).text}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                      <p className="hifi-caption">
                        {formatWorkoutDate(workout.started_at)}{workout.fatigue_level != null && ` · ${t('workouts.fatigue', { value: workout.fatigue_level })}`}
                      </p>
                      <div className="hifi-card-footer">
                        <span className="hifi-card-actions">
                          <button className="hifi-link-button" type="button" onClick={() => editWorkout(workout)}>{t('common.edit')}</button>
                          <button className="hifi-link-button" type="button" onClick={() => { setWorkoutDeleteError(null); setWorkoutToDelete(workout) }}>{t('common.delete')}</button>
                        </span>
                        <button className="hifi-pill" type="button" onClick={() => repeatWorkout(workout)}>{t('workouts.repeat')}</button>
                      </div>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>

      {workoutToDelete && <div className="modal-backdrop">
        <div className="confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="delete-workout-title" ref={deleteWorkoutDialogRef} tabIndex={-1}>
          <p className="eyebrow">{t('workouts.removeHistory')}</p>
          <h2 id="delete-workout-title">{t('workouts.deleteQuestion', { name: workoutToDelete.name })}</h2>
          <p>{t('workouts.deleteWorkoutBody')}</p>
          {workoutDeleteError && <p className="form-error" role="alert">{workoutDeleteError}</p>}
          <div className="modal-actions">
            <button className="secondary-action" type="button" onClick={() => setWorkoutToDelete(null)} disabled={isDeletingWorkout}>{t('common.cancel')}</button>
            <button className="danger-action" type="button" onClick={confirmDeleteWorkout} disabled={isDeletingWorkout}>
              {isDeletingWorkout ? t('workouts.deleting') : t('workouts.deleteWorkout')}
            </button>
          </div>
        </div>
      </div>}

      {routineToDelete && <div className="modal-backdrop">
        <div className="confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="delete-routine-title" ref={deleteRoutineDialogRef} tabIndex={-1}>
          <p className="eyebrow">{t('workouts.removeRoutine')}</p>
          <h2 id="delete-routine-title">{t('workouts.deleteQuestion', { name: routineToDelete.name })}</h2>
          <p>{t('workouts.deleteRoutineBody')}</p>
          {routineDeleteError && <p className="form-error" role="alert">{routineDeleteError}</p>}
          <div className="modal-actions">
            <button className="secondary-action" type="button" onClick={() => setRoutineToDelete(null)} disabled={isDeletingRoutine}>{t('common.cancel')}</button>
            <button className="danger-action" type="button" onClick={confirmDeleteRoutine} disabled={isDeletingRoutine}>
              {isDeletingRoutine ? t('workouts.deleting') : t('workouts.deleteRoutine')}
            </button>
          </div>
        </div>
      </div>}

      {showDiscardActiveWorkout && <div className="modal-backdrop">
        <div className="confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="discard-active-workout-title" ref={discardDialogRef} tabIndex={-1}>
          <p className="eyebrow">{t('progressBar.inProgress')}</p>
          <h2 id="discard-active-workout-title">{t('workouts.discardOngoing')}</h2>
          <p>{t('workouts.discardOngoingBody', { name: ongoingWorkoutName })}</p>
          <div className="modal-actions">
            <button className="secondary-action" type="button" onClick={() => setShowDiscardActiveWorkout(false)}>{t('progressBar.keep')}</button>
            <button className="danger-action" type="button" onClick={discardAndStartEmptyWorkout}>{t('workouts.discardAndStart')}</button>
          </div>
        </div>
      </div>}
    </div>
  )
}

export default Workouts
