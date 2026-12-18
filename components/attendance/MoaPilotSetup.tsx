import React, { useEffect, useState } from 'react'
import MoaFaceDiagnostics from './MoaFaceDiagnostics'
import MoaVolunteers from './MoaVolunteers'
import { channelRpc } from '../../services/attendanceChannels'

type Status = { revision: string; pendingUntil?: string; code?: string; expires?: string }
const date = (value: string) => new Date(value).toLocaleString('en-PH', {
  timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
})
const primary = 'min-h-11 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50'
const secondary = 'min-h-11 rounded-xl border border-indigo-200 px-4 py-2 text-sm font-semibold text-indigo-800 dark:text-indigo-200'

export default function MoaPilotSetup() {
  const [status, setStatus] = useState<Status>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [visible, setVisible] = useState(false)
  const [allowed, setAllowed] = useState(true)
  async function run(action: 'status' | 'issue' | 'renew' | 'release' = 'status') {
    if (busy) return
    setBusy(true)
    setConfirm(false)
    setError('')
    setVisible(false)
    try {
      const next = await channelRpc<Status>('moa_pilot_admin', {p_action:action, p_revision:status?.revision ?? null})
      setStatus(next)
      setVisible(Boolean(next.code) && !document.hidden)
    } catch (e) {
      const message = (e as Error).message
      if (message.includes('MOA attendance administrator access required')) setAllowed(false)
      else setError('Could not confirm the setup status. Refresh before trying again.')
    } finally { setBusy(false) }
  }
  useEffect(() => {
    void run()
    const hide = () => { if (document.hidden) setVisible(false) }
    document.addEventListener('visibilitychange',hide)
    return () => document.removeEventListener('visibilitychange',hide)
  },[])
  useEffect(() => {
    if (!status?.pendingUntil || busy) return
    const timer = setInterval(async () => {
      if(document.hidden) return
      try {
        const next = await channelRpc<Status>('moa_pilot_admin')
        setStatus(old => old?.revision === status.revision && (old.revision !== next.revision || !next.pendingUntil) ? next : old)
      } catch { setVisible(false) }
    },10000)
    return () => clearInterval(timer)
  },[status,busy])
  if (!allowed) return null
  return <section id="moa-pilot" className="scroll-mt-24 rounded-2xl border border-indigo-200 bg-white p-5 dark:border-indigo-800 dark:bg-slate-800">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-bold">Gootopia MOA · iPad test</h2>
      <a className="font-semibold text-indigo-700 underline dark:text-indigo-200" href="/punch-station/" target="_blank" rel="noopener noreferrer">Open Punch Station</a>
    </div>
    <p className="my-3 text-sm">On the signed-out iPad, open <strong>{window.location.origin}/punch-station/</strong> in Safari. Add it to the Home Screen and launch the icon. In iPad setup, choose Pair iPad. This test never submits attendance or payroll.</p>
    {error && <p className="mb-2 text-red-700" role="alert">{error}</p>}
    {status && <div className="mb-3 rounded-xl bg-indigo-50 p-4 text-indigo-950" role="status">
      {status.expires ? <strong>One iPad paired · Renew by {date(status.expires)} Manila time</strong>
        : status.pendingUntil ? <>
          <p>Enter this single-use code on the iPad by {date(status.pendingUntil)} Manila time.</p>
          {status.code && <div className="mt-2 flex flex-wrap items-center gap-3">
            <code className="text-lg font-bold tracking-wider">{visible ? status.code.match(/.{4}/g)?.join(' ') : '•••• •••• •••• ••••'}</code>
            <button className="min-h-11 font-semibold underline" onClick={()=>setVisible(v=>!v)}>{visible?'Hide':'Show code'}</button>
          </div>}
          <p className="text-sm">A new code cancels the previous one. Keep it private.</p>
        </> : <strong>No iPad paired. Generate a code when the iPad is ready.</strong>}
    </div>}
    <div className="flex flex-wrap items-center gap-2">
      {confirm ? <>
        <span>Unpair this iPad? This cancels codes, ends any volunteer pilot and erases its face keys and test punches.</span>
        <button className={primary} onClick={()=>run('release')}>Release pairing</button>
        <button className={secondary} onClick={()=>setConfirm(false)}>Cancel</button>
      </> : <>
        {status && !error && (status.expires
          ? <button className={primary} disabled={busy} onClick={()=>run('renew')}>Renew for 30 days</button>
          : <button className={primary} disabled={busy} onClick={()=>run('issue')}>{status.pendingUntil?'Replace setup code':'Generate setup code'}</button>)}
        <button className={secondary} disabled={busy} onClick={()=>run()}>{busy?'Checking…':'Refresh status'}</button>
        {(status?.expires || status?.pendingUntil) && <button className="min-h-11 px-3 text-red-700 dark:text-red-300" disabled={busy} onClick={()=>setConfirm(true)}>{status.expires?'Unpair iPad':'Cancel code'}</button>}
      </>}
    </div>
    {status&&!busy&&!error&&<MoaFaceDiagnostics key={status.revision} revision={status.revision}/>}
    {status?.expires&&<details className="mt-4 rounded-xl border border-indigo-100 p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Check the camera before enrollment</summary>
      <ol className="ml-5 mt-2 list-decimal space-y-1">
        <li>On the paired iPad, choose <strong>Start station test</strong> and <strong>Run camera checks</strong>. Stay in a private space.</li>
        <li>Use your own face, then try your own photo, a video of yourself and dim lighting. Follow the live instructions above the camera. Wait for each new cue before moving.</li>
        <li>Move slightly while staying inside the oval. A brief interruption should pause the check and resume on the same step.</li>
        <li>Repeat inconclusive checks. If a photo or video matches, stop and report it to HR. Keep enrollment closed.</li>
      </ol>
      <p className="mt-2">Results stay on the iPad for this test only. Record the outcomes before tapping End and clear. No test opens enrollment or changes pay.</p>
    </details>}
    {status&&<MoaVolunteers revision={status.revision}/>}
  </section>
}
