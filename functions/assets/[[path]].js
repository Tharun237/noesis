// A file of the app that is not on the server must be a plain "not found", never cached. Without this the host
// answered with the app's web page and the one-year cache rule meant for real files (public/_headers): a
// browser that asked a moment before a new version had arrived kept that answer, and showed a black screen
// for good (30 December 2026).
export async function onRequest({ next }) {
  const res = await next()
  if (!res.headers.get('content-type')?.startsWith('text/html')) return res
  return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } })
}
