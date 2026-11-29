import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_APP_MODE, getAppMode, hasNutrition, hasWorkouts, normalizeAppMode } from './appMode.ts'

test('normalizeAppMode accepts allowed modes and defaults unknown values to both', () => {
  assert.equal(normalizeAppMode('both'), 'both')
  assert.equal(normalizeAppMode('workouts'), 'workouts')
  assert.equal(normalizeAppMode('nutrition'), 'nutrition')
  assert.equal(normalizeAppMode(null), DEFAULT_APP_MODE)
  assert.equal(normalizeAppMode(undefined), DEFAULT_APP_MODE)
  assert.equal(normalizeAppMode('invalid'), DEFAULT_APP_MODE)
})

test('getAppMode reads app_mode from a user profile safely', () => {
  assert.equal(getAppMode(null), 'both')
  assert.equal(getAppMode({}), 'both')
  assert.equal(getAppMode({ app_mode: 'workouts' }), 'workouts')
  assert.equal(getAppMode({ app_mode: 'nutrition' }), 'nutrition')
})

test('hasWorkouts and hasNutrition reflect each mode accurately', () => {
  assert.equal(hasWorkouts('both'), true)
  assert.equal(hasNutrition('both'), true)

  assert.equal(hasWorkouts('workouts'), true)
  assert.equal(hasNutrition('workouts'), false)

  assert.equal(hasWorkouts('nutrition'), false)
  assert.equal(hasNutrition('nutrition'), true)
})
