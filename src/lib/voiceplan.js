// How each voice is best asked for its audio, learnt from the voice itself rather than written down by hand
// ("Noesis needs to hand these jobs to voice models smartly, according to the model or service. You can't hardcode
// everything: it should be adaptive and dynamic", Tharun, 16 October 2026). Kept per device (settings.voicePlans).
//
// Runs. A voice given a paragraph's sentences together carries its feeling across each full stop; the audio is then
// cut back into sentences (split.js). Some voices pause at every full stop and are cut exactly; others run straight
// on and pause at a comma instead, and a cut there would light one sentence while another is heard. So each voice is
// TRIED: the first time it would make a run, the run is made both ways (together, and one sentence at a time, from
// the book's own text in its own language), and each cut piece must speak for about as long as its sentence did
// alone. Then it is remembered, looked at again after RECHECK_MS, and taken away if its runs keep failing their cuts.
//
// Pace. An online service says when it is asked too often (429). The gap between requests grows when it does, and
// shrinks again slowly while it does not; a "Retry-After" it sends is followed. Per service, not per voice.
//
// Size. A run is short while the listener is close behind the voice (the next sentence is wanted soon) and longer
// when the voice is well ahead; a service that refuses a long text teaches the longest it takes.
import { settings } from './settings.js'

const RECHECK_MS = 30 * 86400000 // a voice's verdict is tried again after this long (models and services change)
export const FIT = [0.75, 1.3] // a cut piece speaks for this share of its sentence spoken alone (Mia 0.94-1.14; Alba's bad cut 0.56)
const STRIKES = 3 // runs in a row whose cuts could not be trusted: the voice goes back to one sentence at a time

// → true (cut cleanly), false, or null (not tried, or too long ago)
export function runsFor(voice, now = Date.now()) {
  const p = settings.get().voicePlans?.[voice]
  if (p?.runs == null || now - (p.at || 0) > RECHECK_MS) return null
  return p.runs
}
function setPlan(voice, change) {
  const all = { ...(settings.get().voicePlans || {}) }
  all[voice] = { ...(all[voice] || {}), ...change }
  settings.set({ voicePlans: all })
}

// The verdict from one paragraph made both ways: seconds of speech of each sentence alone, and of each cut piece.
export function judge(alone, pieces) {
  if (!pieces || pieces.length !== alone.length || alone.length < 2) return false
  return pieces.every((s, k) => alone[k] > 0 && s / alone[k] >= FIT[0] && s / alone[k] <= FIT[1])
}
export const learnRuns = (voice, ok, now = Date.now()) => setPlan(voice, { runs: !!ok, at: now, strikes: 0 })

// The same verdict WITHOUT making anything twice: each cut piece against the voice's own pace (seconds of speech a
// character), learnt from the sentences it has already spoken alone. Making a paragraph both ways cost Gemini's
// free key six of its ten requests a day before a paragraph was ever heard (16 October 2026). Measured on Mia's
// clean cuts 0.92-1.11 of the pace; Alba's wrong cut 0.58. → true when every piece fits, null when no pace is known.
export const PACE_FIT = [0.7, 1.4] // a little wider than piece-against-itself: a sentence's own pace varies
export function fitsPace(pace, pieces) {
  if (!(pace > 0) || !pieces?.length) return null
  return pieces.every(p => p.chars > 0 && p.speech > 0 && p.speech / (p.chars * pace) >= PACE_FIT[0] && p.speech / (p.chars * pace) <= PACE_FIT[1])
}
// The voice's pace, from a sentence it spoke alone (seconds of speech, characters): a running mean, so one odd
// sentence moves it a little. Kept per device with the voice's plan.
const PACE_WEIGHT = 0.2
export function learnPace(voice, speech, chars) {
  if (!(speech > 0.3) || !(chars > 8)) return
  const one = speech / chars
  const was = settings.get().voicePlans?.[voice]?.pace
  setPlan(voice, { pace: was > 0 ? was + (one - was) * PACE_WEIGHT : one })
}
export const paceOf = voice => settings.get().voicePlans?.[voice]?.pace || 0

// Every run's check, whether the voice was judged before or not: a cut that fits confirms it; three in a row that do
// not put it back to one sentence at a time (a first pace learnt from one sentence may be rough: one miss is not a
// verdict).
export function runVerdict(voice, ok) {
  const p = settings.get().voicePlans?.[voice] || {}
  if (ok) { if (!p.runs || p.strikes) setPlan(voice, { runs: true, at: p.runs ? p.at : Date.now(), strikes: 0 }); return }
  const strikes = (p.strikes || 0) + 1
  setPlan(voice, strikes >= STRIKES ? { runs: false, at: Date.now(), strikes: 0 } : { strikes })
}

