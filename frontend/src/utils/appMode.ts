export type AppMode = 'both' | 'workouts' | 'nutrition'

export const DEFAULT_APP_MODE: AppMode = 'both'
export const APP_MODES: readonly AppMode[] = ['both', 'workouts', 'nutrition']
export const USER_UPDATED_EVENT = 'booost:user-updated'

export function normalizeAppMode(value: unknown): AppMode {
  return value === 'workouts' || value === 'nutrition' || value === 'both' ? value : DEFAULT_APP_MODE
}

export function getAppMode(profile?: { app_mode?: unknown } | null): AppMode {
  return normalizeAppMode(profile?.app_mode)
}

export function hasWorkouts(mode: AppMode): boolean {
  return mode !== 'nutrition'
}

export function hasNutrition(mode: AppMode): boolean {
  return mode !== 'workouts'
}

export function readStoredAppMode(): AppMode {
  if (typeof window === 'undefined') return DEFAULT_APP_MODE
  try {
    const raw = window.localStorage.getItem('booost_user')
    if (!raw) return DEFAULT_APP_MODE
    return getAppMode(JSON.parse(raw) as { app_mode?: unknown })
  } catch {
    return DEFAULT_APP_MODE
  }
}
