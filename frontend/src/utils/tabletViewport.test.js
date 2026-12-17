import assert from 'node:assert/strict'
import test from 'node:test'
import { tabletPageWidth } from './tabletViewport.ts'

test('phones keep their own width', () => {
  assert.equal(tabletPageWidth(412, 915), null)
  assert.equal(tabletPageWidth(915, 412), null)
})

test('tablets get a phone-sized page, limited by the height when sideways', () => {
  assert.equal(tabletPageWidth(800, 1280), 420)
  assert.equal(tabletPageWidth(768, 1024), 420)
  assert.equal(tabletPageWidth(1280, 800), 896)
  assert.equal(tabletPageWidth(1024, 600), 956)
})
