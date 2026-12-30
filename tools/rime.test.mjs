import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handleRime } from '../functions/api/rime/[[path]].js'

const kept = new Map()
globalThis.localStorage = { getItem: k => kept.get(k) || null, setItem: (k, v) => kept.set(k, v) }
const { settings } = await import('../src/lib/settings.js')
const { cloudSynthesize, cloudVoiceInfo, rimeCatalogue, encodeWav } = await import('../src/lib/cloudvoice.js')
const { voicesFor } = await import('../src/lib/voices.js')
const key = 'k'.repeat(40) // synthetic; never a customer's key
settings.set({ rimeKey: key })
const post = (path, headers = {}) => new Request('https://noesis.test' + path, { method: 'POST', headers, body: '{}' })

test('the relay forwards only its two routes, only with a key, only from our own page', async t => {
  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, init) => { sent.push([url, init.headers]); return new Response('ok', { headers: { 'content-type': 'audio/wav' } }) })
  assert.equal((await handleRime(post('/api/rime/speech'))).status, 401)
  assert.equal((await handleRime(post('/api/rime/anything', { authorization: 'Bearer x' }))).status, 404)
  assert.equal((await handleRime(post('/api/rime/speech', { authorization: 'Bearer x', origin: 'https://evil.test' }))).status, 403)
  assert.equal(sent.length, 0)
  assert.equal((await handleRime(post('/api/rime/speech', { authorization: 'Bearer x', accept: 'audio/wav', cookie: 'secret=1' }))).status, 200)
  assert.equal(sent[0][0], 'https://coda.api.rime.ai/')
  assert.deepEqual(Object.keys(sent[0][1]).sort(), ['accept', 'authorization', 'content-type'], 'no cookie reaches Rime')
})

test('a Rime voice asks for its speaker and language and reads the WAV back', async t => {
  let seen
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    seen = { url, headers: init.headers, body: JSON.parse(init.body) }
    return new Response(encodeWav(new Float32Array(2400), 24000))
  })
  const out = await cloudSynthesize('Water <flows> on {Mars}.', 'rm:en.lawton')
  assert.equal(seen.url, '/api/rime/speech')
  assert.equal(seen.headers.authorization, `Bearer ${key}`)
  assert.deepEqual(seen.body, { text: 'Water flows on Mars .', speaker: 'lawton', lang: 'en' })
  assert.equal(out.rate, 24000)
  assert.equal(out.pcm.length, 2400)
})

test('a refused key and a used-up allowance stop at once, each saying so', async t => {
  let n = 0
  let status = 401
  t.mock.method(globalThis, 'fetch', async () => { n++; return new Response('', { status }) })
  await assert.rejects(cloudSynthesize('Hello.', 'rm:en.lawton'), e => e.status === 401 && /did not accept the key/.test(e.message))
  status = 402
  await assert.rejects(cloudSynthesize('Hello.', 'rm:en.lawton'), e => e.until > Date.now() && /used up/.test(e.message))
  assert.equal(n, 2)
})

test('flagship Coda voices per language; a language with none gets all of its own', () => {
  const v = (speaker, lang, flagship, modelId = 'coda') => ({ speaker, lang, flagship, modelId })
  const got = rimeCatalogue([v('lawton', 'eng', true), v('other', 'eng'), v('old', 'eng', true, 'mistv2'), v('uma', 'hin'), v('asha', 'hin'), v('x', 'zzz', true)])
  assert.deepEqual(got, { en: ['lawton'], hi: ['asha', 'uma'] })
  settings.set({ rimeVoices: got })
  assert.ok(voicesFor('hi').some(x => x.id === 'rm:hi.asha' && x.name === 'Asha'))
  assert.equal(cloudVoiceInfo('rm:en.rodriguez_carla').name, 'Rodriguez Carla')
})
