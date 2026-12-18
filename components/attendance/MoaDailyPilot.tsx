import React, { useEffect, useRef, useState } from 'react'
import { channelRpc } from '../../services/attendanceChannels'

const labels = {
  queueMax: 'Most people waiting', missing: 'Missing punches', duplicates: 'Duplicate punches',
  payroll: 'Unexplained payroll differences', escapes: 'Kiosk escapes',
  wrongTests: 'Wrong-person tests', wrongAccepted: 'Wrong people accepted',
  replayTests: 'Photo or video tests', replayAccepted: 'Photos or videos accepted'
}
type Field = keyof typeof labels
type Counts = Record<Field, number | null>
type Entry = {
  date: string
  completed: number
  incomplete: number
  inProgress: number
  retried: number
  totalSeconds: number
  observations: Counts
  updatedAt: string | null
}
type Snapshot = {
  asOf: string
  openedAt: string
  until: string
  revision: string
  paused: boolean
  canResume: boolean
  canReviewPay: boolean
  days: Entry[]
}
type Props = {until?: string; onCompare: () => void; onPauseChange: (paused:boolean) => void}
type Action = 'status' | 'save' | 'pause' | 'resume'
const fields = Object.keys(labels) as Field[]
const available = (pay:boolean) => fields.filter(f => f !== 'payroll' || pay)
const hazards: Field[] = ['wrongAccepted','replayAccepted','escapes','payroll']
const dependsOn: Partial<Record<Field,Field>> = {wrongAccepted:'wrongTests', replayAccepted:'replayTests'}
const dayMs = 86400000
const when = new Intl.DateTimeFormat('en-PH', {timeZone:'Asia/Manila', month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
const dayText = new Intl.DateTimeFormat('en-PH', {timeZone:'Asia/Manila', month:'short',day:'numeric',year:'numeric'})
const midnight = (date:string) => Date.parse(date + 'T00:00:00+08:00')
const nonnegative = (n:number) => Number.isSafeInteger(n) && n>=0
const numeric = (s:string) => /^\d{1,4}$/.test(s)
const count = (value:string) => numeric(value) ? Number(value) : null
const primary = 'min-h-11 rounded-xl bg-indigo-700 px-4 py-2 font-semibold text-white disabled:opacity-50'
const secondary = 'min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 font-semibold text-indigo-800 disabled:opacity-50'
const caution = 'min-h-11 rounded-xl bg-red-700 px-4 py-2 font-semibold text-white disabled:opacity-50'
const numberStyle = 'mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-base text-slate-950 placeholder:text-slate-500 disabled:bg-slate-100'
const note = 'text-slate-600 dark:text-slate-300'
const targets = 'Aim for at least 98% confirmed within two tries and under 10 seconds per confirmation.'
const method = 'The completion rate counts cancellations and timeouts as incomplete. It excludes open checks and enrollment. Time runs from test ID acceptance to confirmation, including retries.'

function valid(snapshot:Snapshot){
  const {days,asOf,openedAt,revision,canReviewPay,canResume,paused}=snapshot
  const start=Date.parse(openedAt), now=Date.parse(asOf)
  return !!revision && typeof revision==='string' && start<=now &&
    [canReviewPay,canResume,paused].every(v=>typeof v==='boolean') &&
    Array.isArray(days) && days.length>0 && days.length<=15 &&
    days.every((day,i)=>{
      const {observations:o,completed,incomplete,inProgress,retried,totalSeconds,updatedAt}=day
      const date=midnight(day.date)
      return /^\d{4}-\d\d-\d\d$/.test(day.date) && date<=now &&
        (i===0 ? date<=start && start<date+dayMs : date===midnight(days[i-1].date)+dayMs) &&
        (i<days.length-1 || now<date+dayMs) &&
        [completed,incomplete,inProgress,retried].every(nonnegative) && retried<=completed+incomplete+inProgress &&
        Number.isFinite(totalSeconds) && totalSeconds>=0 &&
        (updatedAt===null || Number.isFinite(Date.parse(updatedAt))) &&
        available(canReviewPay).every(k=>{
          const parent=dependsOn[k], n=o[k]
          return n===null || (nonnegative(n) && n<=9999 && (!parent || (!!o[parent] && n<=o[parent]!)))
        })
    })
}

function totals(days:Entry[]){
  const sum=(key:'completed'|'incomplete'|'inProgress'|'retried'|'totalSeconds')=>days.reduce((n,d)=>n+d[key],0)
  const done=sum('completed'), missed=sum('incomplete'), closed=done+missed
  const rate=closed ? done/closed*100 : null
  const mean=done ? sum('totalSeconds')/done : null
  return {done,missed,closed,open:sum('inProgress'),retried:sum('retried'),
    completion:rate===null?'—':(rate<98 && rate>=97.95?'<98':rate<100 && rate>=99.95?'<100':Number(rate.toFixed(1)))+'%',
    duration:mean===null?'—':(mean<10 && mean>=9.95?'<10':Number(mean.toFixed(1)))+' s'}
}

function progress(day:Entry,pay:boolean){
  const o=day.observations
  if(available(pay).some(f=>f!=='queueMax' && f!=='wrongTests' && f!=='replayTests' && (o[f]??0)>0)) return 'Issues'
  if(!day.updatedAt) return 'To log'
  return available(pay).some(f=>o[f]==null) ? 'Partial' : 'Recorded'
}

// A separate print document prevents other HRIS controls, names and employee
// records from entering the report. Only the explicit numeric fields are used.
function printReport(s:Snapshot){
  const frame=document.createElement('iframe')
  frame.setAttribute('aria-hidden','true')
  frame.style.cssText='position:fixed;bottom:0;right:0;width:1px;height:1px;opacity:0;border:0;pointer-events:none'
  document.body.append(frame)
  const remove=()=>frame.remove()
  try{
    const doc=frame.contentDocument!, page=frame.contentWindow!
    doc.title='Gootopia MOA face pilot'
    const add=(tag:string,text:string,parent:HTMLElement=doc.body)=>{
      const el=doc.createElement(tag)
      el.textContent=text
      parent.append(el)
      return el
    }
    add('style','@page{size:landscape;margin:12mm}body{font:10pt system-ui;color:#111}h1{font-size:17pt}h2{font-size:12pt}table{border-collapse:collapse;width:100%;font-size:9pt}td,th{border:1px solid #888;text-align:right;padding:3px}th:first-child,td:first-child{text-align:left;white-space:nowrap}tr{break-inside:avoid}',doc.head)
    const table=(headers:string[], rows:(string|number)[][])=>{
      const el=add('table','')
      const heading=add('tr','',add('thead','',el))
      for(const cell of headers)add('th',cell,heading)
      const body=add('tbody','',el)
      for(const row of rows){
        const tr=add('tr','',body)
        for(const value of row)add('td',String(value),tr)
      }
    }
    const all=totals(s.days)
    add('h1','Gootopia MOA · Face pilot · '+(s.paused?'Paused':'Testing only'))
    add('p',s.days[0].date+' to '+s.days.at(-1)!.date+' · Updated '+when.format(Date.parse(s.asOf))+' Manila time. Official attendance and pay are unchanged.')
    add('h2',all.done+' of '+all.closed+' closed checks confirmed · '+all.completion+' completion · '+all.duration+' average')
    add('p',targets+' '+method)
    table(['Date','Confirmed','Incomplete','Open','Retried','Completion','Avg. time'],s.days.map(d=>{
      const t=totals([d])
      return [d.date,t.done,t.missed,t.open,t.retried,t.completion,t.duration]
    }))
    const keys=available(s.canReviewPay)
    add('h2','HR observations · A dash means unmeasured')
    table(['Date',...keys.map(k=>labels[k])],s.days.map(d=>[d.date,...keys.map(k=>d.observations[k]??'—')]))
    add('p','Review all incidents with HR. This summary does not authorize rollout.')
    page.onafterprint=remove
    window.setTimeout(remove,60000)
    page.print()
  }catch(error){remove();throw error}
}

function Results({snapshot:s,savedDate,busy,submit,onCompare}:{snapshot:Snapshot; savedDate?:string; busy:boolean;
  submit:(action:Action,date?:string,values?:Partial<Counts>|{investigated:true})=>void; onCompare:Props['onCompare']}){
  const [selected,setSelected]=useState(savedDate??s.days.at(-1)!.date)
  const [draft,setDraft]=useState<Partial<Record<Field,string>>>()
  const [confirm,setConfirm]=useState(false)
  const [investigated,setInvestigated]=useState(false)
  const [printError,setPrintError]=useState(false)
  const d=s.days.find(day=>day.date===selected) ?? s.days.at(-1)!
  const all=totals(s.days), today=totals([d]), keys=available(s.canReviewPay)
  const completedDays=s.days.filter(day=>keys.every(k=>day.observations[k]!=null)).length
  const dayNumber=1+Math.floor((Date.parse(s.asOf)-Date.parse(s.openedAt))/dayMs)
  const issueDates=s.days.filter(day=>progress(day,s.canReviewPay)==='Issues')
  const dangerous=hazards.filter(k=>keys.includes(k) && s.days.some(day=>!!day.observations[k]))
  const changes:Partial<Counts>={}
  let invalid=false
  if(draft)for(const f of keys){
    const raw=draft[f]??'', value=count(raw), dep=dependsOn[f]
    if(raw && (value===null || (dep && value>(count(draft[dep]??'')??-1))))invalid=true
    if(d.observations[f]!==value)changes[f]=value
  }
  const newHazard=hazards.some(k=>(changes[k]??0)>(d.observations[k]??0))
  const edit=(k:Field,v:string)=>{
    const next={...draft,[k]:v}
    if(k==='wrongTests' && (v===''||count(v)===0))next.wrongAccepted=''
    if(k==='replayTests' && (v===''||count(v)===0))next.replayAccepted=''
    setDraft(next)
  }
  const metric=(title:string,value:string|number,hint:string)=><div className="min-w-0">
    <dt className="font-medium text-indigo-100">{title}</dt>
    <dd className="my-1 text-2xl font-bold tabular-nums">{value}</dd>
    <dd className="text-xs text-indigo-100">{hint}</dd>
  </div>
  return <>
    <div className="rounded-2xl bg-indigo-950 p-4 text-white">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-bold">Face pilot · Day {dayNumber}</h3>
        <span className={'rounded-full px-3 py-1 text-xs font-bold '+(s.paused?'bg-amber-100 text-amber-950':'bg-indigo-800 text-white')}>
          {s.paused?'Testing paused':'Test only'}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-4 border-t border-indigo-800 pt-3 lg:grid-cols-4">
        {metric('Within two tries',all.completion,all.done+' of '+all.closed+' closed checks')}
        {metric('Average time',all.duration,'Confirmed punches')}
        {metric('Retried',all.retried,all.open+' in progress')}
        {metric('Fully logged',completedDays+' / '+s.days.length,'Dates with all visible checks')}
      </dl>
      <p className="mt-4 text-xs text-indigo-100">{targets}</p>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className={note}>
        <p>Through {when.format(Date.parse(s.asOf))} Manila time · Use the regular clock for work and pay.</p>
        <details>
          <summary className="cursor-pointer py-1 font-medium">How the totals work</summary>
          <p>{method} Test punches use the date the check started. The opening and closing dates can be partial days. Dates with no testing may have unmeasured checks.</p>
        </details>
      </div>
      <div className="flex flex-wrap gap-2">
        {(!s.paused||s.canResume)&&<button type="button" className={secondary} disabled={busy||confirm} onClick={()=>setConfirm(true)}>{s.paused?'Review pause':'Pause pilot'}</button>}
        <button type="button" className={secondary} disabled={busy||!!draft||confirm} onClick={()=>{setPrintError(false);try{printReport(s)}catch{setPrintError(true)}}}>Print daily summary</button>
      </div>
    </div>
    {printError&&<p role="alert">Printing is unavailable. Try a desktop browser.</p>}
    {(s.paused||dangerous.length>0||confirm)&&<div className="space-y-2 rounded-xl bg-amber-50 p-3 text-amber-950">
      {s.paused&&<p role="status" className="font-semibold">Volunteer testing is paused. Keep using the regular clock.</p>}
      {!!dangerous.length&&<p>Recorded during this pilot · {dangerous.map(k=>labels[k]).join(' · ')}</p>}
      {s.paused&&!s.canResume&&<p>Ask an authorized reviewer to investigate and retest before resuming.</p>}
      {confirm&&<>
        {s.paused?<label className="flex items-start gap-3 py-2">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={investigated} disabled={busy} onChange={e=>setInvestigated(e.target.checked)}/>
          I investigated the issue and verified the fix in a retest. Resume volunteer testing only.
        </label>:<p>Pause volunteer enrollment and test punches at MOA? This cancels checks in progress. Existing profiles stay enrolled.</p>}
        {draft&&<p>Confirming will discard unsaved observations.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={s.paused?primary:caution} disabled={busy||(s.paused&&!investigated)}
            onClick={()=>submit(s.paused?'resume':'pause',undefined,s.paused?{investigated:true}:undefined)}>{s.paused?'Resume pilot':'Confirm pause'}</button>
          <button type="button" className={secondary} disabled={busy} onClick={()=>{setConfirm(false);setInvestigated(false)}}>Cancel</button>
        </div>
      </>}
    </div>}
    <div className="rounded-2xl border border-slate-200 bg-white p-3 text-slate-900 sm:p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="min-w-0 flex-1 basis-60 font-semibold">Manila date
          <select className={numberStyle} disabled={!!draft||busy||confirm} value={d.date} onChange={e=>setSelected(e.target.value)}>
            {[...s.days].reverse().map(day=><option key={day.date} value={day.date}>{dayText.format(midnight(day.date))} · {progress(day,s.canReviewPay)}</option>)}
          </select>
        </label>
        {s.canReviewPay&&<button type="button" className={secondary} disabled={!!draft||busy||confirm} onClick={onCompare}>Compare official times</button>}
      </div>
      {!!issueDates.length&&<div className="mt-2 flex flex-wrap items-center gap-1 font-semibold text-amber-900">Dates with issues
        {issueDates.map(day=><button type="button" key={day.date} className="min-h-11 rounded-xl bg-amber-50 px-3 py-1"
          disabled={!!draft||busy||confirm} aria-pressed={day===d} onClick={()=>setSelected(day.date)}>{day.date.slice(5)}</button>)}
      </div>}
      <p className="mt-3 rounded-xl bg-slate-100 px-3 py-3 font-medium text-slate-800">
        {today.closed+today.open===0?'No test punches started on this date.':
          [today.done+' confirmed',today.missed+' incomplete',today.open+' open',today.retried+' retried',today.completion+' completion',today.duration+' average'].join(' · ')}
      </p>
      <div className="my-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-base font-bold">HR observations</h4>
          <p className="text-xs text-slate-600">{d.updatedAt?'Last saved '+when.format(Date.parse(d.updatedAt)):'No observations saved for this date.'}</p>
        </div>
        {!draft&&<button type="button" className={primary} disabled={busy||confirm} onClick={()=>setDraft(Object.fromEntries(keys.map(k=>[k,String(d.observations[k]??'')])))}>{d.updatedAt?'Edit observations':'Record observations'}</button>}
      </div>
      {draft&&<p className="mb-3 text-slate-700">Enter counts for this date. Use 0 only when you checked and found none. Leave unmeasured items blank. Clearing a count removes it from the summary.</p>}
      {!s.canReviewPay&&<p className="mb-3 text-slate-600">Timekeeping view access is required to compare and record payroll differences.</p>}
      <div className="grid gap-x-5 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
        {keys.map(k=>{
          const value=d.observations[k], dep=dependsOn[k]
          const locked=dep&&!count(draft?.[dep]??'')
          return draft?<label key={k} className="flex min-w-0 flex-col justify-between font-medium">
            {labels[k]}
            <input className={numberStyle} inputMode="numeric" autoComplete="off" disabled={busy||confirm||locked}
              value={draft[k]??''} placeholder={locked?'Enter test count first':'Unmeasured'} onChange={e=>edit(k,e.target.value)}/>
          </label>:<div key={k} className="min-w-0 border-t border-slate-100 py-1">
            <p className="text-sm text-slate-600">{labels[k]}</p>
            <strong className={value===null?'text-sm font-normal text-slate-500':hazards.includes(k)&&value?'text-base text-red-800':'text-base'}>{value??'Unmeasured'}</strong>
          </div>
        })}
      </div>
      {draft&&<div className="mt-4 space-y-2">
        {invalid&&<p role="alert" className="font-medium text-red-800">Use whole numbers from 0 to 9999. Accepted cases cannot exceed tests.</p>}
        {newHazard&&<p role="alert" className="rounded-xl bg-amber-50 p-3 font-semibold text-amber-950">Saving this incident will {s.paused?'keep testing paused':'pause volunteer testing'}. Checks in progress will close. Investigate and retest before resuming.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={newHazard&&!s.paused?caution:primary} disabled={busy||confirm||invalid||!Object.keys(changes).length}
            onClick={()=>submit('save',d.date,changes)}>{newHazard&&!s.paused?'Save and pause pilot':'Save observations'}</button>
          <button type="button" className={secondary} disabled={busy||confirm} onClick={()=>setDraft(undefined)}>Discard edits</button>
        </div>
      </div>}
    </div>
  </>
}

export default function MoaDailyPilot({until,onCompare,onPauseChange}:Props){
  const [result,setResult]=useState<Snapshot|'closed'|'error'|'stale'>()
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const [savedDate,setSavedDate]=useState<string>()
  const timer=useRef<ReturnType<typeof setTimeout>>(undefined)
  const seq=useRef(0), inFlight=useRef(false)
  const report=useRef(onPauseChange)
  report.current=onPauseChange

  async function run(action:Action,day?:string,values?:Partial<Counts>|{investigated:true}){
    const revision=typeof result==='object'?result.revision:null
    if(!until||inFlight.current||document.hidden||(action!=='status'&&!revision))return
    const call=++seq.current, start=performance.now()
    inFlight.current=true
    setBusy(true)
    setNotice('')
    try{
      const s=await channelRpc<Snapshot>('moa_pilot_daily',{
        p_action:action,p_day:day??null,p_values:values??null,p_revision:action==='status'?null:revision
      })
      if(seq.current!==call || document.hidden)return
      clearTimeout(timer.current)
      if(s.until===null)return setResult('closed')
      if(Date.parse(s.until)!==Date.parse(until)||!valid(s))return setResult('stale')
      // Use server time. Stop displaying a prior date at Manila midnight.
      const expires=Date.parse(s.until), midnightNext=midnight(s.days.at(-1)!.date)+dayMs
      const remaining=Math.min(expires,midnightNext)-Date.parse(s.asOf)-(performance.now()-start)
      const endState=expires<=midnightNext?'closed':'stale'
      if(remaining<=0)return setResult(endState)
      timer.current=setTimeout(()=>{
        seq.current++
        inFlight.current=false
        setResult(endState)
        setBusy(false)
      },remaining)
      setSavedDate(day)
      setResult(s)
      report.current(s.paused)
      setNotice(action==='save'?'Observations saved for '+day+'.':action==='resume'?'Volunteer testing resumed.':'')
    }catch{
      if(seq.current===call){clearTimeout(timer.current);setResult('error')}
    }finally{
      if(seq.current===call){inFlight.current=false;setBusy(false)}
    }
  }
  useEffect(()=>{
    const stop=()=>{seq.current++;clearTimeout(timer.current);inFlight.current=false}
    const refresh=()=>{
      stop()
      setBusy(false)
      setResult(undefined)
      if(!document.hidden&&until)void run('status')
    }
    refresh()
    document.addEventListener('visibilitychange',refresh)
    return ()=>{stop();document.removeEventListener('visibilitychange',refresh)}
  },[until])
  return <section aria-label="Daily face pilot review" className="min-w-0 space-y-3 pt-2 text-sm text-slate-900 dark:text-slate-100">
    {!until||result==='closed'?<div className="space-y-2 rounded-xl bg-indigo-50 p-4 text-indigo-950" role="status">
      <h3 className="font-bold">Face pilot is closed</h3>
      <p>During the pilot, review daily check times, retries, queues and discrepancies here. Keep using the regular clock for work and pay.</p>
      <p>{targets} Record any wrong-person match, accepted replay, kiosk escape or unexplained payroll difference to pause testing.</p>
    </div>:result==='error'||result==='stale'?<p role="alert" className="rounded-xl bg-amber-50 p-4 text-amber-950">
      {result==='error'?'Couldn’t verify the latest review. Check your MOA HR access and connection.':'The pilot or review date changed.'} Select Refresh above and check the saved counts before trying again.
    </p>:!result?<p role="status">Checking the pilot…</p>:<>
      {(notice||busy)&&<p role="status" className="font-semibold">{busy?'Updating…':notice}</p>}
      <div key={result.revision} className="space-y-3"><Results snapshot={result} savedDate={savedDate} busy={busy} submit={run} onCompare={onCompare}/></div>
    </>}
  </section>
}
