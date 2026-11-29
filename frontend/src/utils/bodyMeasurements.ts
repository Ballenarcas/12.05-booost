import type { BodyMeasurement, MeasurementField } from '../types/body'

export type LengthUnit = 'cm' | 'in'

const CM_PER_INCH = 2.54

export function cmToUnit(cm: number, unit: LengthUnit): number {
  return unit === 'cm' ? cm : cm / CM_PER_INCH
}

export function unitToCm(value: number, unit: LengthUnit): number {
  return unit === 'cm' ? value : value * CM_PER_INCH
}

const LB_PER_KG = 2.2046226218

/** 'cm' is the metric system (cm, kg) and 'in' the imperial one (in, lb); percentages never change. */
export function displayUnit(field: MeasurementField, unit: LengthUnit): 'cm' | 'in' | 'kg' | 'lb' | '%' {
  if (field.endsWith('_cm')) return unit
  if (field === 'weight_kg') return unit === 'in' ? 'lb' : 'kg'
  return '%'
}

/** A stored value (cm, kg or %) in the chosen system. */
export function toDisplayValue(field: MeasurementField, value: number, unit: LengthUnit): number {
  if (field.endsWith('_cm')) return cmToUnit(value, unit)
  if (field === 'weight_kg' && unit === 'in') return value * LB_PER_KG
  return value
}

/** A value typed in the chosen system, back in the stored unit (cm, kg or %). */
export function fromDisplayValue(field: MeasurementField, value: number, unit: LengthUnit): number {
  if (field.endsWith('_cm')) return unitToCm(value, unit)
  if (field === 'weight_kg' && unit === 'in') return value / LB_PER_KG
  return value
}

/** Parses what the user typed: a comma or a dot as decimal separator; empty means no value. */
export function parseDecimal(text: string): number | null | 'invalid' {
  const trimmed = text.trim().replace(',', '.')
  if (!trimmed) return null
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return 'invalid'
  return Number(trimmed)
}

export function roundTenth(value: number): number {
  return Math.round(value * 10) / 10
}

/** YYYY-MM-DD for the device's local day. */
export function localDateKey(date: Date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** Midday, so a time zone change never moves the day. */
export function dateFromKey(key: string): Date {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day, 12)
}

export interface FieldReading {
  value: number
  measuredOn: string
  /** The change from the previous check-in that has this value, or null when there is none. */
  change: number | null
}

/** The newest value of one field. Entries come newest first. */
export function latestReading(entries: BodyMeasurement[], field: MeasurementField): FieldReading | null {
  const withValue = entries.filter((entry) => entry[field] !== null)
  if (withValue.length === 0) return null
  const [latest, previous] = withValue
  const value = latest[field] as number
  return {
    value,
    measuredOn: latest.measured_on,
    change: previous ? roundTenth(value - (previous[field] as number)) : null,
  }
}

/**
 * How much a field moved over the last `days` days: the newest value against the last one on or
 * before the window start, or the oldest inside the window when nothing is older. Null when there
 * are not two different check-ins to compare.
 */
export function changeOverDays(entries: BodyMeasurement[], field: MeasurementField, days: number, today: Date = new Date()): number | null {
  const withValue = entries.filter((entry) => entry[field] !== null)
  if (withValue.length < 2) return null
  const start = new Date(today)
  start.setDate(start.getDate() - days)
  const startKey = localDateKey(start)
  const latest = withValue[0]
  if (latest.measured_on < startKey) return null
  const baseline = withValue.find((entry) => entry.measured_on <= startKey) ?? withValue[withValue.length - 1]
  if (baseline === latest) return null
  return roundTenth((latest[field] as number) - (baseline[field] as number))
}

/** How many values a check-in holds. */
export function filledCount(entry: BodyMeasurement, fields: readonly MeasurementField[]): number {
  return fields.filter((field) => entry[field] !== null).length
}
