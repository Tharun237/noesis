// Audio made on one device, played on the others (Tharun, 30 December 2026). A voice that runs on the laptop
// cannot be asked from a phone, and a billed voice should not be paid for twice. So a device sends what it has
// made of such a book, from where the customer is, to their own Drive; the others take it; what has been
// listened to is removed. Every device does the same: whichever has audio the folder lacks sends it.
import { db } from './db.js'
import { signedIn, flush, hosting, soundNames, soundAt, putSound, getSound, dropSound } from './sync.js'
import { SOUND, PACK_MAX, soundName, parseSound, pack, unpack, recBytes, nextRun } from './soundpack.js'

const SHARED = /^(oa|rm):/
const ROOM = 500_000_000 // the most this takes of their Drive: about 35 hours
const KEEP_BEHIND = 20 // sentences kept behind the listener, for a skip back
const SHORTEST_S = 60 // a shorter run waits for more, unless the book ends there
const EVERY_MS = 30_000
const AT_ONCE = 4 // packs fetched together: one by one, most of the time was waiting for Drive to answer

let api = null // { docs(), loadDoc(id), made(id), arrived(id, idxs, recs), matches(doc, rec) } — library.js
let running = false

export function startSoundShare(library) {
  if (api) return
  api = library
  let tick = 0
  setInterval(async () => {
    // minimised, sync does not look by itself, and a request from the phone must still arrive
    if (++tick % 4 === 0 && document.visibilityState === 'hidden' && hosting()) await flush()
    void share()
  }, EVERY_MS)
  // a phone fetches only while the app is open: it starts at once, not half a minute later
  setTimeout(share, 4000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(share, 2000) })
}

export async function share() {
  if (!api || running || !signedIn() || !navigator.onLine || navigator.connection?.saveData) return
  running = true
  try {
    const packs = soundNames(SOUND).map(parseSound)
    let used = packs.reduce((n, p) => n + p.bytes, 0)
    // packs of a book that is no longer in the library go after a week (it may just not have arrived here yet)
    const known = new Set(api.docs().map(d => d.id))
    for (const p of packs) if (!known.has(p.id) && Date.now() - soundAt(p.name) > 7 * 86_400_000) { await dropSound(p.name); used -= p.bytes }
    // the book listened to last goes first
    for (const d of [...api.docs()].sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0))) {
      const mine = packs.filter(p => p.id === d.id)
      const wanted = SHARED.test(d.voice || '') && !d.archived && !d.finished && (d.status === 'voicing' || d.status === 'ready')
      const pos = d.pos || 0
      const live = []
      for (const p of mine) {
        if (wanted && p.voice === d.voice && p.ver === (d.contentVer || 0) && p.last >= pos - KEEP_BEHIND) live.push(p)
        else { await dropSound(p.name); used -= p.bytes }
      }
      if (!wanted || !(d.lastPlayed || d.prepare || live.length)) continue
      const c = await api.loadDoc(d.id)
      if (!c) continue
      const made = api.made(d.id)
      const line = live.filter(p => p.last >= pos).sort((a, b) => a.first - b.first) // nearest the listener first
      const fetched = await Promise.allSettled(Array.from({ length: AT_ONCE }, async () => { for (let p; (p = line.shift());) await take(d, p, made) }))
      const failed = fetched.find(r => r.status === 'rejected')
      if (failed) throw failed.reason
      const covered = i => live.some(p => i >= p.first && i <= p.last)
      let from = Math.max(0, pos)
      while (used < ROOM) {
        const run = nextRun(c.segs.length, from, i => made.has(i), covered)
        if (!run) break
        const sent = await send(d, c, run, made)
        if (!sent.name) { from = sent.next; continue }
        live.push(sent); used += sent.bytes
        from = sent.last + 1
      }
    }
  } catch (e) {
    if (!e.signedOut) console.warn('Audio could not be shared:', e) // the next round tries again
  } finally { running = false }
}

async function take(d, p, made) {
  let missing = false
  for (let i = p.first; i <= p.last && !missing; i++) missing = !made.has(i)
  if (!missing) return
  const buffer = await getSound(p.name)
  if (!buffer) return
  const idxs = [], recs = []
  for (const [k, rec] of unpack(buffer).entries()) {
    const i = p.first + k
    if (made.has(i) || !api.matches(d, rec)) continue
    await db.putAudio(d.id, i, rec)
    idxs.push(i); recs.push(rec)
  }
  if (idxs.length) api.arrived(d.id, idxs, recs)
}

// → the pack sent, or { next: where to look from } when nothing was
async function send(d, c, run, made) {
  const recs = []
  let bytes = 0, secs = 0, i = run.first
  for (; i <= run.last && bytes < PACK_MAX; i++) {
    const rec = await db.getAudio(d.id, i)
    // another voice's ends the pack before it; one the voice would not say goes too, or the player elsewhere waits on it
    if (!rec || !api.matches(d, rec)) break
    if (recs.length && bytes + recBytes(rec) > PACK_MAX) break
    recs.push(rec); bytes += recBytes(rec); secs += rec.dur
  }
  if (!recs.length) return { next: run.first + 1 }
  if (secs < SHORTEST_S && bytes < PACK_MAX / 2 && i < c.segs.length && !made.has(i)) return { next: run.last + 1 }
  const body = pack(recs)
  const p = { id: d.id, ver: d.contentVer || 0, voice: d.voice, first: run.first, last: run.first + recs.length - 1, bytes: body.length }
  const name = soundName(p)
  await putSound(name, body)
  return { ...p, name }
}
