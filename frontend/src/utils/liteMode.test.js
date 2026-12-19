import assert from 'node:assert/strict'
import test from 'node:test'
import { isWeakDevice } from './liteMode.ts'

test('the processor tier decides when the browser reports it', () => {
  assert.equal(isWeakDevice({ cpuPerformance: 2, deviceMemory: 8, hardwareConcurrency: 8 }), true)
  assert.equal(isWeakDevice({ cpuPerformance: 3, deviceMemory: 4, hardwareConcurrency: 4 }), false)
})

test('otherwise little memory or few cores count as weak', () => {
  assert.equal(isWeakDevice({ cpuPerformance: 0, deviceMemory: 4, hardwareConcurrency: 8 }), true)
  assert.equal(isWeakDevice({ deviceMemory: 8, hardwareConcurrency: 4 }), true)
  assert.equal(isWeakDevice({ deviceMemory: 8, hardwareConcurrency: 8 }), false)
})

test('a browser that does not report memory, such as iPhone, is never judged weak', () => {
  assert.equal(isWeakDevice({ hardwareConcurrency: 4 }), false)
})
