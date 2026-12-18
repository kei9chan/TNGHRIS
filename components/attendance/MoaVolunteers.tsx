import React,{useEffect,useState} from 'react'
import {channelRpc} from '../../services/attendanceChannels'
import MoaAttendanceComparison from './MoaAttendanceComparison'

type Person={id:string;name:string;code:string|null}
type Member=Person & {activated:string|null;pendingUntil:string|null;inProgress:boolean}
type Entry={name:string;action:'in'|'out'|'enroll';started:string;confirmed:string|null;tries:number;closed:boolean}
type State={hr:boolean;paired:boolean;canEnd?:boolean;until?:string;members?:Member[];people?:Person[];remaining?:number;events?:Entry[];invitation?:string;invitedSlot?:string}
type Action='status'|'start'|'invite'|'end'|'remove'
const date=(stamp:string)=>new Date(stamp).toLocaleString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
const solid='min-h-11 rounded-xl bg-indigo-700 text-white px-4 py-2 font-semibold disabled:opacity-40'
const plain='min-h-11 px-3 py-2 font-semibold text-indigo-800 dark:text-indigo-200'
const warning='min-h-11 rounded-xl px-3 py-2 font-semibold text-red-800 bg-red-50'
const check='flex items-start gap-3 py-2 text-sm'
const readiness=[
 'We tested the mounted iPad, Guided Access, rotation lock, restart, camera and lighting.',
 'Our privacy review and lawful basis are documented. We explained the purpose, retention and withdrawal process.',
 'Participation is optional. Everyone can use the regular clock, which remains official for work and pay.'
]

