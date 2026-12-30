// Audio made on the computer plays on the phone, through the customer's Drive.
//
//   node e2e/audio-share.mjs     (needs the dev server on 5180 with DEV_LOGIN=1, as sync.mjs does)
//
// A stand-in voice service on this machine plays the part of the voice that runs on the customer's laptop.
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const sleep = ms => new Promise(r => setTimeout(r, ms))
const who = `aud${Date.now().toString(36)}`
let fromPhone = 0
const failures = []
const check = (what, ok, detail = '') => { console.log(`${ok ? '  ✔' : '  ✖'} ${what}${detail ? ` — ${detail}` : ''}`); if (!ok) failures.push(what) }

function wav(seconds, rate = 24000) {
  const n = Math.round(seconds * rate), b = Buffer.alloc(44 + n * 2)
  b.write('RIFF'); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28)
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 8) * 9000), 44 + i * 2)
  return b
}
const voice = createServer((req, res) => {
  res.setHeader('access-control-allow-origin', '*')
  res.setHeader('access-control-allow-headers', '*')
  res.setHeader('access-control-allow-private-network', 'true')
  if (req.method === 'OPTIONS') return res.writeHead(204).end()
  if (/Android/.test(req.headers['user-agent'] || '')) fromPhone++
  let body = ''
  req.on('data', d => { body += d })
  req.on('end', () => res.writeHead(200, { 'content-type': 'audio/wav' }).end(wav(Math.max(1, JSON.parse(body).input.length / 15))))
}).listen(5077, '127.0.0.1')

async function device(name, options = {}) {
  const profile = `${tmpdir()}/noesis-aud-${name}`
  rmSync(profile, { recursive: true, force: true })
  const ctx = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, ...options })
  const page = ctx.pages()[0] || await ctx.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e).slice(0, 160)))
  await page.goto('http://localhost:5180/'); await page.waitForLoadState('networkidle'); await sleep(800)
  const lib = expr => page.evaluate(async expr => {
    const at = path => performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes(path)) || path
    const m = { library: await import(at('/src/lib/library.js')), sync: await import(at('/src/lib/sync.js')), settings: await import(at('/src/lib/settings.js')), share: await import(at('/src/lib/soundshare.js')), db: await import(at('/src/lib/db.js')) }
    return eval(expr)
  }, expr)
  const until = async (what, test, ms = 40000) => { const t0 = Date.now(); for (;;) { const v = await test(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`${name}: timed out waiting for ${what}`); await sleep(400) } }
  return { ctx, page, errors, lib, until }
}

const laptop = await device('laptop')
const phone = await device('phone', { userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Mobile Safari/537.36' })
try {
  await laptop.lib(`m.sync.devSignIn('${who}')`)
  await laptop.lib(`m.settings.settings.set({ voiceBase: 'http://127.0.0.1:5077/v1', voiceModel: 'test', voiceNames: 'calm' })`)
  const text = Array.from({ length: 40 }, (_, k) => `This is sentence number ${k + 1} of the shared book.`).join(' ')
  const id = await laptop.lib(`m.library.addDocument({ kind: 'text', name: 'Shared', title: 'Shared', text: ${JSON.stringify(text)} })`)
  await laptop.until('the text', () => laptop.lib(`m.library.getDoc('${id}')?.total > 0`))
  const total = await laptop.lib(`m.library.getDoc('${id}').total`)
  await sleep(3000)
  check('nothing is made with the computer voice until asked', (await laptop.lib(`m.db.db.audioKeys().then(k => k.length)`)) === 0)
  await laptop.lib('m.sync.flush()')

  // asked for on the phone, made on the laptop
  await phone.lib(`m.sync.devSignIn('${who}')`)
  await phone.until('the book on the phone', async () => { await phone.lib('m.sync.flush()'); return phone.lib(`m.library.loadDoc('${id}').then(c => !!c?.segs?.length)`) })
  const state = () => phone.lib(`m.library.loadDoc('${id}').then(c => m.library.computerJob(m.library.getDoc('${id}'), c)?.state)`)
  check('the phone offers to prepare the book', (await state()) === 'ask', await state())
  await phone.page.setViewportSize({ width: 390, height: 780 })
  await phone.page.evaluate(async id => (await import(performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('/src/lib/nav.js')))).go('reader', id), id)
  const shot = async name => { if (process.env.SHOTS) { await sleep(1500); await phone.page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) } }
  await shot('1-ask')
  await phone.page.getByRole('button', { name: 'Prepare whole book', exact: true }).click()
  await sleep(500); await shot('2-asked')
  check('after Prepare the phone says it asked the computer', (await state()) === 'asked', await state())
  await phone.lib('m.sync.flush()')
  await laptop.until('the laptop to make the audio', async () => { await laptop.lib('m.sync.flush()'); return laptop.lib(`m.library.getDoc('${id}').done >= ${total}`) }, 90000)
  await laptop.lib('m.share.share()')
  const packs = await laptop.lib(`m.sync.soundNames('file:snd:').length`)
  check('the laptop sends what it made', packs > 0, `${packs} pack(s), ${total} sentences`)
  // the audio is in their Drive and the phone cannot fetch it yet: it says it is downloading, not "paused"
  let blocked = 0
  await phone.page.route(/alt=media/, r => { blocked++; return r.abort() })
  await phone.lib('m.sync.flush()'); await phone.lib('m.share.share()')
  check('while it downloads the phone says so, though the computer is done', blocked > 0 && (await state()) === 'coming', `${await state()}, ${blocked} blocked`)
  await phone.lib(`(m.library.patch('${id}', { stage: 'Making the audio' }), 0)`)
  await shot('2b-downloading')
  const said = await phone.page.evaluate(() => document.body.innerText)
  check('in words, on the card', /Downloading to this phone: about .* more of audio/.test(said))
  await phone.page.unroute(/alt=media/)

  const got = await phone.until('the audio on the phone', async () => { await phone.lib('m.sync.flush()'); await phone.lib('m.share.share()'); return phone.lib(`m.db.db.audioKeys().then(k => k.filter(x => String(x).startsWith('${id}:')).length).then(n => n >= ${total} && n)`) })
  check('the phone plays what the laptop made', got >= total, `${got} of ${total} sentences`)
  check('the phone never asks the laptop-only voice', fromPhone === 0, `${fromPhone} requests`)
  check('the phone says it is ready', (await state()) === 'ready', await state())
  await shot('3-ready')

  // listened to the end: the packs are removed from their Drive
  await laptop.lib(`(m.library.patch('${id}', { pos: ${total} - 1, finished: true }), 0)`)
  await laptop.lib('m.share.share()')
  check('what has been listened to leaves their Drive', (await laptop.lib(`m.sync.soundNames('file:snd:').length`)) === 0)
  check('no errors on either device', !laptop.errors.length && !phone.errors.length, [...laptop.errors, ...phone.errors].join(' | '))
} finally {
  await laptop.ctx.close(); await phone.ctx.close(); voice.close()
}
process.exit(failures.length ? 1 : 0)
