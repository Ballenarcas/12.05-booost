import { Activity, Crown, Flame, Gauge, TrendingDown, TrendingUp, Trophy } from 'lucide-react'
import { useEffect, useState } from 'react'
import StatsProgressionChart, { type ProgressionDatum } from './StatsProgressionChart'
import {
  PREMIUM_UPDATED_EVENT,
  PremiumRequiredError,
  fetchAdvancedWorkoutStatistics,
  isPremiumActive,
} from '../../services/api'
import type {
  AdvancedWorkoutStatistics,
  CardioPeriodTotals,
  ExerciseOneRepMax,
  WorkoutStatisticsRange,
} from '../../types/workout'
import { describeError } from '../../utils/errors.js'
import { formatCompactDuration, formatFatigueDay, formatVolumeKg } from '../../utils/workoutStatistics'
import { locale, useT, valueLabel } from '../../i18n'
import { usePageNavigate } from '../../utils/usePageNavigate'

interface AdvancedWorkoutStatsProps {
  userId: string
  range: WorkoutStatisticsRange
}

const SPARK_WIDTH = 76
const SPARK_HEIGHT = 26

function formatNumber(value: number, digits = 1): string {
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: digits }).format(value)
}

function formatPace(secondsPerKm: number): string {
  const total = Math.round(secondsPerKm)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function formatSignedPct(value: number): string {
  return `${value > 0 ? '+' : ''}${formatNumber(value)}%`
}

function Sparkline({ points }: { points: ExerciseOneRepMax['history'] }) {
  if (points.length < 2) return null
  const values = points.map((point) => point.e1rm_kg)
  const min = Math.min(...values)
  const spread = Math.max(...values) - min || 1
  const coords = values.map((value, index) => {
    const x = (index / (values.length - 1)) * (SPARK_WIDTH - 4) + 2
    const y = SPARK_HEIGHT - 3 - ((value - min) / spread) * (SPARK_HEIGHT - 6)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  return (
    <svg className="adv-stats-spark" width={SPARK_WIDTH} height={SPARK_HEIGHT} aria-hidden="true">
      <polyline points={coords.join(' ')} />
    </svg>
  )
}

function ChangeChip({ value, goodWhenNegative = false, text }: { value: number; goodWhenNegative?: boolean; text: string }) {
  const good = goodWhenNegative ? value < 0 : value > 0
  const tone = value === 0 ? 'is-flat' : good ? 'is-up' : 'is-down'
  const Icon = good ? TrendingUp : TrendingDown
  return (
    <span className={`adv-stats-chip ${tone}`}>
      {value !== 0 && <Icon size={12} aria-hidden="true" />}
      {text}
    </span>
  )
}

function totalsChange(current: number, previous: number): number | null {
  return previous > 0 ? Math.round(((current - previous) / previous) * 1000) / 10 : null
}

function CardioTile({ label, value, change }: { label: string; value: string; change: number | null }) {
  const t = useT()
  return (
    <div className="adv-stats-tile">
      <span className="adv-stats-tile-label">{label}</span>
      <strong className="adv-stats-tile-value">{value}</strong>
      {change !== null ? (
        <ChangeChip value={change} text={formatSignedPct(change)} />
      ) : (
        <span className="adv-stats-tile-note">{t('advStats.noPrevious')}</span>
      )}
    </div>
  )
}

function AdvancedStatsGate() {
  const t = useT()
  const navigate = usePageNavigate()
  return (
    <section className="hifi-card adv-stats-gate" aria-labelledby="adv-stats-gate-title">
      <span className="adv-stats-badge">
        <Crown size={14} aria-hidden="true" />
        <span>{t('advStats.premiumTag')}</span>
      </span>
      <h3 id="adv-stats-gate-title">{t('advStats.lockedTitle')}</h3>
      <ul className="adv-stats-gate-list">
        <li><Trophy size={15} aria-hidden="true" /> {t('advStats.oneRmTitle')}</li>
        <li><Gauge size={15} aria-hidden="true" /> {t('advStats.plateauTitle')}</li>
        <li><Flame size={15} aria-hidden="true" /> {t('advStats.hardSetsTitle')}</li>
        <li><Activity size={15} aria-hidden="true" /> {t('advStats.cardioTitle')}</li>
      </ul>
      <button
        className="primary-button"
        type="button"
        onClick={() => navigate('/premium', { state: { from: '/statistics' } })}
      >
        {t('advStats.unlock')}
      </button>
    </section>
  )
}

function AdvancedStatsContent({ data }: { data: AdvancedWorkoutStatistics }) {
  const t = useT()
  const maxHardSets = Math.max(0, ...data.hard_sets.map((item) => item.weekly_average))
  const cardioPoints: ProgressionDatum[] = data.cardio.points.map((point) => ({
    date: point.date,
    value: Math.round(point.duration_seconds / 6) / 10,
  }))
  const current: CardioPeriodTotals = data.cardio.current
  const previous: CardioPeriodTotals = data.cardio.previous

  return (
    <div className="adv-stats-grid">
      <section className="hifi-card adv-stats-card" aria-labelledby="adv-1rm-title">
        <div className="stats-panel-heading">
          <div>
            <h3 id="adv-1rm-title"><Trophy size={17} aria-hidden="true" /> {t('advStats.oneRmTitle')}</h3>
            <p>{t('advStats.oneRmHint')}</p>
          </div>
        </div>
        {data.one_rep_maxes.length === 0 ? (
          <p className="stats-breakdown-empty">{t('advStats.oneRmEmpty')}</p>
        ) : (
          <ul className="adv-stats-list">
            {data.one_rep_maxes.map((item) => (
              <li className="adv-stats-row" key={item.exercise_id}>
                <div className="adv-stats-row-main">
                  <span className="adv-stats-row-name">{item.name}</span>
                  <span className="adv-stats-row-sub">
                    {t('advStats.bestSet', { weight: formatVolumeKg(item.best_weight_kg), reps: item.best_reps })}
                    {' · '}
                    {t(item.sessions === 1 ? 'advStats.sessionOne' : 'advStats.sessionMany', { count: item.sessions })}
                  </span>
                </div>
                <Sparkline points={item.history} />
                <div className="adv-stats-row-value">
                  <strong>{formatNumber(item.current_e1rm_kg)} kg</strong>
                  {item.change_pct !== null ? (
                    <ChangeChip value={item.change_pct} text={formatSignedPct(item.change_pct)} />
                  ) : (
                    <span className="adv-stats-tile-note">{t('advStats.noPrevious')}</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="hifi-card adv-stats-card" aria-labelledby="adv-plateau-title">
        <div className="stats-panel-heading">
          <div>
            <h3 id="adv-plateau-title"><Gauge size={17} aria-hidden="true" /> {t('advStats.plateauTitle')}</h3>
            <p>{t('advStats.plateauHint', { weeks: Math.round(data.plateau_window_days / 7) })}</p>
          </div>
        </div>
        {data.plateaus.length === 0 ? (
          <p className="stats-breakdown-empty">{t('advStats.plateauEmpty')}</p>
        ) : (
          <>
            <ul className="adv-stats-list">
              {data.plateaus.map((item) => (
                <li className="adv-stats-row" key={item.exercise_id}>
                  <div className="adv-stats-row-main">
                    <span className="adv-stats-row-name">{item.name}</span>
                    <span className="adv-stats-row-sub">
                      {t('advStats.plateauSince', {
                        count: item.sessions_since_improvement,
                        date: formatFatigueDay(item.last_improvement_date),
                      })}
                    </span>
                  </div>
                  <div className="adv-stats-row-value">
                    <strong>{formatNumber(item.best_e1rm_kg)} kg</strong>
                    <span className="adv-stats-tile-note">
                      {t('advStats.plateauLatest', { kg: formatNumber(item.last_e1rm_kg) })}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            <p className="stats-classification-note">{t('advStats.plateauNote')}</p>
          </>
        )}
      </section>

      <section className="hifi-card adv-stats-card" aria-labelledby="adv-hard-sets-title">
        <div className="stats-panel-heading">
          <div>
            <h3 id="adv-hard-sets-title"><Flame size={17} aria-hidden="true" /> {t('advStats.hardSetsTitle')}</h3>
            <p>{t('advStats.hardSetsHint', { weeks: formatNumber(data.weeks_in_range) })}</p>
          </div>
        </div>
        {data.hard_sets.length === 0 ? (
          <p className="stats-breakdown-empty">{t('advStats.hardSetsEmpty')}</p>
        ) : (
          <ul className="adv-stats-bars">
            {data.hard_sets.map((item) => (
              <li key={item.muscle_group}>
                <div className="adv-stats-bar-label">
                  <span>{valueLabel(t, 'muscle', item.muscle_group)}</span>
                  <span className="adv-stats-bar-value">
                    {t('advStats.perWeek', { value: formatNumber(item.weekly_average) })}
                  </span>
                </div>
                <span className="hifi-bar" aria-hidden="true">
                  <span style={{ width: `${maxHardSets > 0 ? (item.weekly_average / maxHardSets) * 100 : 0}%` }} />
                </span>
                <span className="visually-hidden">
                  {t('advStats.hardSetsTotal', { count: item.total_sets })}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="stats-classification-note">
          {t('advStats.hardSetsNote', { rpe: formatNumber(data.hard_set_min_rpe) })}
        </p>
      </section>

      <section className="hifi-card adv-stats-card" aria-labelledby="adv-cardio-title">
        <div className="stats-panel-heading">
          <div>
            <h3 id="adv-cardio-title"><Activity size={17} aria-hidden="true" /> {t('advStats.cardioTitle')}</h3>
            <p>{t('advStats.cardioHint')}</p>
          </div>
        </div>
        {current.sessions === 0 ? (
          <p className="stats-breakdown-empty">{t('advStats.cardioEmpty')}</p>
        ) : (
          <>
            <div className="adv-stats-tiles">
              <CardioTile
                label={t('advStats.sessions')}
                value={String(current.sessions)}
                change={totalsChange(current.sessions, previous.sessions)}
              />
              <CardioTile
                label={t('stats.time')}
                value={formatCompactDuration(current.duration_seconds)}
                change={totalsChange(current.duration_seconds, previous.duration_seconds)}
              />
              <CardioTile
                label={t('advStats.distance')}
                value={`${formatNumber(current.distance_km)} km`}
                change={current.distance_km > 0 ? totalsChange(current.distance_km, previous.distance_km) : null}
              />
            </div>
            <StatsProgressionChart
              key={`cardio-${data.range}`}
              points={cardioPoints}
              granularity={data.progression_granularity}
              range={data.range}
              unit="min"
              ariaLabel={t('advStats.cardioAria', { count: cardioPoints.length })}
              emptyTitle={t('advStats.cardioEmpty')}
              emptyHint={t('advStats.cardioHint')}
            />
            <ul className="adv-stats-list">
              {data.cardio.exercises.map((item) => {
                const paceChange = item.pace_seconds_per_km !== null && item.previous_pace_seconds_per_km !== null
                  ? Math.round(item.pace_seconds_per_km - item.previous_pace_seconds_per_km)
                  : null
                return (
                  <li className="adv-stats-row" key={item.exercise_id}>
                    <div className="adv-stats-row-main">
                      <span className="adv-stats-row-name">{item.name}</span>
                      <span className="adv-stats-row-sub">
                        {t(item.sessions === 1 ? 'advStats.sessionOne' : 'advStats.sessionMany', { count: item.sessions })}
                        {' · '}
                        {formatCompactDuration(item.duration_seconds)}
                        {item.distance_km > 0 ? ` · ${formatNumber(item.distance_km)} km` : ''}
                      </span>
                    </div>
                    <div className="adv-stats-row-value">
                      {item.pace_seconds_per_km !== null ? (
                        <>
                          <strong>{t('advStats.pace', { pace: formatPace(item.pace_seconds_per_km) })}</strong>
                          {paceChange !== null && (
                            <ChangeChip
                              value={paceChange}
                              goodWhenNegative
                              text={paceChange === 0
                                ? t('advStats.paceSame')
                                : t(paceChange < 0 ? 'advStats.paceFaster' : 'advStats.paceSlower', { seconds: Math.abs(paceChange) })}
                            />
                          )}
                        </>
                      ) : (
                        <strong>{formatCompactDuration(item.duration_seconds)}</strong>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </section>
    </div>
  )
}

export default function AdvancedWorkoutStats({ userId, range }: AdvancedWorkoutStatsProps) {
  const t = useT()
  const [isPremium, setIsPremium] = useState(() => isPremiumActive())
  const [data, setData] = useState<AdvancedWorkoutStatistics | null>(null)
  // The request each answer belongs to, so loading and errors follow the range shown.
  const [settled, setSettled] = useState<{ key: string; error: string | null } | null>(null)
  const [retryToken, setRetryToken] = useState(0)
  const requestKey = `${userId}:${range}:${retryToken}`
  const loading = isPremium && settled?.key !== requestKey
  const error = settled?.key === requestKey ? settled.error : null

  useEffect(() => {
    const syncPremium = () => setIsPremium(isPremiumActive())
    window.addEventListener(PREMIUM_UPDATED_EVENT, syncPremium)
    window.addEventListener('storage', syncPremium)
    return () => {
      window.removeEventListener(PREMIUM_UPDATED_EVENT, syncPremium)
      window.removeEventListener('storage', syncPremium)
    }
  }, [])

  useEffect(() => {
    if (!isPremium) return
    const controller = new AbortController()
    fetchAdvancedWorkoutStatistics(userId, range, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setData(result)
        setSettled({ key: requestKey, error: null })
      })
      .catch((requestError: unknown) => {
        if (controller.signal.aborted) return
        if (requestError instanceof PremiumRequiredError) {
          setIsPremium(false)
          return
        }
        setSettled({ key: requestKey, error: describeError(requestError, t('advStats.error')) })
      })
    return () => controller.abort()
  }, [isPremium, range, requestKey, userId, t])

  const errorCard = error && (
    <div className="card state-card stats-error-card" role="alert">
      <p>{error}</p>
      <button className="secondary-action" type="button" onClick={() => setRetryToken((value) => value + 1)}>
        {t('common.retry')}
      </button>
    </div>
  )

  return (
    <section className="adv-stats" aria-labelledby="adv-stats-title" aria-busy={loading}>
      <h2 className="stats-section-heading" id="adv-stats-title">
        {t('advStats.heading1')}
        <br />
        {t('advStats.heading2')}
      </h2>

      {!isPremium ? (
        <AdvancedStatsGate />
      ) : data ? (
        <>
          {errorCard}
          <AdvancedStatsContent data={data} />
        </>
      ) : (
        errorCard || <p className="hifi-muted adv-stats-loading" role="status">{t('advStats.loading')}</p>
      )}
    </section>
  )
}