export default function MoaVolunteers({revision}:{revision:string}){
  const [state,setState]=useState<State>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [selected,setSelected]=useState('')
  const [checked,setChecked]=useState<boolean[]>([])
  const [witnessed,setWitnessed]=useState(false)
  const [confirm,setConfirm]=useState('')
  const [code,setCode]=useState<{digits:string;until:string;name:string}>()
  const [tab,setTab]=useState<'team'|'log'|'compare'>('team')
  const [open,setOpen]=useState(false)
  const seq=React.useRef(0)
  const hide=()=>{setCode(undefined);setConfirm('');setWitnessed(false);setChecked([]);setSelected('')}
  const selectTab=(value:typeof tab)=>{if(value!==tab){hide();setTab(value)}}
  async function run(action:Action='status',subject?:string){
    const call=++seq.current
    setBusy(true);setError('');hide()
    try{
      const next=await channelRpc<State>('moa_volunteer_hr',{p_action:action,p_subject:subject||null,p_confirmed:action!=='status'})
      if(call!==seq.current)return
      const {invitation,invitedSlot,...clean}=next
      if(!clean.until)setTab(value=>value==='log'?'team':value)
      setState(clean)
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
    const change=()=>{if(document.hidden)hide();else void run()}
    document.addEventListener('visibilitychange',change)
    return ()=>{seq.current++;document.removeEventListener('visibilitychange',change)}
  },[revision])
  useEffect(()=>{
    if(!code)return
    const timer=setTimeout(()=>{setCode(undefined);void run()},Math.max(0,Date.parse(code.until)-Date.now()))
    return ()=>clearTimeout(timer)
  },[code])
  const members=state?.members||[]
  const logs=state?.events||[]
  const enrolled=members.filter(m=>m.activated).length
  const removing=members.find(m=>m.id===confirm)
  return <section id="moa-volunteers" className="mt-5 border-t border-indigo-100 pt-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" aria-expanded={open} disabled={busy} onClick={()=>{setOpen(!open);hide();if(!open)void run()}} className="min-h-11 text-left font-bold">
        {open?'▾':'▸'} Volunteer enrollment & test punches
      </button>
      <span className="rounded-full bg-indigo-50 px-3 py-1 text-sm font-semibold text-indigo-900">
        {state?.until?'Test only · Until '+date(state.until):state?'Enrollment off':error?'Status unavailable':'Checking pilot'}
      </span>
    </div>
    {error&&<p role="alert" className="text-red-700">{error} <button className={plain} disabled={busy} onClick={()=>run()}>Refresh</button></p>}
    {open&&state&&<div className="mt-2 space-y-3">
      <p className="text-sm">Gootopia MOA only · Up to 10 volunteers · 14 days or until pairing expires. Continue official clock-ins, clock-outs and breaks as usual.</p>
      {!state.hr?<p className="rounded-xl bg-slate-100 p-3 text-slate-800">MOA HR staff and HR managers with attendance access can enroll volunteers and review test punches. The personal face check remains available on the iPad.</p>
      :!state.paired?<p>Pair the test iPad above before opening enrollment.</p>
      :<>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Pilot views">
          <button type="button" aria-pressed={tab==='team'} className={tab==='team'?solid:plain} onClick={()=>selectTab('team')}>{state.until?'Volunteers · '+enrolled+' enrolled':'Pilot setup'}</button>
          {state.until&&<button type="button" aria-pressed={tab==='log'} className={tab==='log'?solid:plain} onClick={()=>selectTab('log')}>Test activity</button>}
          <button type="button" aria-pressed={tab==='compare'} className={tab==='compare'?solid:plain} onClick={()=>selectTab('compare')}>Compare attendance</button>
          <button type="button" className={plain} disabled={busy} onClick={()=>run()}>{busy?'Checking…':'Refresh'}</button>
        </div>
        {tab==='compare'?busy?<p role="status">Checking access…</p>:<MoaAttendanceComparison pilot={state}/>
        :!state.until?<div className="space-y-2 rounded-xl bg-indigo-50 p-4 text-indigo-950">
        <strong>Ready for a supervised pilot?</strong>
        <p className="text-sm">The encrypted face reference stays on the paired iPad. Removal or expiry destroys the server key share and test records. The iPad clears unusable encrypted data on its next sync. Administrative audit entries use a random slot ID for up to 30 days.</p>
        {readiness.map((label,i)=><label className={check} key={i}><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={!!checked[i]} onChange={e=>{const values=[...checked];values[i]=e.target.checked;setChecked(values)}}/>{label}</label>)}
        <button className={solid} disabled={busy||!readiness.every((_,i)=>checked[i])} onClick={()=>run('start')}>Open volunteer pilot</button>
      </div>:<>
        {code&&<div role="status" className="rounded-xl bg-emerald-50 p-4 text-emerald-950">
          <p className="font-semibold">With {code.name} at the iPad, tap Enroll with HR.</p>
          <code className="my-2 block text-2xl font-bold tracking-wider">{code.digits.match(/.{4}/g)?.join(' ')}</code>
          <p className="text-sm">One use before {date(code.until)} Manila time. The volunteer gets their own test ID on the iPad. Stay until enrollment finishes.</p>
          <button className={plain} onClick={()=>run()}>Hide code & refresh</button>
        </div>}
        {tab==='team'?<>
          <p className="text-sm">Start station test on the paired iPad. The volunteer buttons appear within 45 seconds. Use the Refresh button here after each enrollment.</p>
          {!!state.remaining&&<div className="rounded-xl bg-slate-50 p-4 text-slate-900">
            <label className="block font-semibold">Add a volunteer · {state.remaining} places left
              <select disabled={busy} className="mt-2 block min-h-12 w-full rounded-xl border bg-white px-3" value={selected} onChange={e=>{setSelected(e.target.value);setWitnessed(false);setCode(undefined)}}>
                <option value="">Select an active MOA employee</option>
                {state.people?.map(p=><option value={p.id} key={p.id}>{p.name}{p.code?' · '+p.code:''}</option>)}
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
          <p>{removing?'Remove '+removing.name+' from the pilot?':'End the pilot for everyone?'} This immediately revokes access and erases the affected face keys and test records. Official attendance stays intact.</p>
          <button className={warning} disabled={busy} onClick={()=>removing?run('remove',removing.id):run('end')}>Confirm erasure</button>
          <button className={plain} onClick={()=>setConfirm('')}>Keep</button>
        </div>}
      </>}
      </>}
    </div>}
  </section>
}
