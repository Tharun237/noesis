# NVIDIA voice failure — 20 December 2026

## Proven cause and limits

The authenticated NVIDIA speech path returns gateway timeouts before providing any WAV audio.
This happens directly against NVIDIA and through Noesis. No change to audio playback can recover
speech that the provider never sends. Global service outage versus an account-specific speech
backend problem is not established. Key rejection and rate limiting were not observed.

Both https://www.noesisaudio.com/version.json and https://noesis-777.pages.dev/version.json
returned version 1.0.187, build 2026-11-24T21:55:56.205Z. Local source was clean at 277fa1d.

Live probes, using the authorized credential from this thread without printing or persisting it:

- Noesis production GET `/api/nvidia-tts/list_voices`: HTTP 504, 62,353 ms, `error code: 504`.
- Noesis production POST `/api/nvidia-tts/synthesize`: HTTP 504, 62,234 ms, same body.
  Text: `This is a voice test.`, English Jason, LINEAR_PCM, 22050 Hz.
- Direct NVIDIA GET `/v1/audio/list_voices`, curl IPv4: HTTP 504, 62.140301 seconds.
- Healthy control, same credential: NVIDIA `/v1/models` HTTP 200, 126 ms.
- Invalid-credential control, speech endpoint: HTTP 401, 102 ms.
- The unauthenticated speech endpoint also responds immediately with 401.

