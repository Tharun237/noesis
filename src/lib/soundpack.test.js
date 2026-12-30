import test from 'node:test'
import assert from 'node:assert/strict'
import { pack, unpack, nextRun, soundName, parseSound } from './soundpack.js'

test('a pack gives back the same sentences, binary parts and all', () => {
  const recs = [
    { codec: 'opus', rate: 24000, data: Uint8Array.of(1, 2, 3), lens: Uint32Array.of(2, 1), frames: Uint16Array.of(960, 960), dur: 1.5, tail: 0.2, v: 'oa:expressive' },
    { codec: 'wav', bytes: Uint8Array.of(9, 8, 7, 6, 5), dur: 1, tail: 0, v: 'oa:expressive' },
  ]
  assert.deepEqual(unpack(pack(recs).buffer), recs)
})

test('a name says what its pack holds', () => {
  const p = { id: 'a34c4c60-2d64', ver: 7, voice: 'rm:en.bancroft', first: 10, last: 40, bytes: 999 }
  const name = soundName(p)
  assert.ok(name.startsWith('file:'), 'older versions leave file: records alone')
  assert.deepEqual(parseSound(name), { name, ...p })
})

test('the next run starts at the listener and skips what is already sent', () => {
  const made = i => i < 8, covered = i => i >= 2 && i <= 4
  assert.deepEqual(nextRun(10, 2, made, covered), { first: 5, last: 7 })
  assert.equal(nextRun(10, 8, made, covered), null)
})
