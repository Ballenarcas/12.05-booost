import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { locale, useT, valueLabel } from '../../i18n'
import type { WorkoutStatisticsMuscleRecency } from '../../types/workout'
import {
  INTERACTIVE_BODY_SLUGS,
  muscleHeatTier,
  resolveBodyGender,
  type BodyGender,
  type BodySide,
} from '../../utils/muscleBodyMap'
import { formatShortDay } from '../../utils/workoutStatistics'
import { FEMALE_BACK, FEMALE_FRONT } from './bodyMap/femalePaths'
import { MALE_BACK, MALE_FRONT } from './bodyMap/malePaths'
import { NEUTRAL_BACK, NEUTRAL_FRONT } from './bodyMap/neutralPaths'
import type { BodyPartShape, BodySilhouetteSpec } from './bodyMap/types'

interface MuscleRecencyBodyMapProps {
  muscles: WorkoutStatisticsMuscleRecency[]
  gender?: string | null
}

const SILHOUETTES: Record<BodyGender, Record<BodySide, BodySilhouetteSpec>> = {
  male: { front: MALE_FRONT, back: MALE_BACK },
  female: { front: FEMALE_FRONT, back: FEMALE_BACK },
  neutral: { front: NEUTRAL_FRONT, back: NEUTRAL_BACK },
}

const GENDER_BADGE_KEYS: Record<BodyGender, 'stats.silhouetteMale' | 'stats.silhouetteFemale' | 'stats.silhouetteNeutral'> = {
  male: 'stats.silhouetteMale',
  female: 'stats.silhouetteFemale',
  neutral: 'stats.silhouetteNeutral',
}

function collectPaths(part: BodyPartShape): string[] {
  return [
    ...(part.path.common ?? []),
    ...(part.path.left ?? []),
    ...(part.path.right ?? []),
  ]
}

function formatWeightedSets(value: number): string {
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(value)
}

