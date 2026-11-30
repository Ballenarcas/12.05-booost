import { Crown, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  deleteBodyMeasurement,
  fetchBodyMeasurements,
  getCurrentUser,
  getSavedBodyMeasurements,
  isPremiumActive,
  saveBodyMeasurement,
} from '../services/api'
import {
  COMPOSITION_FIELDS,
  MEASUREMENT_LIMITS,
  TAPE_FIELDS,
  type BodyMeasurement,
  type BodyMeasurementSave,
  type MeasurementField,
  type TapeField,
} from '../types/body'
import {
  dateFromKey,
  displayUnit,
  filledCount,
  fromDisplayValue,
  latestReading,
  localDateKey,
  parseDecimal,
  roundTenth,
  toDisplayValue,
  type FieldReading,
  type LengthUnit,
} from '../utils/bodyMeasurements'
import { describeError } from '../utils/errors.js'
import { useDialogBehavior } from '../utils/useDialogBehavior'
import { usePageNavigate } from '../utils/usePageNavigate'
import backIcon from '../assets/scan/back.svg'
import { locale, useT, type MessageKey } from '../i18n'

const UNIT_KEY = 'booost_body_unit'
const MAX_BACKDATE_DAYS = 365 * 5
const WEIGHT_TREND_SIZE = 8

const TAPE_LABELS: Record<TapeField, MessageKey> = {
  chest_cm: 'tape.chest',
  shoulders_cm: 'tape.shoulders',
  waist_cm: 'tape.waist',
  hips_cm: 'tape.hips',
  arm_left_cm: 'tape.left-arm',
  arm_right_cm: 'tape.right-arm',
  thigh_left_cm: 'tape.left-thigh',
  thigh_right_cm: 'tape.right-thigh',
  calf_cm: 'tape.calves',
}

const COMPOSITION_LABELS: Record<(typeof COMPOSITION_FIELDS)[number], MessageKey> = {
  weight_kg: 'body.weightLabel',
  body_fat_pct: 'body.fatLabel',
  muscle_mass_pct: 'body.muscleLabel',
}

// Less waist and hips is the usual goal; for the other lengths and muscle, more is progress.
const LOWER_IS_BETTER = new Set<MeasurementField>(['waist_cm', 'hips_cm', 'body_fat_pct'])

function readUnit(): LengthUnit {
  try {
    return localStorage.getItem(UNIT_KEY) === 'in' ? 'in' : 'cm'
  } catch {
    return 'cm'
  }
}

function isLength(field: MeasurementField): field is TapeField {
  return field.endsWith('_cm')
}

const ALL_FIELDS = [...COMPOSITION_FIELDS, ...TAPE_FIELDS] as const

type Draft = Record<MeasurementField, string>

function emptyDraft(): Draft {
  return Object.fromEntries([...COMPOSITION_FIELDS, ...TAPE_FIELDS].map((field) => [field, ''])) as Draft
}

/** A stored value as the user would type it: in the chosen unit, with the language's decimal mark. */
function inputText(name: MeasurementField, value: number, unit: LengthUnit): string {
  const shown = String(roundTenth(toDisplayValue(name, value, unit)))
  return locale().startsWith('es') ? shown.replace('.', ',') : shown
}

/**
 * The form for one day: that day's check-in when there is one. A new day starts from what was known
 * on that day: the latest value of each measurement up to it, and the profile weight when the day is
 * not older than any check-in (a backdated day keeps the weight it had then).
 */
function draftFor(entries: BodyMeasurement[], day: string, unit: LengthUnit, profileWeight: number | null): Draft {
  const entry = entries.find((item) => item.measured_on === day)
  const known = entries.filter((item) => item.measured_on <= day)
  const isNewest = known.length === entries.length
  const next = emptyDraft()
  for (const field of ALL_FIELDS) {
    const value = entry
      ? entry[field]
      : field === 'weight_kg' && isNewest && profileWeight !== null ? profileWeight : latestReading(known, field)?.value ?? null
    if (value !== null) next[field] = inputText(field, value, unit)
  }
  return next
}

