// Which styles/screens/*.css each page needs. screenStyles.test.js fails when a page misses one.
export const PAGE_STYLES = {
  ActiveWorkout: ['active-workout', 'create-routine', 'exercise-picker', 'home', 'scan-meal'],
  AiCoach: ['ai-coach'],
  AiWeeklyRoutine: ['ai-weekly-routine', 'touch'],
  BodyMeasurements: ['home', 'profile', 'scan-meal'],
  Community: ['community', 'touch'],
  CommunityPost: ['community', 'touch'],
  CommunityProfile: ['community', 'touch'],
  CreateRoutine: ['active-workout', 'create-routine', 'exercise-picker'],
  CustomExercise: ['active-workout', 'workouts'],
  ExerciseGuide: ['create-routine', 'exercise-guide', 'scan-meal'],
  Faq: ['active-workout', 'faq', 'workouts'],
  ForgotPassword: ['auth', 'nutrition'],
  Home: ['home', 'hydration-history', 'overtraining'],
  HydrationHistory: ['hydration-history'],
  Legal: ['active-workout', 'faq', 'workouts'],
  Login: ['auth', 'nutrition'],
  LogMeals: ['add-food', 'nutrition', 'scan-meal', 'touch'],
  Nutrition: ['auth', 'home', 'hydration-history', 'nutrition'],
  Onboarding: ['auth', 'nutrition'],
  OvertrainingAlerts: ['overtraining'],
  Premium: ['premium'],
  Profile: ['community', 'profile', 'touch'],
  ProfileFriends: ['community', 'profile', 'touch'],
  ResetPassword: ['auth', 'nutrition'],
  ScanMeal: ['nutrition', 'scan-meal'],
  Welcome: ['home', 'welcome'],
  Workouts: ['ai-weekly-routine', 'home', 'overtraining', 'workouts'],
  WorkoutStatistics: ['active-workout', 'ai-weekly-routine', 'nutrition', 'touch', 'workout-statistics', 'workouts'],
} as const

/** The cascade order of the screen stylesheets: later ones win ties, whatever order they are loaded in. */
export const SCREEN_ORDER = [
  'overtraining', 'home', 'active-workout', 'ai-coach', 'community', 'ai-weekly-routine', 'create-routine',
  'hydration-history', 'auth', 'add-food', 'nutrition', 'premium', 'profile', 'exercise-guide', 'scan-meal',
  'welcome', 'workouts', 'exercise-picker', 'workout-statistics', 'faq', 'touch',
] as const

export type ScreenStyle = (typeof SCREEN_ORDER)[number]
