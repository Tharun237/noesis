// Relay to Rime (the Coda voices); the rules are in server/relay.js. Rime's speech endpoint and voice catalogue
// do not accept requests from a web page. The customer's own Rime key travels with each request and is not kept.
import { relay } from '../../../server/relay.js'

export const handleRime = request => relay(request, {
  prefix: '/api/rime/', name: 'Rime',
  routes: { 'POST speech': 'https://coda.api.rime.ai/', 'GET voices': 'https://users.rime.ai/data/voices/voice_details.json' },
})

export const onRequest = ({ request }) => handleRime(request)
