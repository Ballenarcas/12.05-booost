import assert from 'node:assert/strict'
import test from 'node:test'
import { muscleHeatTier, resolveBodyGender } from './muscleBodyMap.ts'

test('resolveBodyGender maps Male, Female, Other and missing values to the expected silhouette', () => {
  assert.equal(resolveBodyGender('Male'), 'male')
  assert.equal(resolveBodyGender(' male '), 'male')
  assert.equal(resolveBodyGender('Female'), 'female')
  assert.equal(resolveBodyGender('FEMALE'), 'female')
  assert.equal(resolveBodyGender('Other'), 'neutral')
  assert.equal(resolveBodyGender('non-binary'), 'neutral')
  assert.equal(resolveBodyGender(''), 'neutral')
  assert.equal(resolveBodyGender(null), 'neutral')
  assert.equal(resolveBodyGender(undefined), 'neutral')
})

test('muscleHeatTier differentiates primary today (4) from secondary today at 0.5x (3) and older training', () => {
  assert.equal(muscleHeatTier(1.0), 4)
  assert.equal(muscleHeatTier(0.88), 4)
  assert.equal(muscleHeatTier(0.72), 3)
  // Secondary muscle trained today (0.5x weight) lands in tier 3, clearly below primary today
  assert.equal(muscleHeatTier(0.5), 3)
  assert.equal(muscleHeatTier(0.38), 2)
  assert.equal(muscleHeatTier(0.28), 2)
  assert.equal(muscleHeatTier(0.22), 1)
  assert.equal(muscleHeatTier(0.12), 1)
  assert.equal(muscleHeatTier(0), 0)
  assert.equal(muscleHeatTier(-1), 0)
  assert.equal(muscleHeatTier(Number.NaN), 0)
})
