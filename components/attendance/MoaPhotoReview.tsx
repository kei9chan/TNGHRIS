import React,{useCallback,useEffect,useState} from 'react'
import {Link,useLocation} from 'react-router-dom'
import {channelRpc} from '../../services/attendanceChannels'
import {supabase} from '../../services/supabaseClient'
import {useAuth} from '../../hooks/useAuth'
import {Role} from '../../types'
import EmployeePhoto from '../employees/EmployeePhoto'

type Counts={access:boolean,manager:boolean,missing:number,pending:number,approved:number,flags:number}
type Photo={id:string,full_name:string,storage_path:string|null,approved_at:string|null,self?:boolean}
type Person=Photo & {code:string|null,badge:boolean,pin:boolean,photo_id:string|null}
type Check=Photo & {captured_at:string,action:string,method:string,outcome:string,status:string,decision?:string,note?:string,reviewer?:string,reviewed_at?:string}
type Report=Counts & {people:Person[],checks:Check[],history:Check[]}
const tags:Record<string,string>={
  similar:'Similar photo',uncertain:'Uncertain match',different:'Possible mismatch',none:'No face detected',multiple:'Multiple faces',
  unclear:'Unclear photo',unavailable:'Comparison incomplete',unknown:'Unknown ID',waiting:'Comparing…',changed:'Reference changed',no_reference:'No approved photo'
}
const buttons='min-h-11 rounded-xl px-4 py-2 font-semibold text-sm disabled:opacity-50'
const primary=buttons+' bg-indigo-700 text-white'
const plain=buttons+' border border-slate-300 dark:border-slate-600'
const time=(value:string)=>new Date(value).toLocaleString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})
const review=<T,>(p_action:string,args={})=>channelRpc<T>('punch_moa_review',{p_action,...args})
const status=(p:Person)=>!p.storage_path?'missing':p.approved_at?'approved':'pending'
const labels={missing:'Missing photos',pending:'Awaiting approval',approved:'Approved photos',flags:'Punches to review',history:'Recent checks'}
type Tab=keyof typeof labels
export function usePunchRole(){
  const {user}=useAuth()
  const has=(role:Role)=>user?.role===role||!!user?.roles?.includes(role)
  const manager=has(Role.Admin)||has(Role.HRManager)
  return {manager,reviewer:manager||has(Role.HRStaff),id:user?.id}
}
export function usePhotoActions(){
  const {id,reviewer}=usePunchRole()
  const [counts,set]=useState<Counts>()
  useEffect(()=>{
    let live=true
    set(undefined)
    if(!id||!reviewer)return
    const refresh=()=>{if(!document.hidden)void review<Counts>('counts').then(v=>{if(live)set(v)}).catch(()=>{})}
    refresh()
    const timer=setInterval(refresh,60000)
    window.addEventListener('focus',refresh)
    return ()=>{live=false;clearInterval(timer);window.removeEventListener('focus',refresh)}
  },[id,reviewer])
  if(!counts?.access||!(counts.missing+counts.pending+counts.flags))return null
  const path=counts.manager?'/payroll/punch-station':'/payroll/punch-review'
  return <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-indigo-950">
    <strong>Gootopia MOA · Punch Station</strong>
    <div className="mt-2 flex flex-wrap gap-2">
      {(['flags','missing','pending'] as const).map(t=>counts[t]>0&&<Link key={t} className="rounded-lg bg-white px-3 py-2 font-semibold underline" to={path+'#'+t}>{labels[t]} ({counts[t]}) →</Link>)}
    </div>
  </div>
}

