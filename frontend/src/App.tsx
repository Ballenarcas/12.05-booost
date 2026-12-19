import { lazy, Suspense } from 'react'
import { createBrowserRouter, createRoutesFromElements, Navigate, Outlet, Route, RouterProvider } from 'react-router-dom'
import MainLayout from './components/layout/MainLayout'
import { getCurrentUser, prefetchMainPages } from './services/api'
import { hasNutrition, hasWorkouts } from './utils/appMode'
import { fitTabletViewport } from './utils/tabletViewport'
import { useAppMode } from './utils/useAppMode'
import { useT } from './i18n'
import { isLiteMode } from './utils/liteMode'

fitTabletViewport()

const pages = {
  Home: () => import('./pages/Home'),
  ActiveWorkout: () => import('./pages/ActiveWorkout'),
  AiCoach: () => import('./pages/AiCoach'),
  Community: () => import('./pages/Community'),
  CommunityPost: () => import('./pages/CommunityPost'),
  CommunityProfile: () => import('./pages/CommunityProfile'),
  AiWeeklyRoutine: () => import('./pages/AiWeeklyRoutine'),
  CreateRoutine: () => import('./pages/CreateRoutine'),
  CustomExercise: () => import('./pages/CustomExercise'),
  HydrationHistory: () => import('./pages/HydrationHistory'),
  Login: () => import('./pages/Login'),
  ForgotPassword: () => import('./pages/ForgotPassword'),
  ResetPassword: () => import('./pages/ResetPassword'),
  LogMeals: () => import('./pages/LogMeals'),
  Nutrition: () => import('./pages/Nutrition'),
  Onboarding: () => import('./pages/Onboarding'),
  Premium: () => import('./pages/Premium'),
  Profile: () => import('./pages/Profile'),
  ProfileFriends: () => import('./pages/ProfileFriends'),
  BodyMeasurements: () => import('./pages/BodyMeasurements'),
  ExerciseGuide: () => import('./pages/ExerciseGuide'),
  OvertrainingAlerts: () => import('./pages/OvertrainingAlerts'),
  ScanMeal: () => import('./pages/ScanMeal'),
  Faq: () => import('./pages/Faq'),
  Legal: () => import('./pages/Legal'),
  Welcome: () => import('./pages/Welcome'),
  Workouts: () => import('./pages/Workouts'),
  WorkoutStatistics: () => import('./pages/WorkoutStatistics'),
}

// Load the other pages in the background, so switching pages never waits on a download. It starts
// a few seconds after the app has loaded, so it never competes with the first page's own data.
// Light mode skips it: each page then downloads when it is opened.
if (typeof window !== 'undefined') {
  const preload = () => {
    if (isLiteMode()) return
    Object.values(pages).forEach((load) => { void load().catch(() => undefined) })
    prefetchMainPages()
  }
  const later = () => window.setTimeout(() => {
    if ('requestIdleCallback' in window) window.requestIdleCallback(preload, { timeout: 5000 })
    else preload()
  }, 3000)
  if (document.readyState === 'complete') later()
  else window.addEventListener('load', later, { once: true })
}

const Home = lazy(pages.Home)
const ActiveWorkout = lazy(pages.ActiveWorkout)
const AiCoach = lazy(pages.AiCoach)
const Community = lazy(pages.Community)
const CommunityPost = lazy(pages.CommunityPost)
const CommunityProfile = lazy(pages.CommunityProfile)
const AiWeeklyRoutine = lazy(pages.AiWeeklyRoutine)
const CreateRoutine = lazy(pages.CreateRoutine)
const CustomExercise = lazy(pages.CustomExercise)
const HydrationHistory = lazy(pages.HydrationHistory)
const Login = lazy(pages.Login)
const ForgotPassword = lazy(pages.ForgotPassword)
const ResetPassword = lazy(pages.ResetPassword)
const LogMeals = lazy(pages.LogMeals)
const Nutrition = lazy(pages.Nutrition)
const Onboarding = lazy(pages.Onboarding)
const Premium = lazy(pages.Premium)
const Profile = lazy(pages.Profile)
const ProfileFriends = lazy(pages.ProfileFriends)
const BodyMeasurements = lazy(pages.BodyMeasurements)
const ExerciseGuide = lazy(pages.ExerciseGuide)
const OvertrainingAlerts = lazy(pages.OvertrainingAlerts)
const ScanMeal = lazy(pages.ScanMeal)
const Faq = lazy(pages.Faq)
const Legal = lazy(pages.Legal)
const Welcome = lazy(pages.Welcome)
const Workouts = lazy(pages.Workouts)
const WorkoutStatistics = lazy(pages.WorkoutStatistics)

