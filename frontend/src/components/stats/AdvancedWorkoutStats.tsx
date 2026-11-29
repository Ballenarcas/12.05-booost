import { Activity, ChevronDown, Crown, Flame, Gauge, TrendingDown, TrendingUp, Trophy } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import StatsProgressionChart, { type ProgressionDatum } from './StatsProgressionChart'
import {
  PREMIUM_UPDATED_EVENT,
  PremiumRequiredError,
  fetchAdvancedWorkoutStatistics,
  isPremiumActive,
} from '../../services/api'
import type {
  AdvancedWorkoutStatistics,
  ExerciseOneRepMax,
  WorkoutStatisticsRange,
} from '../../types/workout'
import { describeError } from '../../utils/errors.js'
import { formatCompactDuration, formatShortDay, formatVolumeKg } from '../../utils/workoutStatistics'
import { locale, useT, valueLabel } from '../../i18n'
import { usePageNavigate } from '../../utils/usePageNavigate'

interface AdvancedWorkoutStatsProps {
  userId: string
  range: WorkoutStatisticsRange
}

const SPARK_WIDTH = 64
const SPARK_HEIGHT = 28
// The 1RM list shows this many exercises until the user asks for all of them.
const ONE_RM_PREVIEW = 5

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

function totalsChange(current: number, previous: number): number | null {
  return previous > 0 ? Math.round(((current - previous) / previous) * 1000) / 10 : null
}