function Evidence({row,close,reload}:{row:Person|Check,close:()=>void,reload:()=>Promise<void>}){
  const [image,setImage]=useState(''),[punch,setPunch]=useState('')
  const profile=React.useRef<Blob|null>(null)
  const [note,setNote]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const check='outcome' in row?row:null
  const person='photo_id' in row?row:null
  useEffect(()=>{
    let live=true,url=''
    const fail=()=>{if(live)setError('A photo could not be opened. Close and try again or ask HR for a replacement.')}
    if(row.storage_path)void supabase.storage.from('employee-profile-photos').download(row.storage_path).then(({data,error})=>{
      if(!live)return
      if(error||!data)return fail()
      profile.current=data;url=URL.createObjectURL(data);setImage(url)
    }).catch(fail)
    if(check)void channelRpc<string>('punch_station_photo',{p_id:check.id}).then(data=>{
      if(live)setPunch('data:image/jpeg;base64,'+data)
    }).catch(fail)
    return ()=>{live=false;if(url)URL.revokeObjectURL(url)}
  },[row])
  async function act(action:string){
    let v:number[]|null=null
    setBusy(true);setError('')
    try{
      if(action==='approve'){
        const {sample}=await import('../../punch-station/photoAudit')
        const result=await sample(profile.current!)
        if(!result.vector){
          if(result.issue==='unavailable')throw Error('The photo check could not load. Check your connection, then try again.')
          throw Error(tags[result.issue]+'. Upload a sharp, well-lit portrait with one face looking at the camera.')
        }
        v=result.vector
      }
      await review(action,{p_id:row.id,p_photo:person?.photo_id||null,p_vector:v,p_note:note.trim()||null})
      close();await reload()
    }catch(e){setError((e as Error).message)}
    finally{v?.fill(0);setBusy(false)}
  }
  return <div className="space-y-4 rounded-xl bg-slate-100 p-4 text-slate-950">
    <div className="flex items-center justify-between gap-3"><strong>{row.full_name||'Unknown ID'}</strong><button disabled={busy} className={plain} onClick={close}>Close</button></div>
    <div className="flex flex-wrap gap-4">
      <figure className="min-w-0 flex-1"><figcaption>{row.approved_at?'Approved reference':'Profile photo'}</figcaption>
        {image?<img className="mt-1 max-h-60 w-full rounded-xl bg-slate-200 object-contain" src={image} alt="Employee profile"/>:<p>{row.storage_path?'Opening photo…':'No photo available'}</p>}
      </figure>
      {check&&<figure className="min-w-0 flex-1"><figcaption>Punch photo</figcaption>{punch?<img className="mt-1 max-h-60 w-full rounded-xl bg-slate-200 object-contain" alt="Punch capture" src={punch}/>:<p>Opening photo…</p>}</figure>}
    </div>
    {row.self?<p>Ask another HR reviewer to handle your record.</p>:person&&person.storage_path&&<>
      {person.approved_at?<><p>Approved {time(person.approved_at)} Manila time. Revoking removes the encrypted reference.</p>
        <button className={plain} disabled={busy} onClick={()=>{if(confirm('Remove this photo from future comparisons?'))void act('revoke')}}>Revoke approval</button></>:
        <><p>Verify this photo against the employee in person or a trusted HR record. Confirm the employee received the photo and AI notice before approval. This saves an encrypted face reference for attendance review.</p>
        <button className={primary} disabled={busy||!image||!profile.current} onClick={()=>void act('approve')}>{busy?'Checking photo…':'I verified this employee · Approve photo'}</button></>}
    </>}
    {check&&<><p>{tags[check.outcome]} · {check.status}</p>
      {check.decision?<p>{check.decision==='cleared'?'Cleared':'Marked for follow-up'} by {check.reviewer} · {time(check.reviewed_at!)}<br/>{check.note}</p>:
      !row.self&&!['waiting','similar'].includes(check.outcome)&&<>
        <label className="block font-semibold">HR review note<textarea className="block mt-1 w-full rounded-lg border bg-white p-3 font-normal" maxLength={500} disabled={busy} value={note} onChange={e=>setNote(e.target.value)} placeholder="What did you verify or refer for follow-up?"/></label>
        <div className="flex flex-wrap gap-2">
          <button className={primary} disabled={busy||!punch||note.trim().length<3} onClick={()=>void act('cleared')}>Clear photo flag</button>
          <button className={plain} disabled={busy||!punch||note.trim().length<3} onClick={()=>void act('follow_up')}>Record HR follow-up</button>
        </div><p className="text-sm">Both actions close this photo review. Handle any attendance correction separately.</p>
      </>}
    </>}
    {error&&<p role="alert" className="text-red-800">{error}</p>}
  </div>
}

