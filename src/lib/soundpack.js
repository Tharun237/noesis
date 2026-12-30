// Prepared audio on its way from the device that made it to the customer's others, through their own Drive
// (soundshare.js). A pack is a run of consecutive sentences: [4 bytes: header length][JSON header][the audio].
// Its name says what it holds, so a device decides what to fetch without downloading anything. It starts with
// 'file:' so that a version of the app without this leaves it alone on a round (sync.js).
export const SOUND = 'file:snd:'
export const PACK_MAX = 1_200_000 // bytes: under one plain Drive write (sync.js PART)

export const soundName = ({ id, ver, voice, first, last, bytes }) =>
  SOUND + [id, ver, encodeURIComponent(voice), first, last, bytes].join(':')

export function parseSound(name) {
  const [id, ver, voice, first, last, bytes] = name.slice(SOUND.length).split(':')
  return { name, id, ver: +ver, voice: decodeURIComponent(voice), first: +first, last: +last, bytes: +bytes }
}

const TYPES = { Uint8Array, Uint16Array, Uint32Array }
export const recBytes = rec => Object.values(rec).reduce((n, v) => n + (ArrayBuffer.isView(v) ? v.byteLength : 0), 0)

export function pack(recs) {
  const blobs = []
  const head = recs.map(rec => Object.fromEntries(Object.entries(rec).map(([k, v]) => {
    if (!ArrayBuffer.isView(v)) return [k, v]
    blobs.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))
    return [k, { bin: v.constructor.name, n: v.byteLength }]
  })))
  const json = new TextEncoder().encode(JSON.stringify(head))
  const out = new Uint8Array(4 + json.length + blobs.reduce((n, b) => n + b.length, 0))
  new DataView(out.buffer).setUint32(0, json.length)
  out.set(json, 4)
  let at = 4 + json.length
  for (const b of blobs) { out.set(b, at); at += b.length }
  return out
}

export function unpack(buffer) {
  const len = new DataView(buffer).getUint32(0)
  let at = 4 + len
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, len))).map(rec => Object.fromEntries(Object.entries(rec).map(([k, v]) => {
    if (!v?.bin) return [k, v]
    const bytes = buffer.slice(at, at + v.n) // its own copy, from 0: a wider typed array needs that
    at += v.n
    return [k, new TYPES[v.bin](bytes)]
  })))
}

// The next run worth sending: made here and in no pack yet, from the listener's place on. → { first, last } | null
export function nextRun(n, from, made, covered) {
  let first = from
  while (first < n && !(made(first) && !covered(first))) first++
  if (first >= n) return null
  let last = first
  while (last + 1 < n && made(last + 1) && !covered(last + 1)) last++
  return { first, last }
}
