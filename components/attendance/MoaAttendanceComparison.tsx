import React, { useEffect, useState } from 'react'
import { channelRpc } from '../../services/attendanceChannels'

type Stamp = string | null
type Day = {
  name: string
  code: string | null
  workDate: string
  shiftStart: Stamp
  shiftEnd: Stamp
  firstIn: Stamp
  firstOut: Stamp
  testIn: Stamp
  testOut: Stamp
  officialIn: Stamp
  officialOut: Stamp
  breakMinutes: number | null
  officialMinutes: number | null
  testMinutes: number | null
  officialRegularMinutes: number | null
  testRegularMinutes: number | null
  officialLateMinutes: number | null
  testLateMinutes: number | null
  officialUndertimeMinutes: number | null
  testUndertimeMinutes: number | null
  source: 'HRIS' | 'Corrected' | 'Import' | 'Missing' | 'Mixed'
  issues: string[]
}
type Snapshot = { asOf: string; until: Stamp; rows: Day[] }
const formatter = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', ...options })
const shortDate = formatter({ month: 'short', day: 'numeric' })
const longDate = formatter({ month: 'short', day: 'numeric', year: 'numeric' })
const clock = formatter({ hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true })
const workDay = (date: string) => new Date(date + 'T00:00:00+08:00')

function localTime(stamp: Stamp, day: string) {
  if (!stamp) return <span className="text-slate-500" aria-label="Unavailable">—</span>
  const instant = new Date(stamp)
  const differentDay = longDate.format(instant) !== longDate.format(workDay(day))
  return <time dateTime={stamp} className="block">
    {differentDay && <span className="block text-xs text-indigo-800 dark:text-indigo-200">{shortDate.format(instant)}</span>}
    {clock.format(instant)}
  </time>
}

// PostgreSQL preserves fractional minutes. Round only for display, after computing deltas.
const minuteText = new Intl.NumberFormat('en-PH', {maximumFractionDigits: 2, useGrouping: false})
const display = (n: number | null) => n == null ? '—' : Math.abs(n) < .005 ? '0' : minuteText.format(n)
const minutes = (value: number | null) => value == null ? '—' : display(value) + ' min'
const difference = (test: number | null, official: number | null) =>
  test == null || official == null ? null : test - official
const signed = (n: number | null) => (n != null && n > 0 && display(n) !== '0' ? '+' : '') + display(n)
const inputs = (d: Day): [string, number | null, number | null][] => [
  ['Clock', d.officialMinutes, d.testMinutes],
  ['Regular', d.officialRegularMinutes, d.testRegularMinutes],
  ['Late', d.officialLateMinutes, d.testLateMinutes],
  ['Undertime', d.officialUndertimeMinutes, d.testUndertimeMinutes],
]
function validDay(day: Day) {
  return typeof day?.name === 'string' && (day.code === null || typeof day.code === 'string') &&
    Number.isFinite(workDay(day.workDate).getTime()) &&
    [day.shiftStart, day.shiftEnd, day.officialIn, day.officialOut, day.firstIn, day.firstOut, day.testIn, day.testOut]
      .every(t => t === null || Number.isFinite(Date.parse(t))) &&
    [day.breakMinutes, ...inputs(day).flatMap(([, a, b]) => [a, b])].every(m => m === null || Number.isFinite(m)) &&
    typeof day.source === 'string' && Array.isArray(day.issues) && day.issues.every(issue => typeof issue === 'string')
}
function timing(test: Stamp, official: Stamp) {
  if (!test || !official) return '—'
  const seconds = Math.round((Date.parse(test) - Date.parse(official)) / 1000)
  if (seconds === 0) return 'Same time'
  const span = Math.abs(seconds)
  const text = [Math.floor(span/3600) + 'h', Math.floor(span%3600/60) + 'm', span%60 + 's'].filter(v=>!v.startsWith('0')).join(' ')
  return text + (seconds > 0 ? ' later' : ' earlier')
}
const minuteOf = (stamp: string) => Math.floor(Date.parse(stamp) / 60000)
const labels = { all: 'All days', review: 'Needs review', different: 'Time differs', same: 'Same minute' }
const tones = {
  all: 'bg-slate-100 text-slate-900',
  review: 'bg-amber-50 text-amber-950',
  different: 'bg-indigo-50 text-indigo-950',
  same: 'bg-emerald-50 text-emerald-950',
}
type Filter = keyof typeof labels
function status(day: Day): Exclude<Filter, 'all'> {
  if (day.issues.length || !day.officialIn || !day.officialOut || !day.testIn || !day.testOut ||
      !day.shiftStart || !day.shiftEnd || day.breakMinutes == null || inputs(day).some(([,a,b])=>a==null||b==null)) return 'review'
  if (minuteOf(day.officialIn) !== minuteOf(day.testIn) ||
      minuteOf(day.officialOut) !== minuteOf(day.testOut) || inputs(day).some(([,a,b])=>display(difference(a,b)) !== '0')) return 'different'
  return 'same'
}

