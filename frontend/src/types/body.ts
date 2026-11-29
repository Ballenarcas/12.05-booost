// Body check-ins. Must match backend/app/schemas/body_measurement.py. Lengths are in cm.

export const COMPOSITION_FIELDS = ['weight_kg', 'body_fat_pct', 'muscle_mass_pct'] as const
export const TAPE_FIELDS = [
  'chest_cm',
  'shoulders_cm',
  'waist_cm',
  'hips_cm',
  'arm_left_cm',
  'arm_right_cm',
  'thigh_left_cm',
  'thigh_right_cm',
  'calf_cm',
] as const

export type CompositionField = (typeof COMPOSITION_FIELDS)[number]
export type TapeField = (typeof TAPE_FIELDS)[number]
export type MeasurementField = CompositionField | TapeField

export type BodyMeasurementValues = Record<MeasurementField, number | null>

export interface BodyMeasurement extends BodyMeasurementValues {
  id: string
  /** Local calendar day, YYYY-MM-DD. */
  measured_on: string
  created_at?: string | null
  updated_at?: string | null
}

export interface BodyMeasurementSave extends BodyMeasurementValues {
  measured_on: string
}

export interface BodyMeasurementSaved {
  entry: BodyMeasurement
  /** The profile weight after the save: the newest weigh-in, or null when no check-in has a weight. */
  profile_weight_kg: number | null
}

/** The range each value accepts, mirroring the backend schema and the table's CHECK constraints. */
export const MEASUREMENT_LIMITS: Record<MeasurementField, { min: number; max: number }> = {
  weight_kg: { min: 20, max: 450 },
  body_fat_pct: { min: 2, max: 75 },
  muscle_mass_pct: { min: 10, max: 80 },
  chest_cm: { min: 40, max: 250 },
  shoulders_cm: { min: 40, max: 250 },
  waist_cm: { min: 40, max: 250 },
  hips_cm: { min: 40, max: 250 },
  arm_left_cm: { min: 10, max: 100 },
  arm_right_cm: { min: 10, max: 100 },
  thigh_left_cm: { min: 20, max: 150 },
  thigh_right_cm: { min: 20, max: 150 },
  calf_cm: { min: 15, max: 100 },
}
