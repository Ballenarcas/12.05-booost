import { useEffect, useRef, useState } from 'react'
import { useBlocker, useLocation, useSearchParams } from 'react-router-dom'
import { usePageNavigate } from '../utils/usePageNavigate'
import { AlertCircle, ArrowLeft, CheckCircle2, ChevronRight, ExternalLink, Loader2, LogOut, Minus, Plus, Settings, Trash2 } from 'lucide-react'
import {
  cancelPremium,
  clearSession,
  deleteAccount,
  fetchBodyMeasurements,
  fetchWorkoutStatistics,
  getCurrentUser,
  getSavedBodyMeasurements,
  getSavedWorkoutStatistics,
  isPremiumActive,
  updateUserSettings,
} from '../services/api'
import { describeError } from '../utils/errors.js'
import { PRIVACY_URL, TERMS_URL } from '../utils/legal'
import { MAX_BODY_WEIGHT_KG, MIN_BODY_WEIGHT_KG } from '../utils/bodyLimits'
import { useDialogBehavior } from '../utils/useDialogBehavior'
import { setLiteMode, useLiteMode } from '../utils/liteMode'
import { applyTheme, getTheme } from '../utils/theme'
import type { WorkoutStatistics } from '../types/workout'
import { formatWorkoutCount } from '../utils/workoutStatistics'
import { TAPE_FIELDS, type BodyMeasurement } from '../types/body'
import { changeOverDays, dateFromKey, filledCount, latestReading } from '../utils/bodyMeasurements'
import { CommunitySettings, FriendsCard, ProfilePhoto } from '../components/community/ProfileCommunity'
import { useSocialMe } from '../utils/useSocialMe'
import LiquidToggle from '../components/ui/LiquidToggle'
import LanguageSwitch from '../components/ui/LanguageSwitch'
import { locale, useT, valueLabel } from '../i18n'
import { hasWorkouts } from '../utils/appMode'
import { useAppMode } from '../utils/useAppMode'
import AppModeCard from '../components/profile/AppModeCard'
import HealthConnectCard from '../components/profile/HealthConnectCard'
import MuscleFocusCard from '../components/profile/MuscleFocusCard'

type Notice = { kind: 'success' | 'error'; text: string }

const GOALS = ['Hypertrophy', 'Strength', 'Endurance', 'Lose Weight', 'Maintenance']

function splitWeight(raw: string): { whole: string; decimal: string } {
  const num = Number(raw)
  if (!raw.trim() || !Number.isFinite(num)) return { whole: '–', decimal: '' }
  const fixed = num.toFixed(1)
  const [whole, dec] = fixed.split('.')
  const separator = (1.5).toLocaleString(locale())[1]
  return { whole, decimal: dec && dec !== '0' ? `${separator}${dec}` : '' }
}

function formatProgressHours(seconds: number): { value: string; unit: string } {
  if (!Number.isFinite(seconds) || seconds <= 0) return { value: '0', unit: 'h' }
  const hours = seconds / 3600
  if (hours < 1) return { value: String(Math.max(1, Math.round(seconds / 60))), unit: 'm' }
  return { value: String(Math.round(hours)), unit: 'h' }
}

