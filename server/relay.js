// Relay for voice services a web page cannot call itself (they send no CORS allow-origin header): the app calls
// same-origin /api/<service>/* and a Function forwards it. Nothing is logged or stored.
const MAX_BODY = 1024 * 1024

const fail = (status, error) => new Response(JSON.stringify({ error }), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
})

// routes: { 'POST synthesize': upstreamUrl, … } · name: said when the service cannot be reached
export async function relay(request, { prefix, routes, name }) {
  const url = new URL(request.url)
  const sub = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : ''
  const route = `${request.method} ${sub}`
  if (!Object.hasOwn(routes, route)) return fail(404, 'Not found')
  const auth = request.headers.get('authorization')
  if (!auth || !/^Bearer\s+\S/.test(auth)) return fail(401, 'Missing or invalid Authorization header')
  const origin = request.headers.get('origin')
  if (origin) {
    let host = ''
    try { host = new URL(origin).host } catch { return fail(403, 'Forbidden') }
    if (host !== url.host) return fail(403, 'Forbidden')
  }
  if (+request.headers.get('content-length') > MAX_BODY) return fail(413, 'Body is larger than 1 MB')
  let body
  if (request.method === 'POST') {
    const buf = await request.arrayBuffer()
    if (buf.byteLength > MAX_BODY) return fail(413, 'Body is larger than 1 MB')
    body = buf
  }
  let up
  try {
    up = await fetch(routes[route] + url.search, {
      method: request.method,
      headers: {
        authorization: auth,
        ...(request.headers.has('accept') ? { accept: request.headers.get('accept') } : {}),
        ...(body !== undefined ? { 'content-type': request.headers.get('content-type') || 'application/json' } : {}),
      },
      body,
    })
  } catch {
    return fail(502, `Could not reach ${name}`)
  }
  return new Response(up.body, {
    status: up.status,
    headers: {
      'content-type': up.headers.get('content-type') || 'application/json', 'cache-control': 'no-store',
      ...(up.headers.has('retry-after') ? { 'retry-after': up.headers.get('retry-after') } : {}),
    },
  })
}
