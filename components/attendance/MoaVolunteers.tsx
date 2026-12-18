import React,{useEffect,useState} from 'react'
import {channelRpc} from '../../services/attendanceChannels'
import MoaAttendanceComparison from './MoaAttendanceComparison'
import MoaDailyPilot from './MoaDailyPilot'
import MoaQueueTimer from './MoaQueueTimer'

type Person={id:string;name:string;code:string|null;requested?:boolean}
type Member=Person & {activated:string|null;pendingUntil:string|null;inProgress:boolean}
type Entry={name:string;action:'in'|'out'|'enroll';started:string;confirmed:string|null;tries:number;closed:boolean}
type State={hr:boolean;paired:boolean;paused?:boolean;asOf?:string;receivedAt?:number;canEnd?:boolean;until?:string;members?:Member[];people?:Person[];remaining?:number;events?:Entry[];invitation?:string;invitedSlot?:string}
type Action='status'|'start'|'invite'|'end'|'remove'
const date=(stamp:string)=>new Date(stamp).toLocaleString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
const solid='min-h-11 rounded-xl bg-indigo-700 text-white px-4 py-2 font-semibold disabled:opacity-40'
const plain='min-h-11 px-3 py-2 font-semibold text-indigo-800 dark:text-indigo-200'
const warning='min-h-11 rounded-xl px-3 py-2 font-semibold text-red-800 bg-red-50'
const check='flex items-start gap-3 py-2 text-sm'
const readiness=[
 'We tested Guided Access, rotation lock and restart on the mounted iPad. The live checks passed, the photo and video were blocked, and dim lighting triggered a hint.',
 'Our privacy review and lawful basis are documented. Volunteers know what we measure, when test data is erased and how to withdraw.',
 'Participation is optional. Everyone can use the regular clock, which remains official for work and pay.'
]

function PilotGuide({active}:{active:boolean}){
  return <div className="space-y-3">
    <div className="grid gap-2 text-sm md:grid-cols-3">
      <div className="rounded-xl bg-indigo-50 p-3 text-indigo-950">
        <strong className="mb-1 block">1 · Before opening</strong>
        On the mounted iPad, select Run camera checks. Stop if a photo or recording matches. Verify the lock and privacy checklist with HR.
      </div>
      <div className="rounded-xl bg-sky-50 p-3 text-sky-950">
        <strong className="mb-1 block">2 · Every shift</strong>
        Use the official clock first, then try one face check at arrival and departure. Keep breaks on the official clock. Ask a supervisor after two unsuccessful tries.
      </div>
      <div className="rounded-xl bg-teal-50 p-3 text-teal-950">
        <strong className="mb-1 block">3 · Each day</strong>
        HR compares both clocks, logs the longest line and checks for missed punches or unexpected matches. Review the summary before the trial expires.
      </div>
    </div>
    {!active&&<p className="text-sm">The 14-day timer starts when HR opens the pilot. If the iPad pairing ends sooner, the pilot ends with it.</p>}
  </div>
}

