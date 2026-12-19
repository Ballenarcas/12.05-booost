import { loadPageStyles, type PageName } from './styles/loadPageStyles'

/** A page counts as loaded once its styles are too, so it never shows unstyled. */
async function withStyles<T>(name: PageName, page: Promise<T>): Promise<T> {
  const [loaded] = await Promise.all([page, loadPageStyles(name)])
  return loaded
}

export const pages = {
  Home: () => withStyles('Home', import('./pages/Home')),
  ActiveWorkout: () => withStyles('ActiveWorkout', import('./pages/ActiveWorkout')),
  AiCoach: () => withStyles('AiCoach', import('./pages/AiCoach')),
  Community: () => withStyles('Community', import('./pages/Community')),
  CommunityPost: () => withStyles('CommunityPost', import('./pages/CommunityPost')),
  CommunityProfile: () => withStyles('CommunityProfile', import('./pages/CommunityProfile')),
  AiWeeklyRoutine: () => withStyles('AiWeeklyRoutine', import('./pages/AiWeeklyRoutine')),
  CreateRoutine: () => withStyles('CreateRoutine', import('./pages/CreateRoutine')),
  CustomExercise: () => withStyles('CustomExercise', import('./pages/CustomExercise')),
  HydrationHistory: () => withStyles('HydrationHistory', import('./pages/HydrationHistory')),
  Login: () => withStyles('Login', import('./pages/Login')),
  ForgotPassword: () => withStyles('ForgotPassword', import('./pages/ForgotPassword')),
  ResetPassword: () => withStyles('ResetPassword', import('./pages/ResetPassword')),
  LogMeals: () => withStyles('LogMeals', import('./pages/LogMeals')),
  Nutrition: () => withStyles('Nutrition', import('./pages/Nutrition')),
  Onboarding: () => withStyles('Onboarding', import('./pages/Onboarding')),
  Premium: () => withStyles('Premium', import('./pages/Premium')),
  Profile: () => withStyles('Profile', import('./pages/Profile')),
  ProfileFriends: () => withStyles('ProfileFriends', import('./pages/ProfileFriends')),
  BodyMeasurements: () => withStyles('BodyMeasurements', import('./pages/BodyMeasurements')),
  ExerciseGuide: () => withStyles('ExerciseGuide', import('./pages/ExerciseGuide')),
  OvertrainingAlerts: () => withStyles('OvertrainingAlerts', import('./pages/OvertrainingAlerts')),
  ScanMeal: () => withStyles('ScanMeal', import('./pages/ScanMeal')),
  Faq: () => withStyles('Faq', import('./pages/Faq')),
  Legal: () => withStyles('Legal', import('./pages/Legal')),
  Welcome: () => withStyles('Welcome', import('./pages/Welcome')),
  Workouts: () => withStyles('Workouts', import('./pages/Workouts')),
  WorkoutStatistics: () => withStyles('WorkoutStatistics', import('./pages/WorkoutStatistics')),
}

const FIRST_PAGES: Record<string, keyof typeof pages> = {
  '/': 'Home',
  '/workouts': 'Workouts',
  '/nutrition': 'Nutrition',
  '/workouts/statistics': 'WorkoutStatistics',
  '/community': 'Community',
  '/profile': 'Profile',
}

// Not getCurrentUser(): services/api would make the start-up file many times larger.
function hasSavedUser(): boolean {
  try { return localStorage.getItem('booost_user') !== null } catch { return false }
}

/** Starts downloading the page the app opens on, without waiting for the first render to ask for it. */
export function loadFirstPage(): void {
  const path = window.location.pathname
  const signedOutPage = path === '/login' ? 'Login' : path === '/welcome' || FIRST_PAGES[path] ? 'Welcome' : undefined
  const page = hasSavedUser() ? FIRST_PAGES[path] : signedOutPage
  if (page) void pages[page]().catch(() => undefined)
}
