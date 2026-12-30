// A careless listener: hops between books, taps things twice, closes the app, kills the voice.
//
//   node e2e/caveman.mjs     (needs the dev server on 5180 with DEV_LOGIN=1)
//
// A stand-in voice notes which book every request is for, so what gets made, and in what order, can be read off.
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const sleep = ms => new Promise(r => setTimeout(r, ms))
let asked = [] // { book, n: sentence numbers }
let voiceDown = false

function speech(sentences, rate = 24000) {
  const parts = sentences.flatMap(s => {
    const tone = Buffer.alloc(Math.round(Math.max(1, s.length / 15) * rate) * 2)
    for (let i = 0; i < tone.length / 2; i++) tone.writeInt16LE(Math.round(Math.sin(i / 8) * 9000), i * 2)
    return [tone, Buffer.alloc(rate)]
  })
  const data = Buffer.concat(parts), h = Buffer.alloc(44)
  h.write('RIFF'); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28)
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40)
  return Buffer.concat([h, data])
}
const voice = createServer((req, res) => {
  res.setHeader('access-control-allow-origin', '*'); res.setHeader('access-control-allow-headers', '*')
  res.setHeader('access-control-allow-private-network', 'true')
  if (req.method === 'OPTIONS') return res.writeHead(204).end()
  if (voiceDown) return req.socket.destroy()
  let body = ''
  req.on('data', d => { body += d })
  req.on('end', async () => {
    const text = JSON.parse(body).input
    const found = [...text.matchAll(/(\w+) line (\d+)/g)]
    if (found.length) asked.push({ book: found[0][1], n: found.map(m => +m[2]) })
    await sleep(900) // a slow voice
    res.writeHead(200, { 'content-type': 'audio/wav' }).end(speech(text.split(/(?<=\.)\s+/)))
  })
}).listen(5078, '127.0.0.1')

const profile = `${tmpdir()}/noesis-caveman`
rmSync(profile, { recursive: true, force: true })
const ctx = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] })
const errors = []
async function open(page) {
  page.on('pageerror', e => errors.push(String(e).slice(0, 160)))
  await page.goto('http://localhost:5180/'); await page.waitForLoadState('networkidle'); await sleep(800)
  return page
}
let page = await open(ctx.pages()[0] || await ctx.newPage())
const lib = (expr, p = page) => p.evaluate(async expr => {
  const at = path => performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes(path)) || path
  const m = { library: await import(at('/src/lib/library.js')), player: await import(at('/src/lib/player.js')), settings: await import(at('/src/lib/settings.js')) }
  return eval(expr)
}, expr)
const until = async (test, ms = 60000) => { const t0 = Date.now(); for (;;) { const v = await test(); if (v) return v; if (Date.now() - t0 > ms) return false; await sleep(300) } }

await lib("m.settings.settings.set({ voiceBase: 'http://127.0.0.1:5078/v1', voiceModel: 'test', voiceNames: 'calm, expressive' })")
async function book(name, lines) {
  const text = Array.from({ length: lines }, (_, k) => `${name} line ${k + 1} of this book goes on for a little while so that it takes some time.`).join(' ')
  const id = await lib(`m.library.addDocument({ kind: 'text', name: '${name}', title: '${name}', voice: 'oa:calm', text: ${JSON.stringify(text)} }, { voice: 'oa:calm' })`)
  await until(() => lib(`m.library.getDoc('${id}')?.total > 0`))
  await lib(`m.library.changeVoice('${id}', 'oa:calm')`)
  return id
}
const prepare = id => lib(`m.library.prepareOnComputer('${id}')`)
const done = id => lib(`m.library.getDoc('${id}')?.done || 0`)
const order = () => asked.map(a => a.book).filter((b, i, all) => b !== all[i - 1]).join(' → ') || 'nothing'
const twice = () => { const seen = new Map(); for (const a of asked) for (const n of a.n) seen.set(a.book + n, (seen.get(a.book + n) || 0) + 1); return [...seen.values()].filter(v => v > 1).length }
const results = []
async function scene(title, run) {
  asked = []; voiceDown = false
  try { results.push(`${title}\n     → ${await run()}`) } catch (e) { results.push(`${title}\n     → the simulation itself failed: ${e.message.slice(0, 200)}`) }
  // tidy: nothing from one scene carries into the next
  await lib("(m.player.player.get().playing && m.player.toggle(), 0)")
  await lib("Promise.all(m.library.library.get().docs.map(d => m.library.deleteDoc(d.id))).then(() => 0)")
  await sleep(1500)
}

