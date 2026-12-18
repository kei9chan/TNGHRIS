import React, { useEffect, useState } from 'react'

type Departure = { elapsed: number; at: number }
type Run = { start: number; times: Departure[] }
const clock = new Intl.DateTimeFormat('en-PH', {
  timeZone: 'Asia/Manila', day: 'numeric', month: 'short',
  hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true
})
const duration = (ms: number) => (ms / 1000).toFixed(1) + ' s'
const primary = 'min-h-12 rounded-xl bg-indigo-700 px-4 py-3 font-semibold text-white'

// An observation on the supervisor's screen. No identifiers or punch calls.
export default function MoaQueueTimer() {
  const [run, setRun] = useState<Run>()
  const [now, setNow] = useState(0)
  const count = run?.times.length ?? 0
  const finished = count === 5
  const reset = () => { setRun(undefined); setNow(0) }
  useEffect(() => {
    const hide = () => { if (document.hidden) reset() }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', reset)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', reset)
    }
  }, [])
  useEffect(() => {
    if (!run || finished) return
    const timer = window.setInterval(() => setNow(performance.now()), 100)
    return () => window.clearInterval(timer)
  }, [run, finished])

  function start() {
    const time = performance.now()
    setNow(time)
    setRun({ start: time, times: [] })
  }
  function record() {
    if (!run || finished) return
    const time = performance.now()
    setNow(time)
    setRun({ ...run, times: [...run.times, { elapsed: time - run.start, at: Date.now() }] })
  }
  function undo() {
    if (!run || !count) return
    setNow(performance.now())
    setRun({ ...run, times: run.times.slice(0, -1) })
  }

  return <details className="rounded-xl border border-slate-200 px-4 text-sm dark:border-slate-600">
    <summary className="min-h-12 cursor-pointer py-3 font-semibold">Time a five-person line</summary>
    <div className="space-y-3 pb-4">
      <p>Start when all five arrive together. Tap once each time someone leaves the station, even if their check failed.</p>
      {run ? <>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-indigo-50 p-3 text-indigo-950">
          <div role="status" className="font-bold">{finished ? 'Line cleared' : 'Departures · ' + count + ' of 5'}</div>
          <span role="timer" aria-label="Elapsed time" className="text-2xl font-bold tabular-nums">
            {duration(finished ? run.times[4].elapsed : now - run.start)}
          </span>
        </div>
        {!finished && <button type="button" className={primary + ' w-full'} onClick={record}>
          Person {count + 1} left the station
        </button>}
        {finished && <p>Last departure · {clock.format(run.times[4].at)} Manila time.
          Average time from arrival to departure, including the wait, was <strong>{duration(run.times.reduce((sum, t) => sum + t.elapsed, 0) / 5)}</strong>.</p>}
        <div className="flex flex-wrap justify-between gap-2">
          <button type="button" className="min-h-11 rounded-lg border px-3 font-semibold disabled:opacity-40" disabled={!count} onClick={undo}>Undo last tap</button>
          <button type="button" className="min-h-11 px-3 font-semibold" onClick={reset}>Reset timer</button>
        </div>
      </> : <button type="button" className={primary} onClick={start}>Start timer</button>}
      <p className="text-slate-600 dark:text-slate-300">This timer stays on this screen and clears when you leave. Nothing is submitted. Record the longest line you observed in Daily review.</p>
    </div>
  </details>
}