const secondary = 'text-slate-600 dark:text-slate-300'
function DayDetails({day}: {day: Day}) {
  const kind = status(day)
  const change = difference(day.testMinutes, day.officialMinutes)
  const rows: [string, Stamp, Stamp][] = [
    ['Roster', day.shiftStart, day.shiftEnd],
    ['Official', day.officialIn, day.officialOut],
    ['First attempt', day.firstIn, day.firstOut],
    ['iPad confirmed', day.testIn, day.testOut],
  ]
  return <details className="group rounded-xl border border-slate-200 bg-white dark:border-slate-600 dark:bg-slate-800">
    <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-2 rounded-xl p-3 focus-visible:ring-2 focus-visible:ring-indigo-500">
      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 break-words">
          <strong className="block">{day.name}</strong>
          <span className={secondary}>{day.code ? day.code + ' · ' : ''}{longDate.format(workDay(day.workDate))}</span>
        </span>
        <span className="flex flex-wrap items-center gap-2 text-sm">
          {change != null && display(change) !== '0' && <span className="font-medium tabular-nums">iPad {signed(change)} min</span>}
          <span className={'rounded-full px-3 py-1 font-semibold ' + tones[kind]}>{labels[kind]}</span>
        </span>
      </span>
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" className="shrink-0 group-open:rotate-180">
        <path d="m5 7 5 5 5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
      </svg>
    </summary>
    <div className="space-y-3 border-t border-slate-100 p-3 dark:border-slate-600">
      {day.issues.length > 0 && <ul className="list-disc space-y-1 rounded-lg bg-amber-50 p-3 pl-7 text-amber-950">
        {day.issues.map((issue, i) => <li key={i}>{issue}</li>)}
      </ul>}
      <div className="flex flex-wrap gap-4">
        <div className="min-w-0 flex-1 basis-80">
          <table className="w-full table-fixed text-left text-xs tabular-nums sm:text-sm">
            <caption className="sr-only">{day.name} on {day.workDate} in Manila time</caption>
            <thead><tr className={secondary}>
              <th scope="col" className="w-[34%] pb-1">Source</th>
              <th scope="col" className="pb-1 text-right">In</th>
              <th scope="col" className="pb-1 text-right">Out</th>
            </tr></thead>
            <tbody>{rows.map(([label, start, end]) => <tr className="border-t border-slate-100 dark:border-slate-600" key={label}>
              <th scope="row" className="py-2 pr-1 font-medium">{label}</th>
              <td className="py-2 text-right">{localTime(start, day.workDate)}</td>
              <td className="py-2 text-right">{localTime(end, day.workDate)}</td>
            </tr>)}</tbody>
            <tfoot className="border-t border-slate-200 font-medium text-indigo-800 dark:border-slate-600 dark:text-indigo-200">
              <tr><th scope="row" className="pt-2 pr-1">iPad vs official</th>
                <td className="pt-2 text-right">{timing(day.testIn, day.officialIn)}</td>
                <td className="pt-2 text-right">{timing(day.testOut, day.officialOut)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="min-w-0 flex-1 basis-80 rounded-lg bg-slate-50 px-2 py-3 text-slate-900 sm:px-3">
          <table className="w-full table-fixed text-right text-xs tabular-nums sm:text-sm">
            <caption className="pb-2 text-left text-sm font-semibold">Payroll inputs · {day.breakMinutes == null ? 'Breaks unconfirmed' : minutes(day.breakMinutes) + ' of breaks'}</caption>
            <thead><tr className="text-slate-600">
              <th scope="col" className="w-[32%] text-left">Minutes</th>
              <th scope="col">Official</th>
              <th scope="col">iPad</th>
              <th scope="col">Change</th>
            </tr></thead>
            <tbody>{inputs(day).map(([label, official, test]) => {
              const diff=difference(test,official)
              return <tr className="border-t border-slate-200" key={label}>
                <th scope="row" className="py-1.5 text-left font-medium">{label}</th>
                <td>{display(official)}</td><td>{display(test)}</td>
                <td className={diff != null && display(diff) !== '0' ? 'font-bold text-indigo-800' : ''}>{signed(diff)}</td>
              </tr>
            })}</tbody>
          </table>
        </div>
      </div>
      <p className={'text-xs ' + secondary}>Official source · {day.source}. Clock minutes exclude breaks. Figures are rounded to two decimals. A dash means the value is unavailable.</p>
    </div>
  </details>
}

function ComparisonRows({snapshot}: {snapshot: Snapshot}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [date, setDate] = useState('')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(12)
  const days = [...new Set(snapshot.rows.map(row => row.workDate))].sort().reverse()
  const search = query.trim().toLocaleLowerCase()
  const candidates = snapshot.rows.filter(day => (!date || day.workDate === date) &&
    (!search || [day.name, day.code].some(field => field?.toLocaleLowerCase().includes(search))))
  const shown = candidates.filter(day => filter === 'all' || status(day) === filter)
  const field = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-base dark:border-slate-500 dark:bg-slate-800'
  return <>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="min-w-0 font-medium">Volunteer
        <input autoComplete="off" type="search" value={query} className={field} placeholder="Name or employee ID" onChange={e=>{setQuery(e.target.value);setLimit(12)}}/>
      </label>
      <label className="min-w-0 font-medium">Work date
        <select className={field} value={date} onChange={e=>{setDate(e.target.value);setLimit(12)}}>
          <option value="">All pilot dates</option>
          {days.map(day=><option key={day} value={day}>{longDate.format(workDay(day))}</option>)}
        </select>
      </label>
    </div>
    <div role="group" aria-label="Filter by comparison result" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {(Object.keys(labels) as Filter[]).map(k =>
        <button key={k} type="button" aria-pressed={k===filter}
          className={'min-h-14 rounded-xl px-3 py-2 text-left font-medium ' + tones[k] + (k===filter?' ring-2 ring-indigo-600 ring-offset-1':'')}
          onClick={()=>{setFilter(k);setLimit(12)}}>
          <span className="block text-xl font-bold tabular-nums">{k==='all'?candidates.length:candidates.filter(d=>status(d)===k).length}</span>
          {labels[k]}
        </button>)}
    </div>
    <div role="status" className={secondary}>
      {shown.length ? 'Showing '+Math.min(limit, shown.length)+' of '+shown.length+' volunteer workdays. Open a day to see the times.' : 'No workdays match these filters.'}
    </div>
    <ul className="space-y-2">{shown.slice(0,limit).map((day,i) =>
      <li key={[day.workDate,day.name,day.code,i].join('/')}><DayDetails day={day}/></li>)}</ul>
    {limit<shown.length&&<button type="button" className="min-h-11 rounded-xl border px-4 font-medium" onClick={()=>setLimit(limit+12)}>Show more days</button>}
  </>
}

export default function MoaAttendanceComparison({pilot}: {pilot: {until?: string}}) {
  const [result, setResult] = useState<Snapshot | 'error' | 'closed'>()
  useEffect(() => {
    // Every successful HR refresh supplies a new pilot snapshot, even if its expiry stayed the same.
    setResult(undefined)
    if (!pilot.until) return
    const requestedAt = performance.now()
    let active = true
    let timer: ReturnType<typeof setTimeout>
    // On return the parent rechecks the operator's role and reloads this panel.
    const hide = () => {
      if (document.hidden) { active = false; setResult(undefined); clearTimeout(timer) }
    }
    document.addEventListener('visibilitychange', hide)
    channelRpc<Snapshot>('moa_volunteer_comparison').then(data => {
      if (!active || document.hidden) return
      if (!data || !Array.isArray(data.rows)) throw new Error()
      if (!data.until) return setResult('closed')
      const remaining = Date.parse(data.until) - Date.parse(data.asOf) - (performance.now() - requestedAt)
      if (!Number.isFinite(remaining) || !data.rows.every(validDay)) throw new Error()
      if (remaining<=0) return setResult('closed')
      timer=setTimeout(()=>setResult('closed'),remaining)
      setResult(data)
    }).catch(() => { if (active) setResult('error') })
    return () => {active=false;clearTimeout(timer);document.removeEventListener('visibilitychange', hide)}
  }, [pilot])
  return <section aria-label="Attendance comparison" className="min-w-0 space-y-3 pt-2 text-sm text-slate-900 dark:text-slate-100">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="text-lg font-bold">Attendance & payroll inputs</h3>
      <span className="rounded-full bg-indigo-50 px-3 py-1 font-semibold text-indigo-900">Read only</span>
    </div>
    <p className={secondary}>Only official attendance affects pay. Compare confirmed iPad times with the regular clock using the same breaks. First attempts are shown for review only.</p>
    {!pilot.until || result==='closed' ? <p role="status" className="rounded-xl bg-slate-50 p-4 text-slate-800">The pilot is closed. Comparisons are available during an active pilot after a volunteer confirms a test punch.</p>
      :result==='error'? <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">Couldn’t load the comparison. Check your connection and select Refresh above. MOA HR and Timekeeping view access are required.</p>
      :!result? <p role="status">Comparing attendance…</p>
      :!result.rows.length? <p role="status" className="rounded-xl bg-slate-50 p-4 text-slate-800">No confirmed test punches to compare yet.</p>
      :<>
        <p className={secondary}>Updated {shortDate.format(new Date(result.asOf))} at {clock.format(new Date(result.asOf))} Manila time.</p>
        <ComparisonRows snapshot={result}/>
      </>}
  </section>
}