await scene('1. Adds a book and only looks at it', async () => {
  const a = await book('Alpha', 100)
  await lib(`m.player.open('${a}', { autoplay: false })`)
  await sleep(5000)
  return `made: ${await done(a)} sentences. Asked the voice for: ${order()}`
})
await scene('2. Prepares a long book, then prepares a short one', async () => {
  const a = await book('Alpha', 300), b = await book('Bravo', 60)
  await prepare(a); await sleep(2500); await prepare(b)
  await until(async () => (await done(a)) >= 300 && (await done(b)) >= 60, 90000)
  return `order: ${order()}; sentences made twice: ${twice()}`
})
await scene('3. While preparing, opens another book without pressing Play', async () => {
  const a = await book('Alpha', 300), b = await book('Bravo', 100)
  await prepare(a); await sleep(2500)
  await lib(`m.player.open('${b}', { autoplay: false })`)
  await sleep(6000)
  return `order: ${order()}; other book made: ${await done(b)}`
})
await scene('4. While preparing, plays another book, then pauses it', async () => {
  const a = await book('Alpha', 400), b = await book('Bravo', 200)
  await prepare(a); await sleep(2500)
  await lib(`m.player.open('${b}', { autoplay: true })`)
  await sleep(6000)
  await lib("(m.player.player.get().playing && m.player.toggle(), 0)")
  await sleep(6000)
  return `order: ${order()}; prepared ${await done(a)}/400, other ${await done(b)}/200`
})
await scene('4b. Presses Play on a book with nothing made yet', async () => {
  const b = await book('Bravo', 200)
  await lib(`m.player.open('${b}', { autoplay: true })`)
  const ok = await until(() => lib('m.player.player.get().t > 0.2 || (m.player.player.get().playing && !m.player.player.get().waiting)'), 30000)
  return `${ok ? 'sound started' : 'nothing happened'}; made ${await done(b)}`
})
await scene('5. Taps Prepare and Stop again and again', async () => {
  const a = await book('Alpha', 200)
  for (let k = 0; k < 5; k++) { await prepare(a); await sleep(300); await lib(`(m.library.stopPreparing('${a}'), 0)`); await sleep(300) }
  await prepare(a)
  await until(async () => (await done(a)) >= 200)
  return `finished ${await done(a)}/200; sentences made twice: ${twice()}`
})
await scene('6. The voice dies in the middle and comes back', async () => {
  const a = await book('Alpha', 200)
  await prepare(a); await sleep(2000)
  voiceDown = true; await sleep(8000)
  const said = await lib(`m.library.loadDoc('${a}').then(c => m.library.computerJob(m.library.getDoc('${a}'), c)?.state)`)
  const stuckAt = await done(a)
  voiceDown = false
  const ok = await until(async () => (await done(a)) >= 200, 120000)
  return `while dead the book said "${said}" at ${stuckAt}/200; ${ok ? 'carried on by itself and finished' : `still stuck at ${await done(a)}/200`}`
})
await scene('7. Closes the app in the middle and opens it again', async () => {
  const a = await book('Alpha', 300)
  await prepare(a); await sleep(3000)
  const before = await done(a)
  await page.reload(); await page.waitForLoadState('networkidle'); await sleep(1500)
  const ok = await until(async () => (await done(a)) >= 300, 90000)
  return `had ${before} before closing; ${ok ? 'finished' : `stopped at ${await done(a)}`}; sentences made twice: ${twice()}`
})
await scene('8. Opens a second window while preparing', async () => {
  const a = await book('Alpha', 300)
  await prepare(a); await sleep(1500)
  const second = await open(await ctx.newPage())
  await until(async () => (await done(a)) >= 300, 90000)
  await second.close()
  return `sentences made twice: ${twice()} of 300`
})
await scene('9. Deletes the book being prepared, with another waiting', async () => {
  const a = await book('Alpha', 300), b = await book('Bravo', 340)
  await prepare(a); await prepare(b); await sleep(3000)
  await lib(`m.library.deleteDoc('${a}')`)
  const ok = await until(async () => (await done(b)) >= 340, 90000)
  return `order: ${order()}; the waiting book ${ok ? 'finished' : 'stalled'}`
})
await scene('10. Jumps far ahead in the book being prepared', async () => {
  const a = await book('Alpha', 400)
  await prepare(a); await sleep(2500)
  await lib(`m.player.open('${a}', { autoplay: false }).then(() => m.player.seekTo(300))`)
  await sleep(6000)
  const ns = asked.flatMap(x => x.n)
  return `after the jump it is making around sentence ${ns.at(-1)}; skipped ones made: ${ns.filter(n => n > 150 && n < 300).length}`
})

console.log(results.join('\n'))
console.log(errors.length ? `page errors: ${errors.join(' | ')}` : 'no page errors')
await ctx.close(); voice.close(); process.exit(0)
