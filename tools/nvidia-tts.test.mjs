import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handleNvidiaTts } from '../functions/api/nvidia-tts/[[path]].js'

const kept = new Map()
globalThis.localStorage = { getItem: k => kept.get(k) || null, setItem: (k, v) => kept.set(k, v) }
const { settings } = await import('../src/lib/settings.js')
const { cloudSynthesize, loadCloudVoices, encodeWav, geminiSpeech, resetNvidiaCooldown } = await import('../src/lib/cloudvoice.js')
const VOICE = 'nv:Magpie-Multilingual.EN-US.Jason'
const key = 'nvapi-' + 'x'.repeat(40) // synthetic; never a customer's key
settings.set({ nvidiaKey: key, geminiKey: 'AIzaSy' + 'g'.repeat(35) })

test('a speech gateway 504 releases the queue after one request and preserves provider backoff', async t => {
  resetNvidiaCooldown()
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    requests++
    return new Response('error code: 504', { status: 504, headers: { 'retry-after': '90' } })
  })
  await assert.rejects(cloudSynthesize('Read this sentence.', VOICE), e => {
    assert.equal(e.status, 504)
    assert.equal(e.providerUnavailable, true)
    assert.equal(e.retryAfterMs, 90_000)
    assert.ok(e.until >= Date.now() + 89_000, 'the existing reader hold exposes the failure until retry')
    assert.match(e.message, /NVIDIA is not responding/)
    assert.doesNotMatch(e.message, /quota|key|connection/i)
    return true
  })
  assert.equal(requests, 1, 'no hidden eight-retry loop holding the generation queue')
})

test('an unavailable voice list keeps the cached choices', async t => {
  const voices = { en: ['Magpie-Multilingual.EN-US.Jason'] }
  settings.set({ nvidiaVoices: voices, nvidiaVoicesAt: 123 })
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }))
  await assert.rejects(loadCloudVoices({ force: true }), e => e.providerUnavailable && e.status === 503)
  assert.deepEqual(settings.get().nvidiaVoices, voices)
  assert.equal(settings.get().nvidiaVoicesAt, 123)
})

test('a voice request that never returns releases after 60 seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(globalThis, 'fetch', (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }))
  const promise = assert.rejects(loadCloudVoices({ force: true }), e => e.status === 504 && e.providerUnavailable)
  t.mock.timers.tick(60_000)
  await promise
})

test('the deadline also covers a body stalled after successful headers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => ({
    arrayBuffer: () => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }),
  }))
  const promise = assert.rejects(loadCloudVoices({ force: true }), e => e.status === 504)
  await Promise.resolve()
  t.mock.timers.tick(60_000)
  await promise
})

test('healthy speech still sends full sanitized text and decodes real WAV samples', async t => {
  const pcm = Float32Array.from({ length: 2205 }, (_, i) => Math.sin(i / 7) * 0.25)
  const text = ('The river runs through the valley. ').repeat(25) + '<end>'
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/nvidia-tts/synthesize')
    assert.equal(init.body.get('text'), ('The river runs through the valley. ').repeat(25) + 'end ')
    assert.equal(init.body.get('voice'), VOICE.slice(3))
    return new Response(encodeWav(pcm, 22050), { headers: { 'content-type': 'audio/wav' } })
  })
  const got = await cloudSynthesize(text, VOICE)
  assert.equal(got.rate, 22050)
  assert.equal(got.pcm.length, pcm.length)
  assert.ok(got.pcm.some(v => Math.abs(v) > 0.1))
})

test('relay preserves NVIDIA status, response bytes and Retry-After', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('busy', {
    status: 503, headers: { 'retry-after': '75', 'content-type': 'text/plain' },
  }))
  const got = await handleNvidiaTts(new Request('https://noesis.test/api/nvidia-tts/list_voices', {
    headers: { authorization: 'Bearer synthetic' },
  }))
  assert.equal(got.status, 503)
  assert.equal(got.headers.get('retry-after'), '75')
  assert.equal(await got.text(), 'busy')
})

