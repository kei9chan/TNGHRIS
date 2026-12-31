import React,{useState,useEffect,useRef,useCallback} from 'react'
import {useLocation} from 'react-router-dom'
import {useAuth} from '../../../hooks/useAuth'
import {Role} from '../../../types'
import {usePersonalServiceDashboard} from '../PersonalServiceAction'
import {pipeline,names,type Bucket} from '../../../modules/nte/casePipeline'
import {IncidentLinks,PipelineSummary} from './PipelineSummary'
import {api,Data,Case,laneName,stageStart,stageDays,matchIncidents,Show,Drill,Task,Filters,categories,category,days,due,age,ph,fmt,filtered,blank,isOpen,oldest,ranges,requestStatus,stages,late} from './model'
import {Mark,Badge} from './visual'
import {Status,Timeline} from './Timeline'
import {Workload} from './Reports'
import Actions from './Actions'
import {CycleReview} from './CycleReview'
import './monitor.css'

const label:Record<string,string>={...categories,...stages,personal:'To serve in person',evidence:'Missing evidence',decision:'NOD preparation',open:'Total open NTEs',approval:'Awaiting NTE approval',service:'Awaiting NTE service',explanation:'Employee explanation',review:'Decision approval',delivery:'Decision service',month:'Completed this month',today:'Actions due today',pending:'Unanswered follow-ups'}
const tones:Record<string,string>={personal:'violet',service:'violet',evidence:'amber',decision:'red',late:'red',escalated:'red',missed:'red',month:'green',closed:'green',pending:'violet',today:'amber'}
const group=(v:Case[],k:string,d:Data)=>v.filter(c=>category(c,k,d.today,d.mode==='staff'))
type Props={data:Data;drill:Drill;show:Show}
function Cards({data,drill}:Props){
 const staff=data.mode==='staff'
 function card(k:string,big=false){
  const rows=group(data.cases,k,data),over=rows.filter(c=>late(c,staff)).length,hi=oldest(k==='personal'?rows.map(c=>({...c,days:age(c.personal_day,data.today)})):rows)
  return <button type="button" key={k} className={big?'nw-card':'nw-stat'} style={{'--accent':'var(--'+(tones[k]||'ink')+')'} as React.CSSProperties}
    onClick={()=>drill(k)}>{big&&<Badge kind={k}/>}<div>{label[k]}<strong>{rows.length}</strong>
     {k!=='month'&&k!=='closed'&&<small>{rows.length?hi!=null?'Oldest '+days(hi):'Date unavailable':'None pending'}{over?' · '+over+' overdue':''}</small>}</div></button>
 }
 return <>
  {staff&&<div className="nw-row" style={{marginBottom:10}}>{['open','today','late','pending','blocked','missed','month'].map(k=><button key={k} className="nw-link" onClick={()=>drill(k)}>{label[k]} · {group(data.cases,k,data).length}</button>)}</div>}
  <div className="nw-cards">{['personal','evidence','decision'].map(k=>card(k,true))}</div>
  <details><summary>NTE actions and alerts</summary><div className="nw-stats">{['open','approval','service','explanation','review','delivery','implementation','late',...(!staff?['unassigned']:[]),'blocked','pending','missed','escalated','missing','closed'].map(k=>card(k))}</div></details>
 </>
}
function FollowList({data,filters:f,apply,show,choose}:{data:Data;filters:Filters;apply:(v:Filters)=>void;show:Show;choose:(id:string)=>void}){
 const [selected,setSelected]=useState<string[]>([]),[page,setPage]=useState(0)
 const staff=data.mode==='staff',rows=filtered(data.cases,f,data.today,staff),limit=15
 const incidents=matchIncidents(data,f)
 const index=Math.min(page,Math.max(0,Math.ceil(rows.length/limit)-1)),visible=rows.slice(index*limit,(index+1)*limit)
 const active=rows.filter(isOpen),over=active.filter(c=>c.overdue),items=active.filter(c=>selected.includes(c.id))
 const set=(k:keyof Filters,v:string)=>{setSelected([]);setPage(0);apply({...f,[k]:v,...(k==='lane'?{category:v==='closed'?'closed':v?'pipelineOpen':'open',stage:''}:{})})}
 const unitNames=new Map<string,string>([...(data.units||[]).map(u=>[u.id,u.name] as const),...(data.incidents||[]).map(r=>[r.bu||'unknown',r.unit||data.units?.find(u=>u.id===r.bu)?.name||'Unspecified business unit'] as const),...data.cases.map(c=>[c.bu||'unknown',c.unit] as const)])
 const staffNames=new Map<string,string>(data.cases.filter(c=>c.hr).map(c=>[c.hr!,c.owner||'HR']))
 const owners=Array.from(new Set(data.cases.map(c=>c.responsible||c.party)))
 const catOptions=Object.entries({...categories,...(!staff?{unassigned:'Unassigned',staffLate:'Overdue HR actions'}:{})}).filter(([k])=>k!=='batch'||f.category==='batch')
 const select=(k:keyof Filters,title:string,opts:[string,string][])=> <label>{title}<select value={f[k]} onChange={e=>set(k,e.target.value)}>{k!=='category'&&<option value="">All</option>}{opts.map(([v,l])=><option value={v} key={v}>{l}</option>)}</select></label>
 const check=(c:Case)=>!staff&&isOpen(c)?<input aria-label={'Select '+c.ref} type="checkbox" checked={selected.includes(c.id)} onChange={e=>setSelected(e.target.checked?[...selected,c.id]:selected.filter(k=>k!==c.id))}/>:null
 const quick=(c:Case)=><div className="nw-links">
  <button className="nw-link" onClick={()=>choose(c.id)}>Timeline →</button>
  {isOpen(c)&&(staff?<button className="nw-link" onClick={()=>show({action:'response',items:[c]})}>Update</button>:<button className="nw-link" onClick={()=>show({action:c.hr?'bump':'assign',items:[c]})}>{c.hr?'Bump':'Assign HR'}</button>)}
 </div>
 return <>
  <div className="nw-form">
   <label>Search<input type="search" value={f.q} placeholder="Reference, name or unit" onChange={e=>set('q',e.target.value)}/></label>
   {select('unit','Business unit',Array.from(unitNames))}{select('lane','Kanban stage',[...pipeline.map(([k,l]):[string,string]=>[k,l]),['awaiting-service',names['awaiting-service']]])}
   {select('category','Show',catOptions)}
   <button className="nw-link" onClick={()=>{setSelected([]);setPage(0);apply(blank)}}>Reset filters</button>
  </div>
  <details><summary>More filters</summary><div className="nw-form">
   {!staff&&select('person','Assigned HR',Array.from(staffNames))}{select('party','Current owner',owners.map(v=>[v,v]))}
   {select('stage','Current action',Object.entries(stages))}
   {select('wait','In step',ranges.map(v=>[v,v]))}
   <label>Created from<input type="date" value={f.from} onChange={e=>set('from',e.target.value)}/></label>
   <label>Created to<input type="date" value={f.to} onChange={e=>set('to',e.target.value)}/></label>
  </div></details>
  <div className="nw-row"><h4>{f.lane?names[f.lane as Bucket]:staff&&f.category==='open'?'Needs My Attention Today':f.category==='blocked'?'Requires Management Intervention':label[f.category]||'Follow-ups'} · {rows.length+incidents.length}</h4>
   {!staff&&!!active.length&&<div className="nw-links">
    <button className="nw-link" onClick={()=>setSelected(items.length===active.length?[]:active.map(c=>c.id))}>{items.length===active.length?'Clear selection':'Select all '+active.length}</button>
    {items.length>0&&<><button className="nw-btn primary" onClick={()=>show({action:'bump',items})}>Bump selected ({items.length})</button>
     <button className="nw-btn" onClick={()=>show({action:'assign',items})}>Assign or reassign</button></>}
    <button disabled={!over.length} className="nw-btn" onClick={()=>show({action:'bump',items:over,onlyLate:true})}>Bump overdue ({over.length})</button></div>}
  </div>
  {staff&&<small>Requests, missed commitments and escalations first. Waiting on others is shown separately from your overdue actions.</small>}
  {f.person&&<button className="nw-link" onClick={()=>set('person','')}>{staffNames.get(f.person)} ×</button>}
  <IncidentLinks rows={incidents} data={data}/>
  {!rows.length?(incidents.length?null:<p className="nw-note nw-section">No cases match these filters.</p>):<>
   <div className="nw-scroll nw-list"><table><thead><tr><th>Case / BU</th><th>Step / owner</th><th>In step</th><th>Since sent</th><th>HR check-in</th><th>Actions</th></tr></thead>
    <tbody>{visible.map(c=><tr key={c.id}>
     <td>{check(c)} <button className="nw-count" onClick={()=>choose(c.id)}>{c.ref}</button><div>{c.employee}</div><small>{c.unit}</small></td>
     <td><b>{laneName(c)}</b><small>{stages[c.stage]} · {c.responsible||c.party}</small><small>{c.next_action}</small><small>HR · {c.owner||'Unassigned'}</small></td>
     <td><b>{days(stageDays(c,data.today))}</b>{stageStart(c)&&<small>{fmt(stageStart(c))}</small>}</td>
     <td>{days(age(c.sent,isOpen(c)?data.today:c.closed))}<small>{fmt(c.sent)}</small></td>
     <td><Status row={c} data={data}/><small>{due(c,staff)?'Due '+fmt(due(c,staff)):requestStatus(c)}</small>{c.requested_update&&<small>{requestStatus(c)}</small>}</td>
     <td>{quick(c)}<details><summary>Dates &amp; details</summary><div style={{minWidth:155}}>{details(c)}</div></details></td></tr>)}</tbody></table></div>
   {visible.map(c=><div className="nw-item nw-box" key={c.id}><div className="nw-row"><div>{check(c)} <button className="nw-count" onClick={()=>choose(c.id)}>{c.ref}</button></div><Status row={c} data={data}/></div>
    <b>{c.employee} · {c.unit}</b><p>{laneName(c)} · {days(stageDays(c,data.today))}<small>{c.responsible||c.party} · HR {c.owner||'Unassigned'}</small></p>
    <p>{c.next_action}</p><small>{due(c,staff)?'Due '+fmt(due(c,staff))+' · ':''}{requestStatus(c)}</small>
    {quick(c)}<details><summary>Dates &amp; details</summary>{details(c)}</details></div>)}
   {rows.length>limit&&<div className="nw-row"><button className="nw-btn" disabled={!index} onClick={()=>setPage(index-1)}>Previous</button><span>Page {index+1} of {Math.ceil(rows.length/limit)}</span><button className="nw-btn" disabled={(index+1)*limit>=rows.length} onClick={()=>setPage(index+1)}>Next</button></div>}
  </>}
 </>
}
function details(c:Case){
 return <>{[['Created',c.created],['Sent',c.sent],['Served',c.served],['Original due',c.original_due],['Last activity',c.last_activity],['Follow-up',c.last_request],['Expected',c.promised],['Check-in',due(c)],['Escalated',c.escalated_at]].map(([label,d])=><small key={label}>{label} · {d?fmt(d,true):'—'}</small>)}<small>{c.blocker?.reason||c.update_body?.reason}</small></>
}


