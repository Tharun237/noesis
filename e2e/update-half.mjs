// A new version caught half-way through being published, or forced in while a second tab is open. Noesis must open.
//   node e2e/update-half.mjs
// 31 December 2026, Tharun's Chrome: the page of the last build was kept with the files of the new one; that page
// asks for a script that no longer exists, so nothing opened.
import { chromium } from 'playwright-core'
import { execSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'

const sleep = ms => new Promise(r => setTimeout(r, ms))
const build = () => execSync('npx vite build', { stdio: 'ignore' })
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' }
let stalePage = null, slow = false, failed = 0
const check = (name, ok, note = '') => { if (!ok) failed++; console.log(`  ${ok ? '✔' : '✖'} ${name}${note ? ` — ${note}` : ''}`) }
// as Cloudflare Pages serves it: /index.html is redirected to /
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (path === '/index.html') return void setTimeout(() => res.writeHead(308, { location: '/' }).end(), slow ? 9000 : 0)
  const file = 'dist' + (path === '/' ? '/index.html' : path)
  if (!existsSync(file) || statSync(file).isDirectory()) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPE[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(path === '/' && stalePage ? stalePage : readFileSync(file))
}).listen(4181)

if (!process.env.BUILT) build()
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const ctx = await browser.newContext()
const A = await ctx.newPage()
const open1 = async p => p.goto('http://localhost:4181/').then(() => p.waitForFunction(() => document.querySelector('#root')?.childElementCount > 0, null, { timeout: 8000 })).then(() => true, e => String(e.message).split('\n')[0])
const opens = async p => { const r = await open1(p); return r === true || !/interrupted|destroyed|ERR_ABORTED/.test(r) ? r : (await sleep(3000), open1(p)) } // the app may be reloading into a new version
const running = p => p.evaluate(() => [...document.scripts].map(s => s.src).find(s => s.includes('/index-')))
const scriptOf = html => String(html).match(/assets\/index-[^"]*\.js/)[0]
const say = (what, r) => check(what, r === true, r === true ? '' : r)
// asks for the new worker and lets it take over, as "Update now" does
const take = p => p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update().catch(() => {}); await new Promise(x => setTimeout(x, 5000)); r.waiting?.postMessage({ type: 'SKIP_WAITING' }); await new Promise(x => setTimeout(x, 1500)) }).catch(() => {})
try {
  await opens(A); await A.evaluate(() => navigator.serviceWorker.ready); await sleep(3000); await opens(A)
  // 1. the new worker arrives while the page served is still the last build's
  stalePage = readFileSync('dist/index.html')
  build()
  await take(A)
  say('half-published: Noesis still opens', await opens(A))
  stalePage = null
  await sleep(3000); await opens(A); await sleep(6000) // a person's pace: reloading in the same instant as the switch can hang that one load in Chrome
  await take(A); await sleep(2000)
  say('fully published: it opens', await opens(A))
  check('and it is the new version', (await running(A).catch(() => '')).endsWith(scriptOf(readFileSync('dist/index.html'))))
  // 2. a browser already left without its page: the next version puts it right by itself
  await A.evaluate(async () => { const c = await caches.open((await caches.keys()).find(k => k.includes('precache'))); for (const k of await c.keys()) if (/index\.html/.test(k.url)) await c.delete(k) })
  build()
  await A.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update()); await sleep(6000)
  say('a browser already broken is repaired by the next version', await opens(A))
  // 3. two tabs, and a version so slow to arrive that a launch loads it directly
  const B = await ctx.newPage(); await opens(B)
  const was = await running(A)
  slow = true
  build()
  await sleep(2000)
  await A.evaluate(l => localStorage.setItem('noesis.update.stuck', l), JSON.parse(readFileSync('dist/version.json', 'utf8')).build)
  await opens(A)
  let now = was
  for (const end = Date.now() + 25_000; now === was && Date.now() < end; await sleep(500)) now = await running(A).catch(() => was) // asked again while it reloads
  check('loaded directly, the first tab has the new version', now?.endsWith(scriptOf(readFileSync('dist/index.html'))))
  say('and the other tab still opens', await opens(B))
} finally { await browser.close(); server.close() }
process.exit(failed ? 1 : 0)