export default function MoaVolunteers({revision}:{revision:string}){
  const [state,setState]=useState<State>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [selected,setSelected]=useState('')
  const [checked,setChecked]=useState<boolean[]>([])
  const [witnessed,setWitnessed]=useState(false)
  const [confirm,setConfirm]=useState('')
  const [code,setCode]=useState<{digits:string;until:string;name:string}>()
  const [tab,setTab]=useState<'team'|'log'|'compare'|'daily'>('team')
  const [open,setOpen]=useState(false)
  const seq=React.useRef(0)
  const hide=()=>{setCode(undefined);setConfirm('');setWitnessed(false);setChecked([]);setSelected('')}
  const selectTab=(value:typeof tab)=>{if(value!==tab){hide();setTab(value)}}
  const syncPause=React.useCallback((paused:boolean)=>{
    setState(old=>old&&!!old.paused!==paused?{...old,paused}:old)
  },[])
  async function run(action:Action='status',subject?:string){
    const call=++seq.current,requestedAt=performance.now()
    setBusy(true);setError('');hide()
    try{
      const next=await channelRpc<State>('moa_volunteer_hr',{p_action:action,p_subject:subject||null,p_confirmed:action!=='status'})
      if(call!==seq.current)return
      const {invitation,invitedSlot,...clean}=next
      if(!clean.until)setTab(value=>value==='log'?'team':value)
      setState({...clean,receivedAt:requestedAt})
      const who=clean.members?.find(m=>m.id===invitedSlot)
      if(!document.hidden&&invitation&&who?.pendingUntil)setCode({digits:invitation,until:who.pendingUntil,name:who.name})
    }catch{
      if(call===seq.current){
        setState(undefined)
        setError('Could not confirm the volunteer list. Refresh before trying again.')
      }
    }finally{if(call===seq.current)setBusy(false)}
  }
  useEffect(()=>{
    void run()
    const change=()=>{
      if(document.hidden){
        seq.current++
        setBusy(false)
        hide()
        setState(undefined)
      }else void run()
    }
    document.addEventListener('visibilitychange',change)
    return ()=>{seq.current++;document.removeEventListener('visibilitychange',change)}
  },[revision])
  useEffect(()=>{
    if(!code)return
    const timer=setTimeout(()=>{setCode(undefined);void run()},Math.max(0,Date.parse(code.until)-Date.now()))
    return ()=>clearTimeout(timer)
  },[code])
  useEffect(()=>{
    if(!state?.until)return
    const remaining=Date.parse(state.until)-(state.asOf ? Date.parse(state.asOf)+performance.now()-(state.receivedAt??0) : Date.now())
    if(!(remaining>0))return
    const timer=setTimeout(()=>{setState(undefined);void run()},remaining+100)
    return ()=>clearTimeout(timer)
  },[state?.until,state?.asOf])
  const members=state?.members||[]
  const logs=state?.events||[]
  const enrolled=members.filter(m=>m.activated).length
  const removing=members.find(m=>m.id===confirm)
  return <section id="moa-volunteers" className="mt-5 border-t border-indigo-100 pt-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" aria-expanded={open} disabled={busy} onClick={()=>{setOpen(!open);hide();if(!open)void run()}} className="min-h-11 text-left font-bold">
        {open?'▾':'▸'} Volunteer enrollment & test punches
      </button>
      <span className={'rounded-full px-3 py-1 text-sm font-semibold '+(state?.paused?'bg-amber-100 text-amber-950':'bg-indigo-50 text-indigo-900')}>
        {state?.until?(state.paused?'Paused':'Test only')+' · Until '+date(state.until):state?'Enrollment off':error?'Status unavailable':'Checking pilot'}
      </span>
    </div>
    {error&&<p role="alert" className="text-red-700">{error} <button className={plain} disabled={busy} onClick={()=>run()}>Refresh</button></p>}
    {open&&state&&<div className="mt-2 space-y-3">
      <h3 className="text-base font-bold">14-day face pilot · Gootopia MOA</h3>
      <p className="text-sm">Up to 10 volunteers. The regular clock remains official for attendance, breaks and pay.</p>
      {state.paused&&<p role="status" className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">Volunteer testing is paused. Keep using the regular clock. HR can investigate in Daily review. The original end date still applies.</p>}
      {!state.hr?<div className="space-y-3">
        <PilotGuide active={!!state.until}/>
        <p className="rounded-xl bg-slate-100 p-3 text-sm text-slate-800">MOA HR staff and HR managers with attendance access can enroll volunteers and open Daily review. Ask them to check any discrepancies.</p>
        {state.paired&&!state.paused&&<MoaQueueTimer/>}
      </div>
      :!state.paired?<p>Pair the test iPad above before opening enrollment.</p>
      :<>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Pilot views">
          <button type="button" aria-pressed={tab==='team'} className={tab==='team'?solid:plain} onClick={()=>selectTab('team')}>{state.until?'Volunteers · '+enrolled+' enrolled':'Pilot setup'}</button>
          <button type="button" aria-pressed={tab==='daily'} className={tab==='daily'?solid:plain} onClick={()=>selectTab('daily')}>Daily review</button>
          {state.until&&<button type="button" aria-pressed={tab==='log'} className={tab==='log'?solid:plain} onClick={()=>selectTab('log')}>Test activity</button>}
          <button type="button" aria-pressed={tab==='compare'} className={tab==='compare'?solid:plain} onClick={()=>selectTab('compare')}>Compare attendance</button>
          <button type="button" className={plain} disabled={busy} onClick={()=>run()}>{busy?'Checking…':'Refresh'}</button>
        </div>
        {tab==='daily'?busy?<p role="status">Checking access…</p>:<>
          <MoaDailyPilot until={state.until} onCompare={()=>selectTab('compare')} onPauseChange={syncPause}/>
          {!state.paused&&<MoaQueueTimer/>}
        </>:tab==='compare'?busy?<p role="status">Checking access…</p>:<MoaAttendanceComparison pilot={state}/>
        :!state.until?<><PilotGuide active={false}/><div className="space-y-2 rounded-xl bg-indigo-50 p-4 text-indigo-950">
        <strong>Ready for a supervised pilot?</strong>
        <p className="text-sm">The encrypted face reference stays on the paired iPad. Removal or expiry destroys the server key share and test records. The iPad clears unusable encrypted data on its next sync. Administrative audit entries use a random slot ID for up to 30 days.</p>
        {readiness.map((label,i)=><label className={check} key={i}><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={!!checked[i]} onChange={e=>{const values=[...checked];values[i]=e.target.checked;setChecked(values)}}/>{label}</label>)}
        <button className={solid} disabled={busy||!readiness.every((_,i)=>checked[i])} onClick={()=>run('start')}>Open volunteer pilot</button>
      </div></>:<>
        {code&&!state.paused&&<div role="status" className="rounded-xl bg-emerald-50 p-4 text-emerald-950">
          <p className="font-semibold">With {code.name} at the iPad, tap Enroll with HR.</p>
          <code className="my-2 block text-2xl font-bold tracking-wider">{code.digits.match(/.{4}/g)?.join(' ')}</code>
          <p className="text-sm">One use before {date(code.until)} Manila time. The volunteer gets their own test ID on the iPad. Stay until enrollment finishes.</p>
          <button className={plain} onClick={()=>run()}>Hide code & refresh</button>
        </div>}
        {tab==='team'?<>
          {!state.paused&&<p className="text-sm">Choose Start station test on the paired iPad. Volunteer buttons appear within 45 seconds. Refresh this panel after each enrollment. Test arrivals and departures after each official punch.</p>}
          {!state.paused&&!!state.remaining&&<div className="rounded-xl bg-slate-50 p-4 text-slate-900">
            {state.people?.some(p=>p.requested)&&<p className="mb-2 text-sm text-indigo-800"><strong>Registration requests from My Profile</strong> · {state.people.filter(p=>p.requested).length} waiting. Meet each person at the iPad before issuing a code.</p>}
            <label className="block font-semibold">Add a volunteer · {state.remaining} places left
              <select disabled={busy} className="mt-2 block min-h-12 w-full rounded-xl border bg-white px-3" value={selected} onChange={e=>{setSelected(e.target.value);setWitnessed(false);setCode(undefined)}}>
                <option value="">Select an active MOA employee</option>
                {state.people?.map(p=><option value={p.id} key={p.id}>{p.requested?'Requested · ':''}{p.name}{p.code?' · '+p.code:''}</option>)}
              </select>
            </label>
            <label className={check}><input className="h-5 w-5 shrink-0" type="checkbox" checked={witnessed} onChange={e=>setWitnessed(e.target.checked)}/>I checked this volunteer’s identity in person. They read the notice and chose to participate.</label>
            <button className={solid} disabled={busy||!selected||!witnessed} onClick={()=>run('invite',selected)}>Generate enrollment code</button>
          </div>}
          {members.map(m=><div key={m.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 py-2">
            <div><strong>{m.name}</strong> {m.code}<p className="text-sm">{m.activated?'Enrolled '+date(m.activated):m.inProgress?'Enrollment in progress':'Invited until '+date(m.pendingUntil!)}</p></div>
            <button disabled={busy} className={warning} onClick={()=>setConfirm(m.id)}>{m.activated?'Remove & erase':'Cancel invitation'}</button>
          </div>)}
          <p className="text-sm">To replace a lost code or enroll again, remove the old entry and invite the volunteer again. Removing an enrolled volunteer also erases their test history.</p>
        </>:<div>
          <p className="mb-2 text-sm">Latest 100 attempts · Manila time. An incomplete check has no effect on pay or attendance.</p>
          {!logs.length&&<p className="rounded-xl bg-slate-50 p-4 text-slate-800">No test activity yet.</p>}
          {logs.map((e,i)=><div key={i} className="flex flex-wrap justify-between gap-2 border-b py-3 text-sm">
            <div><strong>{e.name}</strong> · {{in:'Test in',out:'Test out',enroll:'Enrollment'}[e.action]}<p>First attempt {date(e.started)} · {e.tries} {e.tries===1?'try':'tries'}</p></div>
            <strong>{e.confirmed?'Confirmed '+date(e.confirmed):e.closed?'Incomplete':'In progress'}</strong>
          </div>)}
        </div>}
        {state.canEnd&&<button className={warning} disabled={busy} onClick={()=>setConfirm('end')}>End pilot early</button>}
        {(removing||confirm==='end')&&<div className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-950" role="alert">
          <p>{removing?'Remove '+removing.name+' from the pilot?':'End the pilot for everyone?'} This immediately revokes access and erases the affected face keys and test records. {confirm==='end'?'Ending the pilot also removes every daily review. Print the summary first if needed. ':''}Official attendance stays intact.</p>
          <button className={warning} disabled={busy} onClick={()=>removing?run('remove',removing.id):run('end')}>Confirm erasure</button>
          <button className={plain} onClick={()=>setConfirm('')}>Keep</button>
        </div>}
      </>}
      </>}
    </div>}
  </section>
}
