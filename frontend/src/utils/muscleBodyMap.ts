export type BodyGender = 'male' | 'female' | 'neutral'
export type BodySide = 'front' | 'back'
export type MuscleHeatTier = 0 | 1 | 2 | 3 | 4

export const INTERACTIVE_BODY_SLUGS = new Set([
  'chest',
  'deltoids',
  'biceps',
  'triceps',
  'forearm',
  'abs',
  'obliques',
  'trapezius',
  'neck',
  'upper-back',
  'lower-back',
  'gluteal',
  'quadriceps',
  'hamstring',
  'adductors',
  'tibialis',
  'calves',
])

/** Map profile gender ('Male' | 'Female' | 'Other' | undefined) to one of the three body silhouettes. */
export function resolveBodyGender(gender?: string | null): BodyGender {
  const normalized = (gender ?? '').trim().toLowerCase()
  if (normalized === 'female') return 'female'
  if (normalized === 'male') return 'male'
  return 'neutral'
}

/**
 * Bucket a 0..1 recency intensity into five visual heat tiers.
 * Secondary muscles (0.5x) trained today sit at 0.5 (tier 3), visibly below primary today (1.0, tier 4).
 */
export function muscleHeatTier(intensity: number): MuscleHeatTier {
  if (!Number.isFinite(intensity) || intensity <= 0) return 0
  if (intensity >= 0.8) return 4
  if (intensity >= 0.5) return 3
  if (intensity >= 0.25) return 2
  return 1
}