function ProtectedLayout() {
  return getCurrentUser()?.id ? <MainLayout /> : <Navigate to="/welcome" replace />
}

function RequireWorkouts() {
  return hasWorkouts(useAppMode()) ? <Outlet /> : <Navigate to="/" replace />
}

function RequireNutrition() {
  return hasNutrition(useAppMode()) ? <Outlet /> : <Navigate to="/" replace />
}

function LogMealsRoute() {
  const appMode = useAppMode()
  if (getCurrentUser()?.id && !hasNutrition(appMode)) return <Navigate to="/" replace />
  return <LogMeals />
}

function RootLayout() {
  const t = useT()
  return (
    <>
      {/* Shown by CSS only on a phone held sideways; the page stays mounted underneath. */}
      <p className="rotate-notice" role="alert">{t('common.rotate')}</p>
      <Suspense fallback={<p className="visually-hidden" role="status" data-page-loading>{t('common.loading')}</p>}>
        <Outlet />
      </Suspense>
    </>
  )
}

// Replaces React Router's developer error page when a screen crashes or a page fails to download.
function RouteError() {
  const t = useT()
  return (
    <div className="screen hifi-screen hifi-theme state-card route-error" role="alert">
      <div>
        <h1>{t('common.errorTitle')}</h1>
        <p>{t('common.errorText')}</p>
        <button type="button" className="primary-button" onClick={() => window.location.reload()}>{t('common.reload')}</button>
        <button type="button" className="secondary-action" onClick={() => window.location.assign('/')}>{t('common.goHome')}</button>
      </div>
    </div>
  )
}

// A data router, so pages can use useBlocker to warn before losing unsaved changes.
const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<RootLayout />} errorElement={<RouteError />}>
    <Route path="/welcome" element={<Welcome />} />
    <Route path="/login" element={<Login />} />
    <Route path="/forgot-password" element={<ForgotPassword />} />
    <Route path="/reset-password" element={<ResetPassword />} />
    <Route path="/terms" element={<Legal kind="terms" />} />
    <Route path="/privacy" element={<Legal kind="privacy" />} />
    <Route path="/onboarding" element={<Onboarding />} />
    <Route path="/log-meals" element={<LogMealsRoute />} />
    <Route element={<ProtectedLayout />}>
      <Route path="/" element={<Home />} />
      <Route path="/workouts/statistics" element={<WorkoutStatistics />} />
      <Route path="/statistics" element={<WorkoutStatistics />} />
      <Route element={<RequireWorkouts />}>
        <Route path="/workouts" element={<Workouts />} />
        <Route path="/workouts/ai-weekly" element={<AiWeeklyRoutine />} />
        <Route path="/workouts/create" element={<CreateRoutine />} />
        <Route path="/workouts/active" element={<ActiveWorkout />} />
        <Route path="/exercises/:id/guide" element={<ExerciseGuide />} />
        <Route path="/exercises/custom" element={<CustomExercise />} />
        <Route path="/exercises/custom/:id" element={<CustomExercise />} />
        <Route path="/overtraining-alerts" element={<OvertrainingAlerts />} />
      </Route>
      <Route element={<RequireNutrition />}>
        <Route path="/nutrition" element={<Nutrition />} />
        <Route path="/scan-meal" element={<ScanMeal />} />
        <Route path="/hydration/history" element={<HydrationHistory />} />
      </Route>
      <Route path="/premium" element={<Premium />} />
      <Route path="/community" element={<Community />} />
      <Route path="/community/post/:id" element={<CommunityPost />} />
      <Route path="/community/u/:username" element={<CommunityProfile />} />
      <Route path="/profile" element={<Profile />} />
      <Route path="/profile/friends" element={<ProfileFriends />} />
      <Route path="/profile/body-measurements" element={<BodyMeasurements />} />
      <Route path="/settings" element={<Navigate to="/profile?settings=1" replace />} />
      <Route path="/faq" element={<Faq />} />
      <Route path="/coach/:conversationId?" element={<AiCoach />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Route>
  </Route>,
))

function App() {
  return <RouterProvider router={router} />
}

export default App