// A run of a voice that had passed, whose cuts could not be trusted this time (null from split.js), or that was cut.
export function runResult(voice, cut) {
  const p = settings.get().voicePlans?.[voice]
  if (!p?.runs) return
  if (cut) { if (p.strikes) setPlan(voice, { strikes: 0 }); return }
  const strikes = (p.strikes || 0) + 1
  setPlan(voice, strikes >= STRIKES ? { runs: false, at: Date.now(), strikes: 0 } : { strikes })
}

// ── size ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const RUN_LEAST = 160 // characters: about two sentences, made quickly when the listener is close behind
const RUN_MOST = 700 // characters: when the voice is well ahead (a service's own limit may be lower, and is learnt)
const AHEAD_FAR_S = 300 // seconds of audio ready ahead of the listener at which runs are as long as they go
// An online voice is asked for far more at a time. Measured with NVIDIA's free key for 35 minutes (18 November
// 2026): a request takes about as long whatever its length (1,500 characters: 79 s of speech in 5.2 s; 70
// characters: 2 s), and its free capacity refuses by the NUMBER of requests, even minutes apart. Sentences of
// about 73 characters a request played for half of the 35 minutes. So: few, full requests.
const ONLINE = { least: 600, most: 1500 }
// → the most characters for the next run, from how far ahead of the listener the voice is (seconds; Infinity when
// no one is listening to this book) and the longest text this service took.
export function runChars(ahead, ceiling, online = false) {
  const { least, most } = online ? ONLINE : { least: RUN_LEAST, most: RUN_MOST }
  const share = Math.max(0, Math.min(1, (Number.isFinite(ahead) ? ahead : AHEAD_FAR_S) / AHEAD_FAR_S))
  return Math.round(Math.min(ceiling ?? most, least + share * (most - least)))
}
// What a service has taken: the longest text it made into speech.
export function took(service, chars) {
  const p = settings.get().servicePlans?.[service] || {}
  if (chars <= (p.longest || 0)) return
  settings.set({ servicePlans: { ...(settings.get().servicePlans || {}), [service]: { ...p, longest: chars } } })
}
// A service that refused a text (400/413). It is taken as "too long" only when the text was longer than anything
// the service has already taken: NVIDIA refused texts of 90 to 174 characters for other reasons, and every one of
// those used to shrink every later request to 160 characters, for good (the `ceiling` kept before this is not read).
export function tooLong(service, chars) {
  const p = settings.get().servicePlans?.[service] || {}
  if (chars <= (p.longest || 0)) return
  settings.set({ servicePlans: { ...(settings.get().servicePlans || {}), [service]: { ...p, cap: Math.max(RUN_LEAST, Math.floor(chars * 0.7)) } } })
}
export const ceilingOf = service => settings.get().servicePlans?.[service]?.cap

// ── pace ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// The gap between two requests to a service: grows by half (and a second) at each "too many", and shrinks by a
// twentieth after each answer, never under GAP_LEAST. Kept in memory, starting from what was learnt last time.
const GAP_LEAST = 400
const GAP_MOST = 30_000
const GAP_START = 1600
const GAP_STALE_MS = 6 * 3600 * 1000 // a rate-limit pause learnt hours ago must not stall a fresh session
const gaps = new Map()
export function gapOf(service) {
  if (!gaps.has(service)) {
    const p = settings.get().servicePlans?.[service]
    const fresh = p?.gap > 0 && p?.gapAt > 0 && Date.now() - p.gapAt < GAP_STALE_MS
    gaps.set(service, fresh ? p.gap : GAP_START)
  }
  return gaps.get(service)
}
export function paced(service, answer, retryAfterMs = 0) {
  let g = gapOf(service)
  if (answer === 'limited') g = Math.max(Math.min(GAP_MOST, g * 1.5 + 1000), retryAfterMs || 0)
  else if (answer === 'ok') g = Math.max(GAP_LEAST, g * 0.95)
  gaps.set(service, Math.round(g))
  if (answer === 'limited' || Math.random() < 0.05) { // written down now and then: where to start next time
    const all = { ...(settings.get().servicePlans || {}) }
    all[service] = { ...(all[service] || {}), gap: Math.round(g), gapAt: Date.now() }
    settings.set({ servicePlans: all })
  }
  return g
}