export default function BodyMeasurements() {
  const t = useT()
  const user = getCurrentUser()
  const userId = user?.id ?? ''
  const isPremium = isPremiumActive(user)
  const navigate = usePageNavigate()
  const [unit, setUnitState] = useState<LengthUnit>(readUnit)
  const [entries, setEntries] = useState<BodyMeasurement[] | null>(() => (userId ? getSavedBodyMeasurements(userId) : null))
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [formOpen, setFormOpen] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [formDate, setFormDate] = useState(() => localDateKey())

  useEffect(() => {
    if (!userId || !isPremium) return
    let active = true
    fetchBodyMeasurements(userId)
      .then((data) => {
        if (!active) return
        setEntries(data)
        setLoadError(null)
      })
      .catch((error: unknown) => {
        if (active) setLoadError(describeError(error, t('body.errorLoad')))
      })
    return () => {
      active = false
    }
  }, [userId, isPremium, reloadKey, t])

  const setUnit = (next: LengthUnit) => {
    setUnitState(next)
    try {
      localStorage.setItem(UNIT_KEY, next)
    } catch {
      // The choice still applies for this visit.
    }
  }

  const number = (value: number, digits = 1) => value.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits })
  const unitLabel = (field: MeasurementField) => displayUnit(field, unit)
  const display = (field: MeasurementField, value: number) => toDisplayValue(field, value, unit)
  const formatChange = (field: MeasurementField, change: number) => {
    const shown = roundTenth(display(field, change))
    const sign = shown > 0 ? '+' : shown < 0 ? '−' : '±'
    return `${sign}${number(Math.abs(shown))} ${field === 'weight_kg' || isLength(field) ? unitLabel(field) : t('body.pointsUnit')}`
  }
  const changeClass = (field: MeasurementField, change: number | null) => {
    if (change === null || change === 0 || field === 'weight_kg') return 'measurements-tape-delta'
    const better = LOWER_IS_BETTER.has(field) ? change < 0 : change > 0
    return `measurements-tape-delta${better ? ' is-positive' : ''}`
  }
  const tapeSummary = (entry: BodyMeasurement) => {
    const count = filledCount(entry, TAPE_FIELDS)
    return count === 0 ? null : count === 1 ? t('body.tapeCountOne') : t('body.tapeCount', { count })
  }
  const formatDay = (key: string) => dateFromKey(key).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })

  const list = entries ?? []
  const readings = Object.fromEntries(
    [...COMPOSITION_FIELDS, ...TAPE_FIELDS].map((field) => [field, latestReading(list, field)]),
  ) as Record<MeasurementField, FieldReading | null>

  // The profile weight is the current one: the newest weigh-in sets it, and so does editing it in Profile.
  const profileWeight = typeof user?.weight === 'number' && user.weight > 0 ? user.weight : null
  const weightKg = profileWeight ?? readings.weight_kg?.value ?? null
  // The change since the previous weigh-in only describes the shown weight when it came from the newest one.
  const weightFromCheckin = readings.weight_kg !== null && weightKg !== null && roundTenth(weightKg) === readings.weight_kg.value
  const heightCm = typeof user?.height === 'number' && user.height > 0 ? user.height : null
  const bmi = weightKg && heightCm ? weightKg / ((heightCm / 100) ** 2) : null

  const weighIns = list.filter((entry) => entry.weight_kg !== null).slice(0, WEIGHT_TREND_SIZE)
  const weights = weighIns.map((entry) => entry.weight_kg as number)
  const minWeight = Math.min(...weights)
  const maxWeight = Math.max(...weights)

  const openForm = (date = localDateKey()) => {
    setFormDate(date)
    setFormOpen(true)
  }

  const remove = async (entry: BodyMeasurement) => {
    if (confirmingDelete !== entry.id) {
      setConfirmingDelete(entry.id)
      return
    }
    setDeletingId(entry.id)
    setListError(null)
    try {
      await deleteBodyMeasurement(userId, entry.id)
      setEntries((current) => (current ?? []).filter((item) => item.id !== entry.id))
      setConfirmingDelete(null)
    } catch (error) {
      setListError(describeError(error, t('body.errorDelete')))
    } finally {
      setDeletingId(null)
    }
  }

  const onSaved = (saved: BodyMeasurement) => {
    setEntries((current) => [saved, ...(current ?? []).filter((item) => item.measured_on !== saved.measured_on)]
      .sort((a, b) => b.measured_on.localeCompare(a.measured_on)))
    setFormOpen(false)
  }

  const isLoading = entries === null && !loadError

  if (!isPremium) {
    return (
      <div className="screen hifi-screen hifi-theme measurements-screen">
        <header className="friends-header">
          <button
            type="button"
            className="scan-back"
            aria-label={t('body.back')}
            onClick={() => navigate('/profile', { direction: 'back' })}
          >
            <img src={backIcon} alt="" width={36} height={37} />
          </button>
          <h1>{t('profile.bodyMeasurements')}</h1>
        </header>
        <div className="card" style={{ margin: '24px 16px', padding: '24px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px' }}>
          <div style={{ width: '48px', height: '48px', borderRadius: '50%', backgroundColor: 'rgba(21, 99, 166, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--primary)' }}>
            <Crown size={24} aria-hidden="true" />
          </div>
          <h2 style={{ margin: 0, fontSize: '20px' }}>{t('aw.upgrade')}</h2>
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '14px', lineHeight: 1.5 }}>{t('body.premiumBody')}</p>
          <div style={{ display: 'flex', flexDirection: 'column', width: '100%', gap: '10px', marginTop: '8px' }}>
            <button className="primary-button" type="button" onClick={() => navigate('/premium')}>{t('aw.upgrade')}</button>
            <button className="secondary-action" type="button" onClick={() => navigate('/profile', { direction: 'back' })}>{t('custom.goBack')}</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="screen hifi-screen hifi-theme measurements-screen" aria-busy={isLoading}>
      <header className="friends-header">
        <button
          type="button"
          className="scan-back"
          aria-label={t('body.back')}
          onClick={() => navigate('/profile', { direction: 'back' })}
        >
          <img src={backIcon} alt="" width={36} height={37} />
        </button>
        <h1>{t('profile.bodyMeasurements')}</h1>
        <div className="measurements-unit-toggle" role="group" aria-label={t('body.unit')}>
          <button type="button" aria-pressed={unit === 'cm'} aria-label={t('body.unitMetric')} onClick={() => setUnit('cm')}>kg·cm</button>
          <button type="button" aria-pressed={unit === 'in'} aria-label={t('body.unitImperial')} onClick={() => setUnit('in')}>lb·in</button>
        </div>
      </header>

      {loadError && !entries && (
        <div className="hifi-card" role="alert">
          <p className="hifi-muted">{loadError}</p>
          <button type="button" className="hifi-pill" onClick={() => { setLoadError(null); setReloadKey((key) => key + 1) }}>
            {t('common.retry')}
          </button>
        </div>
      )}

      <section className="hifi-section" aria-labelledby="comp-title">
        <div className="hifi-section-heading">
          <h2 className="hifi-section-title" id="comp-title">{t('body.composition')}</h2>
          <button type="button" className="hifi-pill measurements-log-button" onClick={() => openForm()} disabled={!userId}>
            <Plus size={16} aria-hidden="true" /> {t('body.logMeasurement')}
          </button>
        </div>

        <div className="profile-progress-grid">
          {COMPOSITION_FIELDS.map((field) => {
            const reading = field === 'weight_kg' && !weightFromCheckin ? null : readings[field]
            const value = field === 'weight_kg' ? weightKg : reading?.value ?? null
            return (
              <div className="profile-preview-card measurements-stat" key={field}>
                <span className="profile-stat-label">{t(COMPOSITION_LABELS[field])}</span>
                <p className="profile-stat-val">
                  {value !== null ? number(display(field, value)) : '–'}
                  {value !== null && <small>{unitLabel(field)}</small>}
                </p>
                {reading?.change != null && (
                  <span className={changeClass(field, reading.change)}>
                    {t('body.sinceLast', { value: formatChange(field, reading.change) })}
                  </span>
                )}
              </div>
            )
          })}
          <div className="profile-preview-card measurements-stat">
            <span className="profile-stat-label">{t('body.bmi')}</span>
            <p className="profile-stat-val">{bmi !== null ? number(bmi) : '–'}</p>
            {bmi === null && !heightCm && <span className="measurements-tape-delta">{t('body.bmiNeedsHeight')}</span>}
          </div>
        </div>
        <p className="hifi-caption measurements-note">{t('body.weightSyncNote')}</p>
      </section>

      {isLoading && <p className="hifi-muted" role="status">{t('common.loading')}</p>}

      {entries !== null && entries.length === 0 && (
        <div className="hifi-card">
          <p className="hifi-card-label">{t('body.emptyTitle')}</p>
          <p className="hifi-muted">{t('body.emptyBody')}</p>
        </div>
      )}

      {weighIns.length > 1 && (
        <section className="hifi-section" aria-labelledby="trend-title">
          <h2 className="hifi-section-title" id="trend-title">{t('body.weightTrend')}</h2>
          <div className="hifi-card">
            <ul className="measurements-trend-list">
              {weighIns.map((entry) => {
                const kg = entry.weight_kg as number
                // The lightest weigh-in still shows a sliver of bar, so every row reads as a value.
                const share = maxWeight === minWeight ? 1 : 0.15 + (0.85 * (kg - minWeight)) / (maxWeight - minWeight)
                return (
                  <li className="measurements-trend-row" key={entry.id}>
                    <span>{dateFromKey(entry.measured_on).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}</span>
                    <span className="measurements-trend-bars" aria-hidden="true">
                      <span className="hifi-bar"><span style={{ width: `${share * 100}%` }} /></span>
                    </span>
                    <span>{number(display('weight_kg', kg))} {unitLabel('weight_kg')}</span>
                  </li>
                )
              })}
            </ul>
          </div>
        </section>
      )}

      {list.length > 0 && (
        <section className="hifi-section" aria-labelledby="tape-title">
          <h2 className="hifi-section-title" id="tape-title">{t('body.tape')}</h2>
          <div className="hifi-card">
            <ul className="measurements-tape-list">
              {TAPE_FIELDS.map((field) => {
                const reading = readings[field]
                return (
                  <li className="measurements-tape-row" key={field}>
                    <span className="measurements-tape-name">{t(TAPE_LABELS[field])}</span>
                    <span className="measurements-tape-right">
                      <span className="measurements-tape-val">
                        {reading ? `${number(display(field, reading.value))} ${unit}` : '–'}
                      </span>
                      {reading?.change != null && (
                        <span className={changeClass(field, reading.change)}>{formatChange(field, reading.change)}</span>
                      )}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        </section>
      )}

      {list.length > 0 && (
        <section className="hifi-section" aria-labelledby="history-title">
          <h2 className="hifi-section-title" id="history-title">{t('body.history')}</h2>
          {listError && <p className="form-error" role="alert">{listError}</p>}
          <div className="hifi-card">
            <ul className="measurements-tape-list">
              {list.map((entry) => {
                const parts = [
                  entry.weight_kg !== null ? `${number(display('weight_kg', entry.weight_kg))} ${unitLabel('weight_kg')}` : null,
                  entry.body_fat_pct !== null ? t('body.fatShort', { value: number(entry.body_fat_pct) }) : null,
                  entry.muscle_mass_pct !== null ? t('body.muscleShort', { value: number(entry.muscle_mass_pct) }) : null,
                  tapeSummary(entry),
                ].filter(Boolean)
                const confirming = confirmingDelete === entry.id
                return (
                  <li className="measurements-tape-row measurements-history-row" key={entry.id}>
                    <span className="measurements-history-copy">
                      <span className="measurements-tape-name">{formatDay(entry.measured_on)}</span>
                      <span className="hifi-caption">{parts.join(' · ')}</span>
                    </span>
                    <span className="measurements-history-actions">
                      <button type="button" className="icon-button ghost" aria-label={t('body.editEntry', { date: formatDay(entry.measured_on) })} onClick={() => openForm(entry.measured_on)}>
                        <Pencil size={17} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className={confirming ? 'danger-action measurements-confirm-delete' : 'icon-button ghost'}
                        aria-label={confirming ? undefined : t('body.deleteEntry', { date: formatDay(entry.measured_on) })}
                        disabled={deletingId !== null}
                        onClick={() => void remove(entry)}
                        onBlur={() => { if (confirming && deletingId === null) setConfirmingDelete(null) }}
                      >
                        {deletingId === entry.id
                          ? <Loader2 size={17} className="animate-spin" aria-hidden="true" />
                          : confirming ? t('common.deleteQuestion') : <Trash2 size={17} aria-hidden="true" />}
                      </button>
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        </section>
      )}

      {formOpen && (
        <MeasurementForm
          userId={userId}
          unit={unit}
          initialDate={formDate}
          entries={list}
          profileWeight={profileWeight}
          onClose={() => setFormOpen(false)}
          onSaved={onSaved}
        />
      )}
    </div>
  )
}

interface MeasurementFormProps {
  userId: string
  unit: LengthUnit
  initialDate: string
  entries: BodyMeasurement[]
  profileWeight: number | null
  onClose: () => void
  onSaved: (entry: BodyMeasurement) => void
}

function MeasurementForm({ userId, unit, initialDate, entries, profileWeight, onClose, onSaved }: MeasurementFormProps) {
  const t = useT()
  const [date, setDate] = useState(initialDate)
  const [draft, setDraft] = useState<Draft>(() => draftFor(entries, initialDate, unit, profileWeight))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const dialogRef = useDialogBehavior(true, () => { if (!saving) onClose() })

  const today = localDateKey()
  const earliest = (() => {
    const start = new Date()
    start.setDate(start.getDate() - MAX_BACKDATE_DAYS)
    return localDateKey(start)
  })()
  const existing = entries.find((entry) => entry.measured_on === date)

  const changeDate = (next: string) => {
    setDate(next)
    // Choosing a day that already has a check-in edits it; leaving it starts from what was typed.
    if (entries.some((entry) => entry.measured_on === next)) setDraft(draftFor(entries, next, unit, profileWeight))
    else if (existing) setDraft(draftFor(entries, next, unit, profileWeight))
  }

  const label = (field: MeasurementField) => (isLength(field) ? t(TAPE_LABELS[field]) : t(COMPOSITION_LABELS[field as keyof typeof COMPOSITION_LABELS]))
  const unitFor = (field: MeasurementField) => displayUnit(field, unit)
  const placeholder = (field: MeasurementField) => {
    const last = latestReading(entries, field)
    return last ? inputText(field, last.value, unit) : ''
  }

  const submit = async () => {
    if (!date || date > today || date < earliest) {
      setError(t('body.errorDate'))
      return
    }
    const payload = { measured_on: date } as BodyMeasurementSave
    let filled = 0
    for (const field of [...COMPOSITION_FIELDS, ...TAPE_FIELDS]) {
      const parsed = parseDecimal(draft[field])
      if (parsed === 'invalid') {
        setError(t('body.errorNumber', { field: label(field) }))
        return
      }
      if (parsed === null) {
        payload[field] = null
        continue
      }
      const stored = roundTenth(fromDisplayValue(field, parsed, unit))
      const { min, max } = MEASUREMENT_LIMITS[field]
      if (stored < min || stored > max) {
        const shownMin = roundTenth(toDisplayValue(field, min, unit))
        const shownMax = roundTenth(toDisplayValue(field, max, unit))
        setError(t('body.errorRange', { field: label(field), min: shownMin, max: shownMax, unit: unitFor(field) }))
        return
      }
      payload[field] = stored
      filled += 1
    }
    if (filled === 0) {
      setError(t('body.errorEmpty'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const saved = await saveBodyMeasurement(userId, payload)
      onSaved(saved.entry)
    } catch (failure) {
      setError(describeError(failure, t('body.errorSave')))
      setSaving(false)
    }
  }

  const field = (name: MeasurementField) => (
    <label className="measurements-field" key={name}>
      <span>{label(name)}</span>
      <span className="measurements-input">
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={draft[name]}
          placeholder={placeholder(name)}
          disabled={saving}
          onChange={(event) => setDraft((current) => ({ ...current, [name]: event.target.value }))}
        />
        <small>{unitFor(name)}</small>
      </span>
    </label>
  )

  return (
    <div className="modal-backdrop" onClick={() => { if (!saving) onClose() }}>
      <div
        className="confirmation-modal measurements-form"
        role="dialog"
        aria-modal="true"
        aria-labelledby="measurement-form-title"
        tabIndex={-1}
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="modal-close" aria-label={t('common.close')} disabled={saving} onClick={onClose}>
          <X size={20} aria-hidden="true" />
        </button>
        <h2 id="measurement-form-title">{existing ? t('body.editTitle') : t('body.newTitle')}</h2>
        <p>{t(existing ? 'body.formHint' : 'body.formPrefilledHint')}</p>

        <form
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <label className="measurements-field measurements-date">
            <span>{t('body.date')}</span>
            <input type="date" value={date} min={earliest} max={today} disabled={saving} required onChange={(event) => changeDate(event.target.value)} />
          </label>
          {existing && <p className="hifi-caption measurements-note">{t('body.sameDayHint')}</p>}

          <fieldset className="measurements-fieldset">
            <legend>{t('body.composition')}</legend>
            {COMPOSITION_FIELDS.map(field)}
          </fieldset>
          <fieldset className="measurements-fieldset">
            <legend>{t('body.tape')}</legend>
            {TAPE_FIELDS.map(field)}
          </fieldset>

          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="modal-actions">
            <button className="primary-button" type="submit" disabled={saving}>
              {saving ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : null}
              {saving ? t('common.saving') : t('common.save')}
            </button>
            <button className="secondary-action" type="button" disabled={saving} onClick={onClose}>
              {t('common.cancel')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