export default function MoaPhotoReview({onRoster}:{onRoster?:(people:{id:string,name:string}[])=>void}){
  const [report,set]=useState<Report>()
  const [error,setError]=useState('')
  const [selected,select]=useState<string>()
  const inFlight=React.useRef(0)
  const [query,search]=useState('')
  const {hash}=useLocation()
  const [tab,change]=useState<Tab>('missing')
  const choose=(value:Tab)=>{change(value);select(undefined);search('')}
  useEffect(()=>{if(Object.hasOwn(labels,hash.slice(1)))choose(hash.slice(1) as Tab)},[hash])
  const load=useCallback(async()=>{
    setError('')
    const seq=++inFlight.current
    try{
      const r=await review<Report>('list')
      if(seq!==inFlight.current)return
      set(r);select(undefined)
      onRoster?.((r.people||[]).map(p=>({id:p.id,name:p.full_name+(p.code?' · '+p.code:' · Missing number')})))
    }
    catch(e){if(seq===inFlight.current)setError((e as Error).message)}
  },[onRoster])
  useEffect(()=>{void load()},[load])
  useEffect(()=>{
    const hide=()=>{if(document.hidden)select(undefined)}
    document.addEventListener('visibilitychange',hide)
    const timer=setInterval(()=>{if(!document.hidden&&!selected)void load()},60000)
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',hide)}
  },[selected,load])
  if(!report||error)return <p role="status">{error||'Loading photo review…'} {error&&<button className={plain} onClick={load}>Retry</button>}</p>
  if(!report.access)return <p>MOA photo review is restricted to HR and Admin with Gootopia MOA access.</p>
  const list:(Person|Check)[]=tab==='flags'?report.checks:tab==='history'?report.history:report.people.filter(p=>status(p)===tab)
  const rows=list.filter(p=>(p.full_name||'Unknown ID').toLowerCase().includes(query.toLowerCase().trim()))
  return <section className="space-y-4 rounded-2xl border bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-800 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><p className="text-sm font-semibold text-indigo-700 dark:text-indigo-200">Gootopia MOA · {report.people.length} active employees</p><h2 className="text-xl font-bold">Attendance photos</h2></div>
      <button className={plain} onClick={load}>Refresh</button>
    </div>
    <p className="text-sm">AI compares each ID or PIN punch with one HR-approved photo. A flag calls for a human check. It never changes attendance or pay.</p>
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">{(Object.keys(labels) as Tab[]).map(t=>
      <button key={t} aria-pressed={tab===t} onClick={()=>choose(t)} className={'rounded-xl border p-3 text-left text-sm font-medium '+(tab===t?'bg-indigo-700 text-white border-indigo-700':'dark:border-slate-600 hover:border-indigo-500')}>
        {labels[t]}<span className="block text-2xl font-bold">{t==='history'?report.history.length:report[t]}</span>
      </button>)}</div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm">{tab==='flags'?'Oldest first · up to 100 open reviews':tab==='history'?'Latest 50 checks and HR decisions · Manila time':tab==='missing'?'Upload a clear portrait or ask the employee to use My Profile.':tab==='pending'?'Open each photo to verify the employee.':'Replacing a photo requires fresh approval.'}</p>
      <input className="min-h-11 max-w-full rounded-xl border bg-white px-3 text-slate-950" aria-label="Find employee" placeholder="Find employee" value={query} onChange={e=>{search(e.target.value);select(undefined)}}/>
    </div>
    <div className="max-h-[34rem] divide-y overflow-y-auto dark:divide-slate-600">
      {!rows.length&&<p className="p-5 text-center">{query?'No matching employees.':tab==='flags'?'No punches need review.':'Nothing here yet.'}</p>}
      {rows.map(row=><div key={row.id} className="py-3">
        <div className="flex flex-wrap items-center gap-3">
          {'photo_id' in row&&<EmployeePhoto employeeId={row.id} name={row.full_name} editable onUploaded={load} fitPhoto/>}
          <div className="min-w-0 flex-1"><strong>{row.full_name||'Unknown ID'}</strong>
            {'outcome' in row?<><p className="text-sm">{row.action.replaceAll('_',' ')} · {row.method==='BADGE'?'ID':'PIN'} · {time(row.captured_at)}</p>
              <strong className="text-sm">{tags[row.outcome]}{row.decision==='cleared'?' · Cleared':row.decision?' · HR follow-up recorded':''}</strong></>:
              <p className="text-sm">{row.code?.trim()||'Employee number needed for PIN'} · {row.badge?'ID enabled':'No active ID'} · {row.pin?'PIN enabled':'No active PIN'}</p>}
          </div>
          {selected!==row.id&&('outcome' in row||row.storage_path)&&<button className={plain} onClick={()=>{inFlight.current++;select(row.id)}}>{tab==='pending'?'Verify photo':'View photos'}</button>}
        </div>
        {selected===row.id&&<Evidence row={row} close={()=>select(undefined)} reload={load}/>}
      </div>)}
    </div>
  </section>
}