function Profile() {
  const t = useT()
  const user = getCurrentUser()
  const isPremium = isPremiumActive(user)
  // Body measurements are Premium: free users go to the upgrade page instead.
  const bodyPath = isPremium ? '/profile/body-measurements' : '/premium'
  const appMode = useAppMode()
  const workoutsEnabled = hasWorkouts(appMode)
  const navigate = usePageNavigate()
  const [socialMe, setSocialMe] = useSocialMe()
  const location = useLocation()
  const isLite = useLiteMode()
  const [isDark, setIsDark] = useState(getTheme() === 'dark')
  const toggleDark = (dark: boolean) => { setIsDark(dark); applyTheme(dark ? 'dark' : 'light') }

  const [age, setAge] = useState(user?.age?.toString() || '')
  const [weight, setWeight] = useState(user?.weight?.toString() || '')
  const [height, setHeight] = useState(user?.height?.toString() || '')
  const [gender, setGender] = useState(user?.gender || 'Male')
  // Sign-up saves "Lose Weight" and older profiles saved "Weight Loss": both mean the same goal.
  const [objective, setObjective] = useState<string>((user?.objective as string) === 'Weight Loss' ? 'Lose Weight' : user?.objective || 'Hypertrophy')
  const [saved, setSaved] = useState({ age, weight, height, gender, objective })
  const [goalPickerOpen, setGoalPickerOpen] = useState(false)
  const [isEditingWeight, setIsEditingWeight] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [quickNotice, setQuickNotice] = useState<Notice | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isLogoutOpen, setIsLogoutOpen] = useState(false)
  // Settings are their own view of this page (/profile?settings=1), so Back closes them and edits are kept.
  const [searchParams, setSearchParams] = useSearchParams()
  const settingsOpen = searchParams.has('settings')
  const settingsTarget = useRef<'height' | 'subscription' | null>(null)
  const [isCancelOpen, setIsCancelOpen] = useState(false)
  const [isCancelling, setIsCancelling] = useState(false)
  const [isCancelled, setIsCancelled] = useState(Boolean(user?.premium_cancel_at_period_end))
  const [cancelError, setCancelError] = useState<string | null>(null)

  const [workoutStats, setWorkoutStats] = useState<WorkoutStatistics | null>(() => (
    user?.id ? getSavedWorkoutStatistics(user.id, '3M') : null
  ))

  const [bodyEntries, setBodyEntries] = useState<BodyMeasurement[] | null>(() => (
    user?.id && isPremium ? getSavedBodyMeasurements(user.id) : null
  ))

  const cancelDialogRef = useDialogBehavior(isCancelOpen, () => setIsCancelOpen(false))
  const logoutDialogRef = useDialogBehavior(isLogoutOpen, () => setIsLogoutOpen(false))
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const closeDelete = () => {
    if (isDeleting) return
    setIsDeleteOpen(false)
    setDeletePassword('')
    setDeleteError(null)
  }
  const deleteDialogRef = useDialogBehavior(isDeleteOpen, closeDelete)
  const subscriptionSectionRef = useRef<HTMLElement | null>(null)
  const heightInputRef = useRef<HTMLInputElement | null>(null)
  const weightInputRef = useRef<HTMLInputElement | null>(null)
  const weightBeforeEditRef = useRef<string>(weight)

  // "Jan 10, 2026" rather than 10/1/2026, which reads differently by region.
  const formatDay = (value: string) => new Date(value).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' })
  const premiumEndDate = user?.premium_expires_at ? formatDay(user.premium_expires_at) : null
  const premiumStartDate = user?.premium_started_at ? formatDay(user.premium_started_at) : null
  const premiumPlanLabel = user?.premium_plan === 'annual' ? t('profile.planAnnual') : user?.premium_plan === 'monthly' ? t('profile.planMonthly') : null

  useEffect(() => {
    if (!user?.id || !workoutsEnabled) return
    const controller = new AbortController()
    fetchWorkoutStatistics(user.id, '3M', controller.signal)
      .then((stats) => setWorkoutStats(stats))
      .catch(() => undefined)
    return () => controller.abort()
  }, [user?.id, workoutsEnabled])

  useEffect(() => {
    if (!user?.id || !isPremium) return
    let active = true
    // The tiles keep the last saved copy when this fails; the measurements page reports errors.
    fetchBodyMeasurements(user.id)
      .then((entries) => { if (active) setBodyEntries(entries) })
      .catch(() => undefined)
    return () => { active = false }
  }, [user?.id, isPremium])

  useEffect(() => {
    if (!isEditingWeight) return
    const input = weightInputRef.current
    if (!input) return
    input.focus()
    input.select()
  }, [isEditingWeight])

  const confirmCancelPremium = async () => {
    setIsCancelling(true)
    setCancelError(null)
    try {
      await cancelPremium()
      setIsCancelled(true)
      setIsCancelOpen(false)
    } catch (error) {
      setCancelError(describeError(error, t('profile.errorCancel')))
    } finally {
      setIsCancelling(false)
    }
  }

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), notice.kind === 'success' ? 5000 : 8000)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!quickNotice) return
    const timer = window.setTimeout(() => setQuickNotice(null), quickNotice.kind === 'success' ? 4000 : 7000)
    return () => window.clearTimeout(timer)
  }, [quickNotice])

  const saveProfileChanges = async (fromQuickCard = false) => {
    const ageValue = Number(age)
    const weightValue = Number(weight)
    const heightValue = Number(height)

    const reportError = (text: string) => {
      const next: Notice = { kind: 'error', text }
      setNotice(next)
      if (fromQuickCard) setQuickNotice(next)
    }

    if (!age.trim() || !weight.trim() || !height.trim() || !gender.trim() || !objective.trim()) {
      reportError(t('profile.errorFillAll'))
      return
    }
    if (!Number.isInteger(ageValue) || ageValue < 12 || ageValue > 120) {
      reportError(t('profile.errorAge'))
      return
    }
    if (!Number.isFinite(weightValue) || weightValue < MIN_BODY_WEIGHT_KG || weightValue > MAX_BODY_WEIGHT_KG) {
      reportError(t('profile.errorWeight', { min: MIN_BODY_WEIGHT_KG, max: MAX_BODY_WEIGHT_KG }))
      return
    }
    if (!Number.isInteger(heightValue) || heightValue < 80 || heightValue > 250) {
      reportError(t('profile.errorHeight'))
      return
    }

    setIsSaving(true)
    setNotice(null)
    setQuickNotice(null)
    try {
      if (!user?.id) throw new Error(t('profile.errorNoProfile'))
      await updateUserSettings(user.id, {
        age: ageValue,
        weight: weightValue,
        height: heightValue,
        gender,
        objective,
      })
      setSaved({ age, weight, height, gender, objective })
      setGoalPickerOpen(false)
      const successMsg: Notice = {
        kind: 'success',
        text: t('profile.saved'),
      }
      setNotice(successMsg)
      if (fromQuickCard) {
        setQuickNotice({ kind: 'success', text: t('profile.savedQuick') })
      }
    } catch (error) {
      reportError(describeError(error, t('profile.errorSave')))
    } finally {
      setIsSaving(false)
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    await saveProfileChanges(false)
  }

  const startWeightEdit = () => {
    weightBeforeEditRef.current = weight
    setIsEditingWeight(true)
  }

  // The input's max does not stop typing, so keep the number inside the limits when editing ends;
  // anything that is not a number goes back to the value before editing.
  const finishWeightEdit = () => {
    setWeight((current) => {
      const value = Number(current.trim())
      if (!current.trim() || !Number.isFinite(value)) return weightBeforeEditRef.current
      const clamped = Math.min(MAX_BODY_WEIGHT_KG, Math.max(MIN_BODY_WEIGHT_KG, value))
      return clamped === value ? current.trim() : String(clamped)
    })
    setIsEditingWeight(false)
  }

  const cancelWeightEdit = () => {
    setWeight(weightBeforeEditRef.current)
    setIsEditingWeight(false)
  }

  const stepWeight = (delta: number) => {
    setIsEditingWeight(false)
    const base = Number(weight)
    const current = Number.isFinite(base) && base >= MIN_BODY_WEIGHT_KG && base <= MAX_BODY_WEIGHT_KG ? base : 70
    const next = Math.min(MAX_BODY_WEIGHT_KG, Math.max(MIN_BODY_WEIGHT_KG, Math.round((current + delta) * 10) / 10))
    setWeight(next.toFixed(1))
  }

  const openSettings = (target: 'height' | 'subscription' | null = null) => {
    settingsTarget.current = target
    setSearchParams({ settings: '1' }, { state: { fromProfile: true } })
  }

  const closeSettings = () => {
    if (location.state?.fromProfile) navigate(-1)
    else setSearchParams({}, { replace: true })
  }

  useEffect(() => {
    const target = settingsTarget.current
    settingsTarget.current = null
    if (!settingsOpen || !target) {
      window.scrollTo(0, 0)
      return
    }
    if (target === 'height') heightInputRef.current?.focus()
    else subscriptionSectionRef.current?.scrollIntoView({ block: 'start' })
  }, [settingsOpen])

  const confirmDeleteAccount = async () => {
    if (!deletePassword || isDeleting) return
    setIsDeleting(true)
    setDeleteError(null)
    try {
      await deleteAccount(deletePassword)
      navigate('/welcome', { replace: true })
    } catch (error) {
      setDeleteError(describeError(error, t('profile.errorDelete')))
      setIsDeleting(false)
    }
  }

  const confirmLogout = () => {
    clearSession()
    setIsLogoutOpen(false)
    navigate('/login', { replace: true })
  }

  // The stepper writes "95.0" for a saved "95", so weight is compared as a number.
  const hasChanges = age !== saved.age || Number(weight) !== Number(saved.weight) || height !== saved.height
    || gender !== saved.gender || objective !== saved.objective
  // Leaving the page (not opening settings on it, nor signing out) with unsaved changes asks first.
  const leaveBlocker = useBlocker(({ currentLocation, nextLocation }) =>
    hasChanges && currentLocation.pathname !== nextLocation.pathname
    && !['/login', '/welcome'].includes(nextLocation.pathname))
  const isLeaveOpen = leaveBlocker.state === 'blocked'
  const leaveDialogRef = useDialogBehavior(isLeaveOpen, () => leaveBlocker.reset?.())
  const initials = [user?.name, user?.surname].map((name) => name?.trim()[0] ?? '').join('').toUpperCase()
  const fullName = user ? `${user.name} ${user.surname}`.trim() : t('profile.title')
  // The day of the weigh-in behind the saved weight; no date when the weight came from elsewhere.
  const weighIn = bodyEntries?.find((entry) => entry.weight_kg !== null)
  const heroDate = weighIn && weighIn.weight_kg === Number(saved.weight)
    ? new Date(`${weighIn.measured_on}T00:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })
    : ''
  const weightParts = splitWeight(weight)
  const timeSplit = formatProgressHours(workoutStats?.total_duration_seconds ?? 0)
  const totalWorkoutsLabel = formatWorkoutCount(workoutStats?.total_workouts ?? 0)
  const decimal = (value: number) => value.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  // The change over the same 3 months as the other tiles; one check-in alone shows its value.
  const compositionTile = (field: 'muscle_mass_pct' | 'body_fat_pct') => {
    const entries = bodyEntries ?? []
    const change = changeOverDays(entries, field, 90)
    if (change !== null) {
      return { value: `${change > 0 ? '+' : change < 0 ? '−' : '±'}${decimal(Math.abs(change))}`, unit: t('body.pointsUnit') }
    }
    const latest = latestReading(entries, field)
    return latest ? { value: decimal(latest.value), unit: '%' } : null
  }
  const muscleTile = compositionTile('muscle_mass_pct')
  const fatTile = compositionTile('body_fat_pct')
  const lastCheckin = bodyEntries?.[0] ?? null
  const lastCheckinTape = lastCheckin ? filledCount(lastCheckin, TAPE_FIELDS) : 0
  const lastCheckinSummary = lastCheckin
    ? [
        lastCheckin.weight_kg !== null ? `${decimal(lastCheckin.weight_kg)} kg` : null,
        lastCheckin.body_fat_pct !== null ? t('body.fatShort', { value: decimal(lastCheckin.body_fat_pct) }) : null,
        lastCheckin.waist_cm !== null ? `${t('tape.waist')} ${decimal(lastCheckin.waist_cm)} cm` : null,
      ].filter(Boolean).join(' · ')
    : ''

  return (
    <div className="screen hifi-screen hifi-theme profile-screen">
      {!settingsOpen && <>
      {/* Centered Figma Identity ("8/PERFIL") */}
      <header className="profile-hero">
        <button type="button" className="icon-button profile-gear" aria-label={t('profile.settings')} onClick={() => openSettings()}>
          <Settings size={22} aria-hidden="true" />
        </button>
        <ProfilePhoto me={socialMe} onChange={setSocialMe} initials={initials} />
        <h1 className="profile-hero-name">{fullName || t('profile.title')}</h1>
        <div className="profile-hero-pills">
          <button type="button" className="profile-chip-btn" onClick={() => openSettings('height')}>
            {t('common.edit')}
          </button>
          <button
            type="button"
            className={`profile-chip-btn${isPremium ? ' is-premium' : ''}`}
            onClick={() => {
              if (isPremium) {
                openSettings('subscription')
              } else {
                navigate('/premium', { state: { from: '/profile' } })
              }
            }}
          >
            {isPremium ? t('common.premium') : t('common.goPremium')}
          </button>
        </div>
      </header>

      {/* Frosted Weight & Main Goal Hero Card */}
      <section className="profile-hero-card" aria-label={t('profile.bodySummary')}>
        <div className="profile-hero-card-top">
          <span className="hifi-card-label">{t('profile.weight')}</span>
          {heroDate && <span className="profile-hero-date">{heroDate}</span>}
        </div>

        <div className="profile-weight-row">
          <button
            type="button"
            className="profile-step-btn"
            aria-label={t('profile.decreaseWeight')}
            onClick={() => stepWeight(-0.1)}
          >
            <Minus size={18} aria-hidden="true" />
          </button>
          {isEditingWeight ? (
            <div className="profile-weight-editor">
              <input
                ref={weightInputRef}
                type="number"
                inputMode="decimal"
                step="0.1"
                min={MIN_BODY_WEIGHT_KG}
                max={MAX_BODY_WEIGHT_KG}
                aria-label={t('profile.weightInput')}
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
                onBlur={finishWeightEdit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    finishWeightEdit()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    cancelWeightEdit()
                  }
                }}
                className="profile-weight-input"
              />
              <span className="profile-weight-unit" aria-hidden="true">kg</span>
            </div>
          ) : (
            <button
              type="button"
              className="profile-weight-readout"
              aria-live="polite"
              title={t('profile.editWeightHint')}
              aria-label={weightParts.whole === '–' ? t('profile.editWeight') : t('profile.editWeightCurrent', { value: `${weightParts.whole}${weightParts.decimal}` })}
              onClick={startWeightEdit}
            >
              <span className="profile-weight-int">{weightParts.whole}</span>
              {weightParts.decimal && <span className="profile-weight-dec">{weightParts.decimal}</span>}
              {weightParts.whole !== '–' && <span className="profile-weight-unit">kg</span>}
            </button>
          )}
          <button
            type="button"
            className="profile-step-btn"
            aria-label={t('profile.increaseWeight')}
            onClick={() => stepWeight(0.1)}
          >
            <Plus size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="profile-goal-box">
          <button
            type="button"
            className="profile-goal-trigger"
            aria-expanded={goalPickerOpen}
            onClick={() => setGoalPickerOpen((open) => !open)}
          >
            <span>
              <span className="profile-goal-eyebrow">{t('profile.mainGoal')}</span>
              <span className="profile-goal-value">{valueLabel(t, 'goal', objective)}</span>
            </span>
            <ChevronRight className="profile-goal-chevron" size={20} aria-hidden="true" />
          </button>

          {goalPickerOpen && (
            <div className="profile-goal-chips" role="group" aria-label={t('profile.chooseGoal')}>
              {GOALS.map((goal) => (
                <button
                  key={goal}
                  type="button"
                  className="profile-goal-chip"
                  aria-pressed={objective === goal}
                  onClick={() => setObjective(goal)}
                >
                  {valueLabel(t, 'goal', goal)}
                </button>
              ))}
            </div>
          )}
        </div>

        {hasChanges && (
          <div className="profile-quick-save-row">
            <span className="hifi-caption">{t('profile.unsavedUpdate')}</span>
            <button
              type="button"
              className="hifi-pill"
              disabled={isSaving}
              onClick={() => { void saveProfileChanges(true) }}
            >
              {isSaving ? t('common.saving') : t('common.save')}
            </button>
          </div>
        )}

        {quickNotice && (
          <p
            className="hifi-muted"
            role={quickNotice.kind === 'error' ? 'alert' : 'status'}
          >
            {quickNotice.text}
          </p>
        )}
      </section>

      {/* Progress 2x2 Grid + Body Measurements Preview */}
      <section className="profile-progress-section" aria-labelledby="progress-heading">
        <div className="profile-section-head">
          <h2 className="hifi-section-title" id="progress-heading">{t('profile.progress')}</h2>
          <span className="profile-section-since">{t('profile.last3Months')}</span>
        </div>

        <div className="profile-progress-grid">
          <button
            type="button"
            className="profile-stat-tile"
            aria-label={muscleTile ? t('profile.muscleAria', { value: `${muscleTile.value} ${muscleTile.unit}` }) : `${t('profile.muscle')}: ${t('profile.noData')}`}
            onClick={() => navigate(bodyPath)}
          >
            <span className="profile-stat-top">
              <span className="profile-stat-label">{t('profile.muscle')}</span>
              {!muscleTile && <span className="profile-soon-tag">{t('profile.noData')}</span>}
            </span>
            <p className="profile-stat-val">
              {muscleTile?.value ?? '–'}
              {muscleTile && <small>{muscleTile.unit}</small>}
            </p>
          </button>

          <button
            type="button"
            className="profile-stat-tile"
            aria-label={fatTile ? t('profile.fatAria', { value: `${fatTile.value} ${fatTile.unit}` }) : `${t('profile.fat')}: ${t('profile.noData')}`}
            onClick={() => navigate(bodyPath)}
          >
            <span className="profile-stat-top">
              <span className="profile-stat-label">{t('profile.fat')}</span>
              {!fatTile && <span className="profile-soon-tag">{t('profile.noData')}</span>}
            </span>
            <p className="profile-stat-val">
              {fatTile?.value ?? '–'}
              {fatTile && <small>{fatTile.unit}</small>}
            </p>
          </button>

          {workoutsEnabled && (
            <>
              <button
                type="button"
                className="profile-stat-tile"
                aria-label={t('profile.timeAria', { value: timeSplit.value, unit: timeSplit.unit })}
                onClick={() => navigate('/workouts/statistics')}
              >
                <span className="profile-stat-label">{t('profile.time')}</span>
                <p className="profile-stat-val">
                  {timeSplit.value}
                  <small>{timeSplit.unit}</small>
                </p>
              </button>

              <button
                type="button"
                className="profile-stat-tile"
                aria-label={t('profile.workoutsAria', { value: totalWorkoutsLabel })}
                onClick={() => navigate('/workouts/statistics')}
              >
                <span className="profile-stat-label">{t('profile.workouts')}</span>
                <p className="profile-stat-val">{totalWorkoutsLabel}</p>
              </button>
            </>
          )}
        </div>

        <div className="profile-preview-card">
          <div className="profile-section-head">
            <span className="hifi-card-label">{t('profile.bodyMeasurements')}</span>
            {!isPremium && <span className="pro-badge">Premium</span>}
          </div>
          <div className="profile-preview-foot">
            <p className="hifi-muted">
              {lastCheckin
                ? t('profile.bodyLastCheckin', {
                    date: dateFromKey(lastCheckin.measured_on).toLocaleDateString(locale(), { day: 'numeric', month: 'short' }),
                    summary: lastCheckinSummary || (lastCheckinTape === 1 ? t('body.tapeCountOne') : t('body.tapeCount', { count: lastCheckinTape })),
                  })
                : t('profile.bodyMeasurementsCopy')}
            </p>
            <button
              type="button"
              className="hifi-pill"
              onClick={() => navigate(bodyPath)}
            >
              {!isPremium ? t('aw.upgrade') : lastCheckin ? t('profile.bodyOpen') : t('profile.noData')}
            </button>
          </div>
        </div>
      </section>

      <FriendsCard me={socialMe} />

      </>}

      {settingsOpen && <section className="profile-settings-stack" aria-labelledby="settings-heading">
        <header className="profile-settings-header">
          <button type="button" className="icon-button" aria-label={t('common.back')} onClick={closeSettings}>
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <h1 className="hifi-page-title" id="settings-heading">{t('profile.settings')}</h1>
        </header>

        <AppModeCard />

        <form onSubmit={handleSave}>
          <section className="section" aria-labelledby="profile-body">
            <h3 className="section-title" id="profile-body">{t('profile.bodyDetails')}</h3>
            <div className="settings-card">
              <div className="settings-row">
                <label className="settings-label" htmlFor="profile-height">{t('profile.height')}</label>
                <span className="profile-field">
                  <input ref={heightInputRef} id="profile-height" type="number" inputMode="numeric" value={height} onChange={(e) => setHeight(e.target.value)} className="settings-input" />
                  <span>{t('common.cm')}</span>
                </span>
              </div>
              <div className="settings-row">
                <label className="settings-label" htmlFor="profile-age">{t('profile.age')}</label>
                <span className="profile-field">
                  <input id="profile-age" type="number" inputMode="numeric" value={age} onChange={(e) => setAge(e.target.value)} className="settings-input" />
                  <span>{t('common.years')}</span>
                </span>
              </div>
              <div className="settings-row">
                <label className="settings-label" htmlFor="profile-gender">
                  {t('profile.gender')}
                  <small>{t('profile.genderHint')}</small>
                </label>
                <select id="profile-gender" value={gender} onChange={(e) => setGender(e.target.value)} className="settings-input">
                  <option value="Male">{t('gender.Male')}</option>
                  <option value="Female">{t('gender.Female')}</option>
                  <option value="Other">{t('gender.Other')}</option>
                </select>
              </div>
            </div>
          </section>

          {notice && (
            <div
              className={`settings-notice ${notice.kind}`}
              role={notice.kind === 'error' ? 'alert' : 'status'}
            >
              {notice.kind === 'success'
                ? <CheckCircle2 size={18} aria-hidden="true" />
                : <AlertCircle size={18} aria-hidden="true" />}
              <span>{notice.text}</span>
            </div>
          )}

          {hasChanges && (
            <button type="submit" className="primary-button profile-save" disabled={isSaving}>
              {isSaving
                ? <><Loader2 size={20} className="animate-spin" aria-hidden="true" /> {t('common.saving')}</>
                : t('common.saveChanges')}
            </button>
          )}
        </form>

        <CommunitySettings me={socialMe} onChange={setSocialMe} />

        {workoutsEnabled && <MuscleFocusCard />}

        <HealthConnectCard userId={user?.id} />

        <section ref={subscriptionSectionRef} className="section" aria-labelledby="subscription-title">
          <h3 className="section-title" id="subscription-title">{t('profile.subscription')}</h3>
          <div className="settings-card">
            {isPremium ? (
              <>
                <div className="settings-row">
                  <span className="settings-label">{t('profile.plan')}</span>
                  <span className="subscription-value">Premium{premiumPlanLabel ? ` · ${premiumPlanLabel}` : ''}</span>
                </div>
                <div className="settings-row">
                  <span className="settings-label">{t('profile.status')}</span>
                  <span className={`subscription-value${isCancelled ? ' is-cancelled' : ' is-active'}`} role="status">
                    {isCancelled ? t('profile.cancelled') : t('profile.active')}
                  </span>
                </div>
                {premiumStartDate && (
                  <div className="settings-row">
                    <span className="settings-label">{t('profile.started')}</span>
                    <span className="subscription-value">{premiumStartDate}</span>
                  </div>
                )}
                {premiumEndDate && (
                  <div className="settings-row">
                    <span className="settings-label">{isCancelled ? t('profile.accessEnds') : t('profile.activeUntil')}</span>
                    <span className="subscription-value">{premiumEndDate}</span>
                  </div>
                )}
                {isCancelled ? (
                  <p className="subscription-note">{t('profile.keepFeatures')}</p>
                ) : (
                  <button type="button" onClick={() => setIsCancelOpen(true)} className="profile-row-button is-danger">
                    {t('profile.cancelPremium')}
                  </button>
                )}
              </>
            ) : (
              <button type="button" onClick={() => navigate('/premium', { state: { from: '/profile' } })} className="profile-row-button">
                <span className="settings-label">
                  {t('common.goPremium')}
                  <small>{t('profile.freePlan')}</small>
                </span>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            )}
          </div>
        </section>

        <section className="section" aria-labelledby="profile-account">
          <h3 className="section-title" id="profile-account">{t('profile.account')}</h3>
          <div className="settings-card">
            <div className="settings-row">
              <span className="settings-label">{t('profile.darkMode')}</span>
              <LiquidToggle checked={isDark} onChange={toggleDark} label={t('profile.darkMode')} />
            </div>
            <div className="settings-row">
              <span className="settings-label">
                {t('profile.liteMode')}
                <small>{t('profile.liteModeHint')}</small>
              </span>
              <LiquidToggle checked={isLite} onChange={setLiteMode} label={t('profile.liteMode')} />
            </div>
            <div className="settings-row">
              <span className="settings-label">{t('language.label')}</span>
              <LanguageSwitch />
            </div>
            <div className="settings-row">
              <span className="settings-label">{t('profile.email')}</span>
              <span className="profile-email">{user?.email || '–'}</span>
            </div>
            <button type="button" onClick={() => navigate('/faq')} className="profile-row-button">
              <span className="settings-label">{t('profile.faq')}</span>
              <ChevronRight size={18} aria-hidden="true" />
            </button>
            {TERMS_URL && (
              <a href={TERMS_URL} target="_blank" rel="noopener noreferrer" className="profile-row-button">
                <span className="settings-label">{t('premiumPage.terms')}</span>
                <ExternalLink size={17} aria-hidden="true" />
              </a>
            )}
            {PRIVACY_URL && (
              <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" className="profile-row-button">
                <span className="settings-label">{t('premiumPage.privacy')}</span>
                <ExternalLink size={17} aria-hidden="true" />
              </a>
            )}
            <button type="button" onClick={() => setIsLogoutOpen(true)} className="profile-row-button is-danger">
              <LogOut size={17} aria-hidden="true" />
              {t('profile.logOut')}
            </button>
            <button type="button" onClick={() => setIsDeleteOpen(true)} className="profile-row-button is-danger">
              <Trash2 size={17} aria-hidden="true" />
              {t('profile.deleteAccount')}
            </button>
          </div>
        </section>
      </section>}

      {isCancelOpen && (
        <div className="modal-backdrop">
          <div className="confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="cancel-premium-title" tabIndex={-1} ref={cancelDialogRef}>
            <p className="eyebrow">{t('profile.yourSubscription')}</p>
            <h2 id="cancel-premium-title">{t('profile.cancelPremiumQuestion')}</h2>
            <p>{premiumEndDate ? t('profile.cancelBodyUntil', { date: premiumEndDate }) : t('profile.cancelBodyPeriod')}</p>
            {cancelError && <p role="alert">{cancelError}</p>}
            <div className="modal-actions">
              <button className="secondary-action" type="button" disabled={isCancelling} onClick={() => setIsCancelOpen(false)}>
                {t('profile.keepPremium')}
              </button>
              <button className="danger-action" type="button" disabled={isCancelling} onClick={confirmCancelPremium}>
                {isCancelling ? t('profile.cancelling') : t('profile.cancelPremium')}
              </button>
            </div>
          </div>
        </div>
      )}

      {isDeleteOpen && (
        <div className="modal-backdrop">
          <div className="confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="delete-account-title" tabIndex={-1} ref={deleteDialogRef}>
            <p className="eyebrow">{t('profile.account')}</p>
            <h2 id="delete-account-title">{t('profile.deleteQuestion')}</h2>
            <p>{t('profile.deleteBody')}</p>
            {isPremium && <p>{t('profile.deletePremium')}</p>}
            <form
              onSubmit={(event) => {
                event.preventDefault()
                void confirmDeleteAccount()
              }}
            >
              <div className="workout-name-field">
                <label htmlFor="delete-account-password">{t('profile.deletePassword')}</label>
                <input
                  id="delete-account-password"
                  type="password"
                  autoComplete="current-password"
                  value={deletePassword}
                  disabled={isDeleting}
                  onChange={(event) => setDeletePassword(event.target.value)}
                />
              </div>
              {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
              <div className="modal-actions">
                <button className="secondary-action" type="button" disabled={isDeleting} onClick={closeDelete}>
                  {t('profile.deleteKeep')}
                </button>
                <button className="danger-action" type="submit" disabled={isDeleting || !deletePassword}>
                  {isDeleting && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                  {isDeleting ? t('profile.deleting') : t('profile.deleteConfirm')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isLogoutOpen && (
        <div className="modal-backdrop">
          <div className="confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="logout-title" tabIndex={-1} ref={logoutDialogRef}>
            <p className="eyebrow">{t('profile.yourSession')}</p>
            <h2 id="logout-title">{t('profile.logOutQuestion')}</h2>
            <p>{t('profile.logOutBody')}</p>
            <div className="modal-actions">
              <button className="secondary-action" type="button" onClick={() => setIsLogoutOpen(false)}>
                {t('profile.staySignedIn')}
              </button>
              <button className="danger-action" type="button" onClick={confirmLogout}>
                {t('profile.logOut')}
              </button>
            </div>
          </div>
        </div>
      )}

      {isLeaveOpen && (
        <div className="modal-backdrop">
          <div className="confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="leave-title" tabIndex={-1} ref={leaveDialogRef}>
            <h2 id="leave-title">{t('profile.leaveTitle')}</h2>
            <p>{t('profile.leaveUnsaved')}</p>
            <div className="modal-actions">
              <button className="secondary-action" type="button" onClick={() => leaveBlocker.reset?.()}>
                {t('profile.keepEditing')}
              </button>
              <button className="danger-action" type="button" onClick={() => leaveBlocker.proceed?.()}>
                {t('profile.leaveWithoutSaving')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default Profile
