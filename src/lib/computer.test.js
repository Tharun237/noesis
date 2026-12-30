import test from 'node:test'
import assert from 'node:assert/strict'
import { computerState, isLocalAddress, QUIET_MS } from './computer.js'

const now = 1e12, base = { left: 9, now }
test('a book says what is happening to it, never nothing', () => {
  assert.equal(computerState({ ...base, left: 0 }), 'ready')
  assert.equal(computerState(base), 'ask')
  assert.equal(computerState({ ...base, prepare: 0 }), 'off')
  assert.equal(computerState({ ...base, prepare: now - 1000 }), 'asked')
  assert.equal(computerState({ ...base, prepare: now - QUIET_MS * 2 }), 'paused')
  assert.equal(computerState({ ...base, prepare: now - QUIET_MS * 2, heard: now - 1000 }), 'working')
  assert.equal(computerState({ ...base, prepare: now, here: true }), 'working')
  assert.equal(computerState({ ...base, prepare: now, here: true, queued: true }), 'queued')
  assert.equal(computerState({ ...base, prepare: now, here: true, stuck: true }), 'paused')
})
test('only an address on the computer itself counts as the computer', () => {
  assert.ok(isLocalAddress('http://localhost:5051/v1'))
  assert.ok(!isLocalAddress('https://api.openai.com/v1'))
})
