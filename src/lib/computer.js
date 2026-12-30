// Preparing a whole book on the customer's own computer (Tharun, 30 December 2026). A voice that runs there is
// slow, so nothing is made with it unless asked: the Prepare button on a book (here or on the phone), or Play on
// the computer itself. And the listener is always told which it is (working, not running, ready): silence with
// no reason reads as "it is broken".
export const isLocalAddress = base => /^https?:\/\/(localhost|127\.|\[::1\])/i.test(String(base || '').trim())
// A computer can keep one unseen browser whose whole job is preparing (?making=background, opened at sign-in).
// The customer's own browser on that computer is then told ?making=viewer: it makes only what is being played.
export function makingRole() {
  try {
    const asked = new URLSearchParams(globalThis.location?.search || '').get('making')
    if (asked === 'background' || asked === 'viewer') localStorage.setItem('noesis.making', asked)
    return localStorage.getItem('noesis.making')
  } catch { return null }
}
export const onPhone = () => /Android|iPhone|iPad/i.test(globalThis.navigator?.userAgent || '')
export const QUIET_MS = 15 * 60_000 // a computer not heard from for this long is taken to be off

// → 'ask' | 'off' | 'ready' | 'working' | 'queued' | 'asked' | 'paused' | 'coming'
// prepare: when it was asked for (0 = "Not now", undefined = never asked). left: sentences still to make from the
// listener's place. heard: when the computer last sent audio. here: this device is the computer; stuck: its voice
// is not answering.
// coming: all of it is made, and part is still on its way from their Drive to this device.
export function computerState({ prepare, left, coming, heard = 0, here, stuck, queued, now }) {
  if (!left) return coming ? 'coming' : 'ready'
  if (prepare === undefined) return 'ask'
  if (!prepare) return 'off'
  if (queued && !(here && stuck)) return 'queued'
  if (here) return stuck ? 'paused' : 'working'
  if (heard && now - heard < QUIET_MS) return 'working'
  return now - prepare < QUIET_MS ? 'asked' : 'paused'
}