NVIDIA's current example still documents the exact upstream configured in Noesis:
[official Magpie API example](https://build.nvidia.com/nvidia/magpie-tts-multilingual/api).
There is no evidence here supporting replacement of its endpoint or voice names.

## App fault repaired locally

`cloudSynthesize` treated all 5xx failures like quota failures and retried eight times inside
the single generation queue. Nine approximately 62-second attempts plus backoff can occupy
that queue for about 15 minutes. `library.js` then described the problem as a connection failure.
The fetch/body path had no deadline. The relay also discarded NVIDIA's Retry-After header.

- Bound NVIDIA voice-list and synthesis requests, including response bodies, to 60 seconds.
- Release the generation queue on NVIDIA 5xx/timeouts. Retry through the existing document
  scheduler after 30 seconds, or a longer provider Retry-After delay.
- Show a specific provider-unavailable message. Keep failed work pending, without storing silence.
- Forward Retry-After through the relay.
- Preserve 429 pacing/retries, full request sizing, speech sanitization, audio splitting/retention,
  and playback code. Keep cached voice choices when refreshing fails.

## Verification and remaining work

Regression tests use synthetic keys/responses. They cover 504 queue release, cached voice-list
retention, hung headers, hung bodies, successful WAV decoding with full sanitized text, relay
Retry-After forwarding, and 429 recovery with the same full request.

`npm test`: 355 passed, zero failures. `npm run build`: passed, including PWA generation.
Logs: `.qa-out/nvidia-repair-tests.log` and `.qa-out/nvidia-repair-build.log`.

## Authorized continuation: browser access granted

Ordinary Chrome access subsequently became available. The blocked isolated-browser command
was not retried or worked around. No permission rules were changed.

- Fresh direct Jason synthesis: HTTP 504 after 62,984 ms, zero response bytes.
- In the user's live Noesis browser, the saved credential matches the authorized handoff
  credential (compared without exposing it). It is configured for NVIDIA and Jason.
- A bounded browser synthesis using that saved credential and Noesis's own relay returned
  HTTP 504 after 62,085 ms, 16-byte gateway error, no audio.
- Opened the existing Jason document *The perfect theory* and pressed Play. Subsequent
  app synthesis requests captured statuses only: four 504 responses after 62,071, 62,061,
  62,090 and 62,892 ms. The player remained at 0:00; media session was paused. Restored
  speech generation and sustained playback were **not achieved**.
- Tested NVIDIA's documented `NVCF-POLL-SECONDS: 120` header on the same voice-list endpoint:
  HTTP 504 after 123,172 ms, empty body, `nvcf-status: errored`.
  NVIDIA request ID: `e2c0d931-7f92-4d11-b5fa-d83dc124e65b`.
  [NVIDIA invocation documentation](https://docs.nvidia.com/nvcf/overview/generic-http-function-invocation)
  describes this control. Increasing the wait did not produce a usable response; it was not
  added to the app.

Local production build served on localhost and opened in ordinary Chrome, with a synthetic
key and a synthetic HTTP 504 response: the initial patch exposed another proven fault. The
reader ignored the stage message and still displayed "Making the audio". Fixed this by routing
provider cooldowns through the existing timed reader-hold mechanism (`until` / `keyWaitOf`),
which automatically clears and retries. No reader layout or playback code changed.

Rebuilt and visually verified the corrected reader showing:
"NVIDIA is not responding. Retrying shortly. Audio already saved on this device still plays."
Screenshot: `.qa-out/nvidia-repair-local-outage.png`. This screenshot is a **synthetic outage
regression**, not evidence of recovered real speech. Tests remain 355/355 passing; build passes.

NVIDIA account investigation reached its sign-in modal: email entry and explicit Developer
Program / Technology Access Terms consent. This browser is not signed in to NVIDIA. No password,
consent or account change was supplied on the user's behalf. The NVIDIA tab is marked for handoff.
Account-specific speech entitlement/credits cannot be inspected until the user completes sign-in
and any required consent. This does not establish that account configuration caused the 504s.

Usable-app status: new NVIDIA/Jason audio is **not restored**. The local repair bounds failures,
shows the real blocker and releases the queue; it cannot supply the missing NVIDIA audio.
No paid fallback, replacement voice, new dependency, key change or deployment was made.

## After NVIDIA account sign-in

Account access is now available. Read-only account inspection found the key row named
`Noesis Audio` marked ACTIVE, expiring 14 November 2126. Its masked suffix matches the
authorized credential; no key was revealed, copied from the account, generated or rotated.
The organization is AETHERAL CATCH SEAFOODS and the profile states a limit of up to 40 rpm.
The inspected account/profile/API-key screens expose no credit balance or speech-specific
entitlement switch. Credit exhaustion is therefore **not proven**.

Correction to the earlier healthy control: `/v1/models` also returns HTTP 200 without
authentication. That endpoint alone does not prove key validity. A fresh authenticated control
against the currently listed `nvidia/nemotron-3.5-lightning-30b-a3b` model returned HTTP 200
in 1,405 ms with the requested `ready` reply. This was a diagnostic request, not a change to
Noesis's configured model or voice. An initial control against the old cached Nemotron Super
model returned HTTP 410, explicitly stating that model reached end of life; it was discarded
as a control rather than treated as evidence of key failure.

One fresh bounded normal Jason synthesis after account sign-in returned HTTP 504 after
62,531 ms, zero bytes, `nvcf-status: errored`. NVIDIA request ID:
`e415c8d1-89c3-40f5-b7cb-67c0acc080e0`. Unchanged long probes were not repeated.

New primary-source evidence: the signed-in
[Magpie Build page](https://build.nvidia.com/nvidia/magpie-tts-multilingual) explicitly says
the model is unavailable through the API and marks its Free Endpoint unavailable, while
download/self-hosting remains available. The public page independently shows the same status.
The older [Try API page](https://build.nvidia.com/nvidia/magpie-tts-multilingual/api) still
documents the original failing endpoint. This is a documented availability conflict, not
evidence of a replacement endpoint. A healthy comparison,
[Nemotron Lightning Build](https://build.nvidia.com/nvidia/nemotron-3.5-lightning-30b-a3b),
marks its Free Endpoint available and supplies working API instructions.

NVIDIA's own signed-in Magpie playground remained at Loading Voices on inspection; no
voice choice was available. Its initial Output label Completed is present even before a
request and is not speech-generation evidence. On the later inspection, Run was disabled and
the playground displayed a provider notice explaining that the model is currently unavailable
due to high levels of interest and asking the user to try later. This supports a provider
availability/capacity problem; the Build page's unavailable flag alone does not prove retirement.
A screenshot attempt of the Build page timed
out; no screenshot is claimed. The rendered text and independent public source were read.

Proven remaining blocker: the requested hosted Magpie/Jason speech endpoint provides no
audio and NVIDIA currently marks this model's free endpoint unavailable. Account sign-in,
active key status and successful authenticated chat do not restore speech access. Whether
the backend problem is temporary, retirement-related or account-specific internally is not
established; no provider incident announcement or account-specific denial was found.
Restoring the same requested voice requires NVIDIA to provide a working supported hosted
endpoint/access. No supported correction within the inspected account/configuration was found.

Existing local buffering/failure-handling repairs remain intact and undeployed. No further
code edits were warranted by the account findings. Sustained NVIDIA playback, pause/resume
and recovery remain untestable because actual speech generation is still unavailable.