test('429 still backs off and retries the same full request successfully', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let now = Date.now() + 10_000
  t.mock.method(Date, 'now', () => now)
  let requests = 0
  const retries = []
  const text = 'Keep this whole paragraph. '.repeat(30)
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    assert.equal(init.body.get('text'), text)
    requests++
    if (requests === 1) return new Response('', { status: 429, headers: { 'retry-after': '5' } })
    return new Response(encodeWav(new Float32Array(100).fill(0.2), 22050))
  })
  const result = cloudSynthesize(text, VOICE, { onRetry: v => retries.push(v) })
  // Flush fetch/body promises before advancing the paced retry.
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(requests, 1)
  assert.deepEqual(retries, [5])
  now += 5000
  t.mock.timers.tick(5000)
  assert.equal((await result).pcm.length, 100)
  assert.equal(requests, 2)
  assert.equal(retries.at(-1), null)
})

test('consecutive NVIDIA 5xx errors back off up to 5 min and reset on success or manual retry', async t => {
  resetNvidiaCooldown()
  let now = Date.now() + 100_000
  t.mock.method(Date, 'now', () => now)
  t.mock.method(globalThis, 'setTimeout', fn => { fn(); return 0 })
  let mode = '504'
  t.mock.method(globalThis, 'fetch', async () => mode === '504'
    ? new Response('timeout', { status: 504 })
    : new Response(encodeWav(new Float32Array(50).fill(0.1), 22050)))
  const waits = []
  for (let i = 0; i < 6; i++) {
    now += 60_000
    await assert.rejects(cloudSynthesize('Test.', VOICE), e => { waits.push(e.retryAfterMs); return true })
  }
  assert.deepEqual(waits, [30_000, 60_000, 120_000, 240_000, 300_000, 300_000])
  resetNvidiaCooldown()
  now += 60_000
  await assert.rejects(cloudSynthesize('Test.', VOICE), e => e.retryAfterMs === 30_000)
  mode = 'ok'
  now += 60_000
  assert.equal((await cloudSynthesize('Test.', VOICE)).pcm.length, 50)
  mode = '504'
  now += 60_000
  await assert.rejects(cloudSynthesize('Test.', VOICE), e => e.retryAfterMs === 30_000)
})

test('Gemini tries ranked latest model first and falls through on TTS 400 error', async t => {
  settings.set({
    servicePlans: {
      gemini: {
        model: 'gemini-2.5-flash-preview-tts', // stale older preview pinned from before
        models: ['gemini-2.5-flash-preview-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview'],
        listedAt: Date.now(),
        spent: {},
      },
    },
  })
  const tried = []
  const wavBytes = encodeWav(new Float32Array(120).fill(0.15), 24000)
  const b64 = Buffer.from(wavBytes).toString('base64')
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const model = JSON.parse(init.body).model
    tried.push(model)
    if (model === 'gemini-3.8-flash-tts') {
      return new Response(JSON.stringify([{ error: { message: 'Model tried to generate text, but it should only be used for TTS.' } }]), { status: 400 })
    }
    return new Response(JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'audio', data: b64 }] }] }), { status: 200 })
  })
  const got = await geminiSpeech('Hello.', 'Zephyr')
  assert.deepEqual(tried, ['gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview'])
  assert.equal(got.rate, 24000)
  assert.equal(got.pcm.length, 120)
})

test('Gemini 429 non-daily reads retry delay from message and 5xx across all models releases with cooldown', async t => {
  settings.set({
    servicePlans: {
      gemini: { models: ['gemini-3.8-flash-tts'], listedAt: Date.now(), spent: {} },
    },
  })
  t.mock.method(globalThis, 'fetch', async () => new Response(
    JSON.stringify({ error: { message: 'Rate limit exceeded. Please retry in 12s.' } }),
    { status: 429 },
  ))
  await assert.rejects(geminiSpeech('Hi.', 'Zephyr'), e => e.status === 429 && e.retryAfter === 12_000)
})

test('Gemini all-5xx releases queue with until cooldown instead of hanging', async t => {
  settings.set({
    servicePlans: {
      gemini: { models: ['gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview'], listedAt: Date.now(), spent: {} },
    },
  })
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response('unavailable', { status: 503 }) })
  await assert.rejects(geminiSpeech('Hi.', 'Zephyr'), e => e.status === 503 && e.providerUnavailable && e.until >= Date.now() + 29_000)
  assert.equal(calls, 2)
})
