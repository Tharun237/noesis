import { defineConfig } from 'vite'
import { execSync } from 'node:child_process'
import { PLAIN_PAGES } from './tools/pages.mjs' // writes the plain search pages into public/ as it is read, and names them
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { VitePWA } from 'vite-plugin-pwa'
import { handleFetch } from './functions/api/fetch.js'
import { handleRime } from './functions/api/rime/[[path]].js'
import { handleDevDrive } from './server/devdrive.js'
import { handleAuth } from './server/auth.js'
import pkg from './package.json' with { type: 'json' }

// This build's stamp: shown in Settings, and written to /version.json so a running app can ask what the newest
// build is without asking its own service worker (src/lib/updates.js).
const BUILD = new Date().toISOString()
// The version: the first two numbers are set by hand in package.json (1.0: launched, October 2026); the third is
// how many changes have been made to Noesis in all, counted by git, so every release has a number of its own
// without anybody remembering to raise it. (It stood at 0.1.0 from the first day to the launch.)
const changes = (() => { try { return execSync('git rev-list --count HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return '' } })()
const VERSION = /^\d+$/.test(changes) ? `${pkg.version.split('.').slice(0, 2).join('.')}.${changes}` : pkg.version
const versionFile = {
  name: 'noesis-version',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD, version: VERSION }) }) },
}

// Cross-origin isolation unlocks SharedArrayBuffer → multithreaded WASM inference.
// `credentialless` (not require-corp) so model downloads from huggingface.co still work.
// Production gets the same headers from public/_headers (Cloudflare Pages).
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

// Dev only: serve the exact handlers Cloudflare Pages runs in production (their settings come from
// .dev.vars through wrangler), plus a stand-in for Google Drive so sync can be run and tested without Google.
const apiInDev = {
  name: 'noesis-api',
  async configureServer(server) {
    const { getPlatformProxy } = await import('wrangler')
    const { env } = await getPlatformProxy()
    const route = (path, handler) => server.middlewares.use(path, async (req, res) => {
      const chunks = []
      // A browser closed half-way through sending (a test closes the laptop mid-upload) ends the request: there
      // is no one to answer. Uncaught, it stopped the whole dev server.
      try { for await (const c of req) chunks.push(c) } catch { return }
      const body = chunks.length ? Buffer.concat(chunks) : undefined
      const r = await handler(new Request('http://localhost' + req.originalUrl, { method: req.method, headers: req.headers, body }), env)
      res.statusCode = r.status
      r.headers.forEach((v, k) => res.setHeader(k, v))
      res.end(Buffer.from(await r.arrayBuffer()))
    })
    route('/api/fetch', req => handleFetch(req))
    route('/api/auth', handleAuth)
    route('/api/rime', handleRime)
    route('/api/devdrive', handleDevDrive)
  },
}

// the plain pages people arrive at from a search (tools/pages.mjs): files of their own, not screens of the app
const PLAIN = new RegExp(`^/(${PLAIN_PAGES.join('|')})(/|$|\\.html$)`)

export default defineConfig({
  plugins: [
    react(),
    apiInDev,
    versionFile,
    VitePWA({
      registerType: 'prompt', // we choose a safe moment to switch versions (src/lib/updates.js)
      injectRegister: false,
      includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png', 'icon.svg'],
      manifest: {
        id: '/',
        name: 'Noesis',
        short_name: 'Noesis',
        description: 'Listen deeper. Any document as natural audio, generated on your own device.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#000000',
        theme_color: '#000000',
        categories: ['education', 'productivity', 'books'],
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Android "Share → Noesis" for links and text.
        share_target: { action: '/', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } },
        // Desktop: "Open with → Noesis" for documents.
        file_handlers: [{
          action: '/',
          accept: {
            'application/pdf': ['.pdf'],
            'application/epub+zip': ['.epub'],
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
            'text/markdown': ['.md'],
            'text/plain': ['.txt'],
            'text/html': ['.html', '.htm'],
          },
        }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2,mjs}'],
        globIgnores: ['pdfjs/**', 'dict/**', 'ort/**', 'espeak/**', 'translate/**'],
        importScripts: ['notify-sw.js'],
        // The page must be THIS build's: fetched while a release was still spreading, the last build's page was kept
        // with the new files, and it asked for a script that no longer existed. A page that does not match fails the
        // install; the version in use stays, and the next check tries again.
        manifestTransforms: [entries => ({ warnings: [], manifest: entries.map(e => e.url !== 'index.html' ? e
          : { ...e, integrity: 'sha384-' + createHash('sha384').update(readFileSync('dist/index.html')).digest('base64') }) })],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/api\//, /^\/privacy/, /^\/listen-to-pdf/, /^\/alternatives/, PLAIN, /^\/robots\.txt$/, /^\/sitemap\.xml$/], // the privacy page is a file of its own, not a screen of the app
        // Voices are cached by the voice worker itself (Cache Storage 'noesis-voices').
        runtimeCaching: [{
          // The 11 MB ONNX runtime WASM is too big to precache; cache it the first time the engine loads.
          urlPattern: ({ url }) => url.pathname.endsWith('.wasm'),
          handler: 'CacheFirst',
          options: { cacheName: 'noesis-wasm' },
        }, {
          // pdf.js CMaps / standard fonts / image decoders (self-hosted under /pdfjs/), cached on first use.
          urlPattern: ({ url }) => ['/pdfjs/', '/dict/', '/ort/', '/espeak/'].some(p => url.pathname.startsWith(p)),
          handler: 'CacheFirst',
          options: { cacheName: 'noesis-pdfjs' },
        }, {
          // The free-book catalogue (tools/books.mjs): shown from what was kept, refreshed behind it, so Books opens
          // offline once it has been seen. The index is named by its build day, so the old one simply ages out.
          // home.json names the index of its own build, so it is asked for new first (an old one pointed at an index
          // the next build had removed); the index and the subject files keep their names until the next build.
          urlPattern: ({ url }) => url.pathname === '/books/home.json',
          handler: 'NetworkFirst',
          options: { cacheName: 'noesis-books-home', networkTimeoutSeconds: 4 },
        }, {
          urlPattern: ({ url }) => url.pathname.startsWith('/books/'),
          handler: 'StaleWhileRevalidate',
          options: { cacheName: 'noesis-books', expiration: { maxEntries: 120 } }, // the index and every subject file (101)
        }],
      },
    }),
  ],
  define: { __APP_VERSION__: JSON.stringify(VERSION), __APP_BUILD__: JSON.stringify(BUILD) },
  worker: { format: 'es' },
  server: { headers: isolation },
  preview: { headers: isolation },
  // Motion is a file of its own: the app's own code can then change without the customer fetching the
  // animation library again (and where the bundler puts it no longer depends on what happens to import what).
  build: { target: 'es2022', rollupOptions: { output: { manualChunks: id => (/node_modules[\/](framer-motion|motion-dom|motion-utils|motion)[\/]/.test(id) ? 'motion' : undefined) } } },
})
