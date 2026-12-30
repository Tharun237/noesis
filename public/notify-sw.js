// Imported into the Workbox service worker (vite.config.js → workbox.importScripts).
// Tapping a "Ready to listen" notification focuses Noesis and opens that document.
self.addEventListener('notificationclick', e => {
  e.notification.close()
  const id = e.notification.data?.id
  if (!id) return
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const win = list[0]
    if (!win) return self.clients.openWindow(`/#open=${encodeURIComponent(id)}`)
    win.postMessage({ open: id })
    return win.focus()
  }))
})

// A browser whose kept page is missing, or asks for a script it does not have, cannot open Noesis at all, and a new
// version would wait politely behind it. Looked at before the new files arrive: then this version takes over at once.
self.addEventListener('install', e => e.waitUntil((async () => {
  if (!self.registration.active) return
  const name = (await caches.keys()).find(n => n.includes('-precache-'))
  const cache = await caches.open(name || 'none')
  const kept = await cache.keys()
  const paths = new Set(kept.map(k => new URL(k.url).pathname))
  const page = kept.find(k => new URL(k.url).pathname === '/index.html')
  const script = page && (await (await cache.match(page)).text()).match(/\/assets\/index-[^"]*\.js/)?.[0]
  if (!script || !paths.has(script)) await self.skipWaiting()
})()))