function ServiceTools(){return usePersonalServiceDashboard()}
export function useNteMonitoring(){
 const {user}=useAuth(),location=useLocation()
 const canSee=user&&[user.role,...(user.roles||[])].some(r=>[Role.BOD,Role.HRManager,Role.HRStaff].includes(r))
 const params=new URLSearchParams(location.search)
 const batch=params.get('nteBatch')||'',caseId=params.get('nteCase')||''
 const key=canSee?user.id+'/'+batch+'/'+caseId:null
 const [loaded,setLoaded]=useState<{key:string;data?:Data;failed?:boolean}>()
 const [version,reload]=useState(0)
 const refresh=useCallback(()=>reload(v=>v+1),[])
 useEffect(()=>{
  if(!key)return
  let alive=true,pending=false
  const load=async()=>{
   if(!alive||pending)return
   pending=true
   try{
    const data=await api<Data>('list',/^[a-f0-9-]{36}$/.test(batch)?{batch}:{})
    if(alive)setLoaded({key,data})
   }catch{if(alive)setLoaded({key,failed:true})}
   finally{pending=false}
  }
  const visible=()=>{if(!document.hidden)void load()}
  const timer=setInterval(visible,30000)
  void load()
  window.addEventListener('focus',visible);document.addEventListener('visibilitychange',visible)
  return ()=>{alive=false;clearInterval(timer);window.removeEventListener('focus',visible);document.removeEventListener('visibilitychange',visible)}
 },[key,version])
 if(!key||loaded?.key!==key)return null
 if(loaded.failed)return <p role="alert">NTE follow-ups could not load. <button className="underline" onClick={refresh}>Retry</button></p>
 if(!loaded.data||loaded.data.mode==='none')return null
 return <Monitor key={key} data={loaded.data} refresh={refresh} batch={batch} caseId={caseId}/>
}
type Tab='cycle'|'units'|'list'|'case'|'team'|'tools'
function Monitor({data,refresh,batch,caseId}:{key?:React.Key;data:Data;refresh:()=>void;batch:string;caseId:string}){
 const staff=data.mode==='staff'
 const [tab,setTab]=useState<Tab>(caseId?'case':batch||staff?'list':'units')
 const [filter,apply]=useState<Filters>({...blank,category:batch?'batch':'open'})
 const [id,select]=useState(caseId),[task,show]=useState<Task>(),[message,say]=useState('')
 const panel=useRef<HTMLElement>(null)
 const focus=()=>requestAnimationFrame(()=>{panel.current?.scrollIntoView({block:'start'});panel.current?.focus({preventScroll:true})})
 useEffect(()=>{if(window.location.hash==='#nte-personal-service')focus()},[])
 const c=data.cases.find(x=>x.id===id)
 const choose=(id:string)=>{select(id);setTab('case');focus()}
 const switchTab=(v:Tab)=>{setTab(v);if(v==='case'&&!c)select(filtered(data.cases,filter,data.today,staff)[0]?.id||data.cases[0]?.id||'');focus()}
 const drill:Drill=(k,f={})=>{
   apply({...blank,...(Object.hasOwn(stages,k)&&k!=='closed'?{category:'open',stage:k}:{category:k}),...f})
   switchTab('list')
 }
 const props={data,drill,show}
 const overdue=data.cases.filter(c=>isOpen(c)&&c.overdue)
 const tabs:[Tab,string][]=[['units','By BU'],['list','Follow-ups'],['case','Case timeline'],['team','HR workload'],['cycle','30-day review']]
 const validTask=task?.items.every(item=>data.cases.some(v=>v.id===item.id&&v.step===item.step&&v.hr===item.hr&&v.revision===item.revision))
 return <section className="nw" ref={panel} tabIndex={-1} id={tab==='tools'?'nte-monitor':'nte-personal-service'} aria-label={staff?'My NTE Cases':'NTE follow-ups'}>
  <div className="nw-top">
   <h3>{staff?'My NTE Cases':'NTE follow-ups'}</h3>
   <div className="nw-tabs">{tabs.filter(([k])=>!staff||k==='cycle'||k==='case'||k==='list').map(([k,t])=><button type="button" key={k} aria-pressed={tab===k} onClick={()=>switchTab(k)}><Mark kind={k}/>{t}</button>)}</div>
  </div>
  {message&&<div className="nw-note nw-row" role="status">{message}<button className="nw-link" onClick={()=>say('')}>Dismiss</button></div>}
  {(tab==='units'||staff&&tab==='list')&&<Cards {...props}/>}
  {tab==='units'&&!staff&&<PipelineSummary {...props}/>}
  {staff&&tab==='list'&&<details><summary>My Kanban stages</summary><PipelineSummary {...props}/></details>}
  {tab==='cycle'&&<CycleReview data={data} choose={choose}/>}
  {tab==='team'&&!staff&&<Workload {...props}/>}
  {tab==='list'&&<FollowList data={data} filters={filter} apply={apply} show={show} choose={choose}/>}
  {tab==='case'&&(c?<Timeline key={c.id} c={c} data={data} show={show} back={()=>switchTab('list')} refresh={refresh} choose={choose}/>:<div className="nw-note">This case is no longer available. <button className="nw-link" onClick={()=>drill('open')}>Review active assignments</button></div>)}
  {tab==='tools'&&data.mode==='head'&&<><button className="nw-link" onClick={()=>switchTab('units')}>← Back to monitoring</button><ServiceTools/></>}
  {!staff&&tab==='units'&&<div className="nw-row">
   <button className="nw-link" onClick={()=>drill('blocked')}>Requires Management Intervention · {group(data.cases,'blocked',data).length}</button>
   <button className="nw-btn" disabled={!overdue.length} onClick={()=>show({action:'bump',items:overdue,onlyLate:true})}><Mark kind="bell"/>Bump all overdue</button>
  </div>}
  <div className="nw-row nw-line"><small>Manila time · Internal targets only</small><div className="nw-links">
   <button className="nw-link" onClick={refresh}>Refresh</button>
   {data.mode==='head'&&tab!=='tools'&&<button className="nw-link" onClick={()=>switchTab('tools')}>Service tools</button>}
   {!staff&&<button className="nw-link" onClick={()=>show({action:'settings',items:[]})}>Monitoring targets</button>}
  </div></div>
  {task&&validTask&&<Actions task={task} data={data} close={()=>show(undefined)} saved={msg=>{show(undefined);say(msg);refresh()}}/>}
 </section>
}