/** One exercise's sessions as a trend line; an empty slot keeps the rows aligned when there is no trend yet. */
function Sparkline({ points }: { points: ExerciseOneRepMax['history'] }) {
  if (points.length < 2) return <span className="adv-stats-spark" aria-hidden="true" />
  const values = points.map((point) => point.e1rm_kg)
  const min = Math.min(...values)
  const spread = Math.max(...values) - min || 1
  const coords = values.map((value, index) => ({
    x: (index / (values.length - 1)) * (SPARK_WIDTH - 6) + 3,
    y: SPARK_HEIGHT - 4 - ((value - min) / spread) * (SPARK_HEIGHT - 8),
  }))
  const last = coords[coords.length - 1]
  return (
    <svg className="adv-stats-spark" width={SPARK_WIDTH} height={SPARK_HEIGHT} viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`} aria-hidden="true">
      <polyline points={coords.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')} />
      <circle cx={last.x} cy={last.y} r={2.5} />
    </svg>
  )
}

/** A change against the previous period, or a neutral "New" when there is nothing to compare with. */
function ChangeChip({ value, goodWhenNegative = false, text }: { value: number | null; goodWhenNegative?: boolean; text?: string }) {
  const t = useT()
  if (value === null) return <span className="adv-stats-chip is-new">{t('advStats.noPrevious')}</span>
  const good = goodWhenNegative ? value < 0 : value > 0
  const tone = value === 0 ? 'is-flat' : good ? 'is-up' : 'is-down'
  const Icon = good ? TrendingUp : TrendingDown
  return (
    <span className={`adv-stats-chip ${tone}`}>
      {value !== 0 && <Icon size={12} aria-hidden="true" />}
      {text ?? formatSignedPct(value)}
    </span>
  )
}

interface CardHeadingProps {
  id: string
  icon: ReactNode
  title: string
  hint: string
  warn?: boolean
}

function CardHeading({ id, icon, title, hint, warn = false }: CardHeadingProps) {
  return (
    <div className="adv-stats-card-head">
      <span className={`adv-stats-card-icon${warn ? ' is-warn' : ''}`} aria-hidden="true">{icon}</span>
      <div>
        <h3 id={id}>{title}</h3>
        <p>{hint}</p>
      </div>
    </div>
  )
}

function AdvancedStatsGate() {
  const t = useT()
  const navigate = usePageNavigate()
  const items = [
    { icon: <Trophy size={16} />, label: t('advStats.oneRmTitle') },
    { icon: <Gauge size={16} />, label: t('advStats.plateauTitle') },
    { icon: <Flame size={16} />, label: t('advStats.hardSetsTitle') },
    { icon: <Activity size={16} />, label: t('advStats.cardioTitle') },
  ]
  return (
    <section className="hifi-card adv-stats-gate" aria-labelledby="adv-stats-gate-title">
      <h3 id="adv-stats-gate-title">{t('advStats.lockedTitle')}</h3>
      <ul className="adv-stats-gate-list">
        {items.map((item) => (
          <li key={item.label}>
            <span className="adv-stats-card-icon" aria-hidden="true">{item.icon}</span>
            {item.label}
          </li>
        ))}
      </ul>
      <button
        className="primary-button adv-stats-gate-cta"
        type="button"
        onClick={() => navigate('/premium', { state: { from: '/statistics' } })}
      >
        <Crown size={16} aria-hidden="true" />
        {t('advStats.unlock')}
      </button>
    </section>
  )
}

function AdvancedStatsSkeleton() {
  const t = useT()
  return (
    <div className="adv-stats-grid">
      <p className="visually-hidden" role="status">{t('advStats.loading')}</p>
      {[0, 1].map((card) => (
        <div className="hifi-card adv-stats-card adv-stats-skeleton" key={card} aria-hidden="true">
          <span className="adv-stats-skeleton-line is-title" />
          <span className="adv-stats-skeleton-line" />
          <span className="adv-stats-skeleton-line" />
          <span className="adv-stats-skeleton-line is-short" />
        </div>
      ))}
    </div>
  )
}

function OneRepMaxCard({ items }: { items: ExerciseOneRepMax[] }) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const shown = expanded ? items : items.slice(0, ONE_RM_PREVIEW)
  return (
    <section className="hifi-card adv-stats-card" aria-labelledby="adv-1rm-title">
      <CardHeading id="adv-1rm-title" icon={<Trophy size={16} />} title={t('advStats.oneRmTitle')} hint={t('advStats.oneRmHint')} />
      {items.length === 0 ? (
        <p className="adv-stats-empty">{t('advStats.oneRmEmpty')}</p>
      ) : (
        <>
          <ul className="adv-stats-list" id="adv-1rm-list">
            {shown.map((item) => (
              <li className="adv-stats-row has-spark" key={item.exercise_id}>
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
                  <strong>{formatNumber(item.current_e1rm_kg)}<small>kg</small></strong>
                  <ChangeChip value={item.change_pct} />
                </div>
              </li>
            ))}
          </ul>
          {items.length > ONE_RM_PREVIEW && (
            <button
              type="button"
              className="adv-stats-more"
              aria-expanded={expanded}
              aria-controls="adv-1rm-list"
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? t('advStats.showLess') : t('advStats.showAll', { count: items.length })}
              <ChevronDown size={16} aria-hidden="true" />
            </button>
          )}
        </>
      )}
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
  const { current, previous } = data.cardio
  const cardioTiles = [
    { label: t('advStats.sessions'), value: String(current.sessions), change: totalsChange(current.sessions, previous.sessions) },
    { label: t('stats.time'), value: formatCompactDuration(current.duration_seconds), change: totalsChange(current.duration_seconds, previous.duration_seconds) },
    {
      label: t('advStats.distance'),
      value: `${formatNumber(current.distance_km)} km`,
      change: current.distance_km > 0 ? totalsChange(current.distance_km, previous.distance_km) : null,
    },
  ]

  return (
    <div className="adv-stats-grid">
      <OneRepMaxCard items={data.one_rep_maxes} />

      <section className="hifi-card adv-stats-card" aria-labelledby="adv-plateau-title">
        <CardHeading
          id="adv-plateau-title"
          icon={<Gauge size={16} />}
          warn={data.plateaus.length > 0}
          title={t('advStats.plateauTitle')}
          hint={t('advStats.plateauHint', { weeks: Math.round(data.plateau_window_days / 7) })}
        />
        {data.plateaus.length === 0 ? (
          <p className="adv-stats-empty">{t('advStats.plateauEmpty')}</p>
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
                        date: formatShortDay(item.last_improvement_date),
                      })}
                    </span>
                  </div>
                  <div className="adv-stats-row-value">
                    <strong>{formatNumber(item.best_e1rm_kg)}<small>kg</small></strong>
                    <span className="adv-stats-chip is-warn">
                      {t('advStats.plateauDays', { count: item.days_since_improvement })}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            <p className="adv-stats-note">{t('advStats.plateauNote')}</p>
          </>
        )}
      </section>

      <section className="hifi-card adv-stats-card" aria-labelledby="adv-hard-sets-title">
        <CardHeading
          id="adv-hard-sets-title"
          icon={<Flame size={16} />}
          title={t('advStats.hardSetsTitle')}
          hint={t('advStats.hardSetsHint', { weeks: formatNumber(data.weeks_in_range) })}
        />
        {data.hard_sets.length === 0 ? (
          <p className="adv-stats-empty">{t('advStats.hardSetsEmpty')}</p>
        ) : (
          <ul className="adv-stats-bars">
            {data.hard_sets.map((item) => (
              <li key={item.muscle_group}>
                <div className="adv-stats-bar-label">
                  <span>{valueLabel(t, 'muscle', item.muscle_group)}</span>
                  <span className="adv-stats-bar-value">
                    <strong>{t('advStats.perWeek', { value: formatNumber(item.weekly_average) })}</strong>
                    <span>{t('advStats.hardSetsTotal', { count: item.total_sets })}</span>
                  </span>
                </div>
                <span className="adv-stats-bar" aria-hidden="true">
                  <span style={{ width: `${maxHardSets > 0 ? Math.max(4, (item.weekly_average / maxHardSets) * 100) : 0}%` }} />
                </span>
              </li>
            ))}
          </ul>
        )}
        {data.hard_sets.length > 0 && (
          <p className="adv-stats-note">{t('advStats.hardSetsNote', { rpe: formatNumber(data.hard_set_min_rpe) })}</p>
        )}
      </section>

      <section className="hifi-card adv-stats-card" aria-labelledby="adv-cardio-title">
        <CardHeading id="adv-cardio-title" icon={<Activity size={16} />} title={t('advStats.cardioTitle')} hint={t('advStats.cardioHint')} />
        {current.sessions === 0 ? (
          <p className="adv-stats-empty">{t('advStats.cardioEmpty')}</p>
        ) : (
          <>
            <div className="adv-stats-tiles">
              {cardioTiles.map((tile) => (
                <div className="adv-stats-tile" key={tile.label}>
                  <span className="adv-stats-tile-label">{tile.label}</span>
                  <strong className="adv-stats-tile-value">{tile.value}</strong>
                  <ChangeChip value={tile.change} />
                </div>
              ))}
            </div>
            <div className="adv-stats-chart">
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
            </div>
            <ul className="adv-stats-list">
              {data.cardio.exercises.map((item) => {
                const pace = item.pace_seconds_per_km
                const paceChange = pace !== null && item.previous_pace_seconds_per_km !== null
                  ? Math.round(pace - item.previous_pace_seconds_per_km)
                  : null
                // Without a pace the time is the headline value, so it is not repeated underneath.
                const details = [
                  t(item.sessions === 1 ? 'advStats.sessionOne' : 'advStats.sessionMany', { count: item.sessions }),
                  pace !== null ? formatCompactDuration(item.duration_seconds) : null,
                  item.distance_km > 0 ? `${formatNumber(item.distance_km)} km` : null,
                ].filter(Boolean)
                return (
                  <li className="adv-stats-row" key={item.exercise_id}>
                    <div className="adv-stats-row-main">
                      <span className="adv-stats-row-name">{item.name}</span>
                      <span className="adv-stats-row-sub">{details.join(' · ')}</span>
                    </div>
                    <div className="adv-stats-row-value">
                      {pace !== null ? (
                        <>
                          <strong>{formatPace(pace)}<small>/km</small></strong>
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
      <div className="adv-stats-head">
        <h2 className="stats-section-heading" id="adv-stats-title">
          {t('advStats.heading1')}
          <br />
          {t('advStats.heading2')}
        </h2>
        <span className="adv-stats-badge">
          <Crown size={13} aria-hidden="true" />
          {t('advStats.premiumTag')}
        </span>
      </div>

      {!isPremium ? (
        <AdvancedStatsGate />
      ) : data ? (
        <>
          {errorCard}
          <AdvancedStatsContent data={data} />
        </>
      ) : (
        errorCard || <AdvancedStatsSkeleton />
      )}
    </section>
  )
}
