// Relay to NVIDIA's hosted Magpie multilingual TTS (plain HTTPS, no gRPC); the rules are in server/relay.js.
// NVIDIA may change this address; it lives in this ONE constant.
import { relay } from '../../../server/relay.js'

const UPSTREAM = 'https://877104f7-e885-42b9-8de8-f6e4c6303969.invocation.api.nvcf.nvidia.com/v1/audio'

export const handleNvidiaTts = request => relay(request, {
  prefix: '/api/nvidia-tts/', name: 'NVIDIA',
  routes: { 'POST synthesize': `${UPSTREAM}/synthesize`, 'GET list_voices': `${UPSTREAM}/list_voices` },
})

export const onRequest = ({ request }) => handleNvidiaTts(request)