export default function MuscleRecencyBodyMap({ muscles, gender }: MuscleRecencyBodyMapProps) {
  const t = useT()
  const [side, setSide] = useState<BodySide>('front')
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null)
  const bodyGender = resolveBodyGender(gender)
  const specs = SILHOUETTES[bodyGender]
  const svgRef = useRef<SVGSVGElement | null>(null)

  // The source art sits low in a tall box; crop the view to the drawn figure so it fills the stage.
  useLayoutEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const box = svg.getBBox()
    if (box.width === 0 || box.height === 0) return
    const pad = 8
    svg.setAttribute('viewBox', `${box.x - pad} ${box.y - pad} ${box.width + pad * 2} ${box.height + pad * 2}`)
  }, [bodyGender, side])

  const recencyBySlug = useMemo(() => {
    const map = new Map<string, WorkoutStatisticsMuscleRecency>()
    for (const item of muscles) {
      map.set(item.muscle, item)
    }
    return map
  }, [muscles])

  const quickMuscles = useMemo(() => muscles.slice(0, 6), [muscles])
  const selectedEntry = selectedSlug ? recencyBySlug.get(selectedSlug) : undefined

  const recencyLabel = (entry?: WorkoutStatisticsMuscleRecency): string => {
    if (!entry) return t('stats.muscleMapNotTrained')
    if (entry.days_since_trained === 0) return t('common.today')
    if (entry.days_since_trained === 1) return t('common.yesterday')
    return t('stats.muscleMapDaysAgo', { days: entry.days_since_trained })
  }

  const toggleSlug = (slug: string) => {
    navigator.vibrate?.(8)
    const isDeselecting = selectedSlug === slug
    setSelectedSlug(isDeselecting ? null : slug)
    if (!isDeselecting) {
      const onCurrentSide = specs[side].parts.some((part) => part.slug === slug)
      if (!onCurrentSide) {
        const otherSide: BodySide = side === 'front' ? 'back' : 'front'
        if (specs[otherSide].parts.some((part) => part.slug === slug)) {
          setSide(otherSide)
        }
      }
    }
  }

  const handleGroupKeyDown = (event: KeyboardEvent<SVGGElement>, slug: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      toggleSlug(slug)
    }
  }

  const handleStageBackgroundClick = (event: MouseEvent<SVGSVGElement>) => {
    if (!(event.target as Element).closest('[data-muscle-slug]')) {
      setSelectedSlug(null)
    }
  }

  const renderFigure = (activeSide: BodySide) => {
    const spec = specs[activeSide]
    const sideLabel = t(activeSide === 'front' ? 'stats.muscleMapFront' : 'stats.muscleMapBack')
    return (
      <figure className="stats-muscle-map-figure">
        <svg
          ref={svgRef}
          className="stats-muscle-map-svg"
          viewBox={spec.viewBox}
          preserveAspectRatio="xMidYMid meet"
          role="group"
          aria-label={sideLabel}
          onClick={handleStageBackgroundClick}
        >
          {/* One flat body underneath; muscles sit on it, separated by thin gaps. */}
          <path className="stats-muscle-map-body" d={spec.outlinePath} pointerEvents="none" />
          {spec.parts.map((part) => {
            const paths = collectPaths(part)
            if (paths.length === 0) return null
            const isInteractive = INTERACTIVE_BODY_SLUGS.has(part.slug)
            // Hair is drawn detail, not data: the head stays a plain shape.
            if (part.slug === 'hair') return null
            if (!isInteractive) {
              return (
                <g
                  key={`${activeSide}-${part.slug}`}
                  className="stats-muscle-map-neutral"
                  pointerEvents="none"
                  aria-hidden="true"
                >
                  {paths.map((d, idx) => (
                    <path key={idx} d={d} />
                  ))}
                </g>
              )
            }

            const entry = recencyBySlug.get(part.slug)
            const tier = muscleHeatTier(entry?.intensity ?? 0)
            const isSelected = selectedSlug === part.slug
            const muscleName = valueLabel(t, 'muscle', part.slug)
            const ariaText = `${muscleName}: ${recencyLabel(entry)}`

            return (
              <g
                key={`${activeSide}-${part.slug}`}
                className="stats-muscle-map-group"
                data-muscle-slug={part.slug}
                data-tier={tier}
                data-role={entry?.role}
                data-selected={isSelected || undefined}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={ariaText}
                onClick={(event) => {
                  event.stopPropagation()
                  toggleSlug(part.slug)
                }}
                onKeyDown={(event) => handleGroupKeyDown(event, part.slug)}
              >
                {paths.map((d, idx) => (
                  <path key={idx} d={d} />
                ))}
              </g>
            )
          })}
        </svg>
      </figure>
    )
  }

  return (
    <article
      className="hifi-card stats-muscle-map-card"
      data-selected={selectedSlug !== null || undefined}
    >
      <div className="stats-panel-heading">
        <div>
          <h3 className="stats-muscle-map-title">{t('stats.muscleMapCardTitle')}</h3>
          <p>{t('stats.muscleMapHint')}</p>
        </div>
        <span className="stats-muscle-map-silhouette-badge">
          {t(GENDER_BADGE_KEYS[bodyGender])}
        </span>
      </div>

      <div className="stats-muscle-map-side-wrap">
        <div className="stats-muscle-map-side-switch" role="group" aria-label={t('stats.muscleMapCardTitle')}>
          {(['front', 'back'] as const).map((option) => (
            <button
              key={option}
              type="button"
              className="stats-muscle-map-side-btn"
              aria-pressed={side === option}
              onClick={() => setSide(option)}
            >
              {t(option === 'front' ? 'stats.muscleMapFront' : 'stats.muscleMapBack')}
            </button>
          ))}
        </div>
      </div>

      <div className="stats-muscle-map-stage">
        {renderFigure(side)}
      </div>

      {selectedSlug ? (
        <div className="stats-muscle-map-detail" role="region" aria-live="polite">
          <div className="stats-muscle-map-detail-top">
            <div className="stats-muscle-map-detail-heading">
              <span
                className="stats-muscle-map-swatch"
                data-tier={muscleHeatTier(selectedEntry?.intensity ?? 0)}
                aria-hidden="true"
              />
              <strong className="stats-muscle-map-detail-name">{valueLabel(t, 'muscle', selectedSlug)}</strong>
              {selectedEntry && (
                <span className={`stats-muscle-map-role is-${selectedEntry.role}`}>
                  {t(selectedEntry.role === 'primary' ? 'stats.muscleMapPrimary' : 'stats.muscleMapSecondary')}
                </span>
              )}
            </div>
            <span className="stats-muscle-map-recency-badge">
              {recencyLabel(selectedEntry)}
            </span>
          </div>

          {selectedEntry ? (
            <div className="stats-muscle-map-detail-meta">
              <span>
                {selectedEntry.last_workout_name
                  ? `${selectedEntry.last_workout_name} · ${formatShortDay(selectedEntry.last_trained_date)}`
                  : formatShortDay(selectedEntry.last_trained_date)}
              </span>
              <span>
                {t('stats.muscleMapEffectiveSets', {
                  count: formatWeightedSets(selectedEntry.weighted_sets),
                })}
              </span>
              {selectedEntry.last_primary_date && selectedEntry.last_secondary_date && (
                <span className="stats-muscle-map-split-dates">
                  {t('stats.muscleMapSplitDates', {
                    primary: formatShortDay(selectedEntry.last_primary_date),
                    secondary: formatShortDay(selectedEntry.last_secondary_date),
                  })}
                </span>
              )}
            </div>
          ) : (
            <p className="stats-muscle-map-detail-empty">{t('stats.muscleMapRestedHint')}</p>
          )}
        </div>
      ) : (
        <div className="stats-muscle-map-chips-wrap">
          {quickMuscles.length > 0 ? (
            <ul className="stats-muscle-map-chips" aria-label={t('stats.muscleMapRecentAria')}>
              {quickMuscles.map((item) => {
                const tier = muscleHeatTier(item.intensity)
                return (
                  <li key={item.muscle}>
                    <button
                      type="button"
                      className="stats-muscle-map-chip"
                      onClick={() => toggleSlug(item.muscle)}
                    >
                      <span className="stats-muscle-map-swatch" data-tier={tier} aria-hidden="true" />
                      <span>{valueLabel(t, 'muscle', item.muscle)}</span>
                      <small>{recencyLabel(item)}</small>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="stats-muscle-map-empty">{t('stats.muscleMapEmpty')}</p>
          )}
        </div>
      )}

      <div className="stats-muscle-map-legend" aria-label={t('stats.muscleMapLegendAria')}>
        <span className="stats-muscle-map-legend-item">
          <i className="stats-muscle-map-swatch" data-tier={4} aria-hidden="true" />
          {t('common.today')}
        </span>
        <span className="stats-muscle-map-legend-item">
          <i className="stats-muscle-map-swatch" data-tier={3} aria-hidden="true" />
          {t('stats.muscleMapLegendMid')}
        </span>
        <span className="stats-muscle-map-legend-item">
          <i className="stats-muscle-map-swatch" data-tier={2} aria-hidden="true" />
          {t('stats.muscleMapLegendLow')}
        </span>
        <span className="stats-muscle-map-legend-item">
          <i className="stats-muscle-map-swatch" data-tier={1} aria-hidden="true" />
          {t('stats.muscleMapLegendOld')}
        </span>
        <span className="stats-muscle-map-legend-item">
          <i className="stats-muscle-map-swatch" data-tier={0} aria-hidden="true" />
          {t('stats.muscleMapLegendRested')}
        </span>
      </div>
    </article>
  )
}
