import { useEffect, useState } from 'react'
import { T } from '../theme.js'
import { useStore } from '../lib/store.js'
import { settings } from '../lib/settings.js'
import { toast } from '../lib/nav.js'
import { computerJob, prepareOnComputer, stopPreparing } from '../lib/library.js'
import { onPhone } from '../lib/computer.js'
import { askNotify, notifyAsked } from '../lib/ready.js'
import { waitWords } from '../lib/readiness-math.js'
import { Button, Progress } from './kit.jsx'

// What is made and still on its way to this device, and what it needs to arrive.
export function comingWords(job) {
  if (!(job?.comingSecs >= 60)) return null
  const on = onPhone() ? 'phone' : 'device', much = waitWords(job.comingSecs)
  if (!navigator.onLine) return { short: 'No internet', long: `${much} more of audio is made. Connect to the internet to download it.` }
  if (navigator.connection?.saveData) return { short: 'Data Saver is on', long: `${much} more of audio is made, but Data Saver is on, so this ${on} is not downloading it.` }
  return { short: `Downloading to this ${on}`, long: `Downloading to this ${on}: ${much} more of audio. Keep Noesis open.` }
}

const WORDS = {
  coming: ['Your computer is done'],
  ask: ['Make the whole audio now?'],
  ready: ['✓ Ready to listen', 'The rest of this book is made. Your computer can be off.'],
  working: ['● Your computer is working'],
  queued: ['Waiting its turn'],
  asked: ['Asked your computer', 'It starts within a few minutes if your computer is on.'],
  paused: ['Paused: your computer is not running', 'Nothing is broken. It carries on when your computer is on.'],
}

// The one place a book says whether its audio is being made on the customer's computer (computer.js).
export function ComputerCard({ d, doc }) {
  useStore(settings, s => s.voiceBase + s.voiceNames)
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 30_000); return () => clearInterval(t) }, [])
  const job = computerJob(d, doc)
  if (!job) return null
  const prepare = () => { if (!notifyAsked()) askNotify(); return prepareOnComputer(d.id).catch(e => toast(e.message)) }
  if (job.state === 'off') return <div style={{ marginBottom: 32 }}><Button onClick={prepare}>Prepare whole book on my computer</Button></div>
  const [head, said] = WORDS[job.state], coming = comingWords(job)
  const line = job.state === 'ask' ? `Your computer makes it: ${waitWords(job.work)} of its time. Then listen anywhere, even with it off.`
    : job.state === 'working' ? `Work left: ${waitWords(job.work)}. ${job.aheadSecs >= 60 ? `Ready to play now: ${waitWords(job.aheadSecs)}.` : 'The first minutes are being made.'}`
    : job.state === 'coming' ? (job.aheadSecs >= 60 ? `Ready to play now: ${waitWords(job.aheadSecs)}.` : 'The first minutes are arriving.')
    : job.state === 'queued' ? `Your computer is making “${job.after}” first. This one starts by itself after it. Press Play to hear it now.`
    : job.state === 'paused' && job.here ? 'The voice on this computer is not answering. Restart the computer and it carries on.'
    : said
  return (
    <div data-rise="0" role="status" style={{ padding: 18, borderRadius: T.r.lg, border: `1px solid ${job.state === 'paused' ? T.danger : T.border}`, background: T.surface, display: 'grid', gap: 12, marginBottom: 32 }}>
      <div style={{ fontSize: 16, fontWeight: 700 }}>{head}</div>
      {(job.state === 'working' || job.state === 'paused') && <Progress value={job.share} />}
      <div style={{ fontSize: 13, color: T.sub, lineHeight: 1.5 }}>{line}{job.state === 'ask' && job.replaces ? ' This replaces the audio already made for this book.' : ''}</div>
      {coming && <div style={{ fontSize: 13, color: T.text, lineHeight: 1.5 }}>{coming.long[0].toUpperCase() + coming.long.slice(1)}</div>}
      {job.state === 'ask' && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}><Button kind="primary" onClick={prepare}>Prepare whole book</Button><Button onClick={() => stopPreparing(d.id)}>Not now</Button></div>}
      {['working', 'queued', 'paused', 'asked'].includes(job.state) && <div><Button onClick={() => stopPreparing(d.id)}>Stop preparing</Button></div>}
    </div>
  )
}
