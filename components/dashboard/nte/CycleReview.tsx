import React,{useEffect,useState} from 'react'
import {workflowRpc} from '../../../modules/nte/workflow'
import {terminalIR} from '../../../modules/nte/casePipeline'
import {type Case,type Data,age,days,fmt,ph,irRef,stages} from './model'
import {checklist,plus,timing,type Cycle} from './cycle'

type Snapshot={today:string;actor:string;rows:Cycle[];holidays:string[]}
const call=(p_data:object)=>workflowRpc<Snapshot>('nte_cycle',{p_data})
const reasons=['CCTV','Witnesses','Financial audit','Employee request','Conference','Legal review','Management review','Other evidence']
const tracks=['Unscreened','Ordinary','Urgent review','Special deadline','Preventive suspension']
const date=(d?:string)=>d?ph(d):'Unknown'
function Detail({x,c,reload,today}:{key?:React.Key;x:Cycle;c:Case;reload:()=>void;today:string}){
 const [flags,check]=useState(x.flags),[route,screen]=useState(x.route),[due,setDue]=useState(x.special||'')
 const [reason,setReason]=useState(''),[target,setTarget]=useState(''),[busy,setBusy]=useState(false),[error,fail]=useState('')
 const elapsed=(start?:string,end?:string)=>days(age(start,end||today))
 const special=['Special deadline','Preventive suspension'].includes(route)
 const save=async(action:string)=>{
  setBusy(true);fail('')
  try{
   await call({action,id:c.id,revision:x.revision,handler:x.handler,step:x.step_key,
     ...(action==='check'?{checks:flags,track:route,due}:action==='request'?{reason,target}:{})})
   reload()
  }catch{fail('Not saved. Check scope, dates or newer changes and refresh.');setBusy(false)}
 }
 const min=x.effective?plus(x.effective>today?x.effective:today,1):''
 return <div className="nw-section nw-cycle-detail">
  <h4>Review record · {c.ref}</h4>
  <p>Receipt {date(c.served)} · Response due {date(c.reply_due)} · Reply {c.reply?date(c.reply):'None recorded'} · Window closed {date(c.window_closed)}</p>
  <p>Elapsed calendar time · Filing to NTE {elapsed(x.reported,c.created)} · Employee reply {c.served?elapsed(c.served,c.reply||c.window_closed):'Not served'} · Decision preparation {c.ready?elapsed(c.ready,c.reviewed):'Not ready'} · Approval {c.reviewed?elapsed(c.reviewed,c.decision_approved):'Not submitted'}</p>
  <p>Approval event {x.approved?'found':'unverified'} · Acknowledgment {x.signed?'found':'verify service'} · Rule link {x.coded?'found':'verify manually'} · Evidence reference {x.evidence?'found':'verify manually'} · {x.open_question?'Open evidence request':'No open request'} · Decision fields {x.review_fields}/9</p>
  <p>References alone do not prove completeness. Review the originals. Missing data never authorizes discipline.</p>
  <div className="nw-form">
   <label>Deadline screening<select value={route} onChange={e=>screen(e.target.value)}>{tracks.map(t=><option key={t}>{t}</option>)}</select></label>
   {special&&<label>Verified review date<input type="date" value={due} onChange={e=>setDue(e.target.value)}/></label>}
  </div>
  {route!=='Ordinary'&&<p>Check special deadlines immediately with HR. A planning extension cannot change legal, suspension or employee deadlines.</p>}
  <div className="cycle-checks">{Object.entries(checklist).map(([k,label])=><label key={k}><input type="checkbox" checked={flags.includes(k)} onChange={e=>check(e.target.checked?[...flags,k]:flags.filter(f=>f!==k))}/> {label}</label>)}</div>
  <button type="button" className="nw-btn primary" disabled={busy||special&&!due} onClick={()=>save('check')}>Save review only</button>
  <h4>Internal extension</h4>
  {x.pending?<div className="nw-row">Requested through {x.requested} · {x.events.find(e=>e.kind==='request')?.reason}
   {x.can_decide?<><button className="nw-btn" disabled={busy||x.route!=='Ordinary'||x.requested!<=today} onClick={()=>save('approve')}>Approve extension</button>
    <button className="nw-btn" disabled={busy} onClick={()=>save('decline')}>Decline extension</button></>:'Awaiting a different authorized reviewer'}</div>:
   x.route==='Ordinary'&&min&&x.reported!<=today?<div className="nw-form">
    <label>Reason<select value={reason} onChange={e=>setReason(e.target.value)}><option value="">Choose a reason</option>{reasons.map(r=><option key={r}>{r}</option>)}</select></label>
    <label>Proposed target<input type="date" value={target} min={min} onChange={e=>setTarget(e.target.value)}/></label>
    <button className="nw-btn" disabled={busy||!reason||!target||target<min} onClick={()=>save('request')}>Request extension</button>
   </div>:<p>Only cases screened and saved as ordinary with a verified report date can request more time.</p>}
  {error&&<p role="alert">{error}</p>}
  <details><summary>Review history ({x.events.length})</summary>{x.events.map((e,j)=><p key={j}>{fmt(e.at,true)} · {e.mine?'You':'Authorized reviewer'} · {e.kind} · {e.reason||e.track} {e.target||e.due} {e.checks?.join(', ')}</p>)}</details>
 </div>
}

export function CycleReview({data,choose}:{data:Data;choose:(id:string)=>void}){
 const [snap,set]=useState<Snapshot>(),[version,bump]=useState(0),[error,fail]=useState(false)
 const [filter,select]=useState('All'),[q,search]=useState(''),[picked,pick]=useState(''),[message,say]=useState('')
 useEffect(()=>{
  let live=true;fail(false)
  call({action:'list'}).then(v=>{if(live&&v.actor===data.who)set(v);else if(live)fail(true)}).catch(()=>{if(live)fail(true)})
  return ()=>{live=false}
 },[data,version])
 const refresh=()=>{set(undefined);bump(v=>v+1)}
 if(error)return <p role="alert">Review unavailable. <button className="nw-link" onClick={refresh}>Retry</button></p>
 if(!snap||snap.actor!==data.who)return <p>Loading review…</p>
 const {today,holidays}=snap
 const current=new Map(data.cases.filter(c=>!c.limited&&c.stage!=='closed'&&!c.decision_sent&&!c.delivered).map(c=>[c.id,c]))
 const all=snap.rows.flatMap(x=>{
  const c=current.get(x.notice)
  return c&&x.step_key===c.step&&(c.hr||null)===(x.handler||null)?[{x,c,...timing(x,today,holidays)}]:[]
 }).sort((a,b)=>Number(b.urgent)-Number(a.urgent)||(b.age??-1)-(a.age??-1)||a.c.ref.localeCompare(b.c.ref))
 const groups={
  All:all,'Past 30 days':all.filter(t=>(t.age||0)>30),'Due in 0–3 days':all.filter(t=>t.left!=null&&t.left>=0&&t.left<=3),
  'No HR owner':all.filter(t=>!t.c.hr),'Check evidence':all.filter(t=>!t.x.evidence||t.x.open_question),
  'Screen deadlines':all.filter(t=>t.x.route==='Unscreened'),Urgent:all.filter(t=>t.urgent),
  Extensions:all.filter(t=>t.x.pending),'Preview today':all.filter(t=>t.alerts.length)
 }
 const shown=groups[filter as keyof typeof groups].filter(({c})=>[c.ref,c.owner,c.party,c.unit,c.responsible,c.employee].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
 const ir=(data.incidents||[]).filter(v=>!terminalIR(v.status))
 return <div className="nw-section">
  <div className="nw-row"><h4>30-day case review · {today} Manila</h4><button className="nw-link" onClick={()=>{say('');refresh()}}>Refresh review</button></div>
  <p>From report filing to decision service. Original target = filing date + 30 calendar days. Extensions affect planning only. Stage deadlines remain separate.</p>
  <div className="nw-note">Preview only · No new HRIS, Telegram or email reminders are sent. Existing reminders continue. No case is closed or penalized here.</div>
  <details><summary>Reports before notice ({ir.length})</summary>{ir.map(v=><p key={irRef(v)}>{irRef(v)} · {v.unit} · {v.owner||'Unassigned'} · {days(age(v.created,today))} · Target {v.created?plus(ph(v.created),30):'Verify filing date'} · Review report and preserve evidence</p>)}</details>
  <div className="nw-links">{Object.entries(groups).map(([k,v])=><button key={k} className="nw-btn" aria-pressed={k===filter} onClick={()=>select(k)}>{k} · {v.length}</button>)}</div>
  <div className="nw-form"><label>Search visible notices<input type="search" value={q} onChange={e=>search(e.target.value)} placeholder="Reference, unit, person or role"/></label></div>
  <p>{filter} · {shown.length} notices. A missing assignment or reference needs verification.</p>
  {message&&<p role="status">{message}</p>}
  {shown.map(({x,c,status,age:elapsed,alerts,left})=><div key={c.id} className="cycle-item">
   <div className="nw-row"><h4>{c.ref} · {c.unit}</h4><strong style={{color:'var(--'+(left!=null&&left<0||x.special||status==='Urgent'?'red':'link')+')'}}>{status} · {days(elapsed)}</strong></div>
   <div className="cycle-grid">
    <div>Filed {date(x.reported)}<br/>Original {date(x.original)}{x.effective!==x.original&&<><br/>Extended to {x.effective}</>}<br/>{x.route} {x.special}</div>
    <div>{stages[c.stage]} · {days(age(c.started,today))}<br/>Waiting on {c.responsible||c.party}<br/>HR · {c.owner||'Unassigned'}</div>
    <div>{c.next_action}<br/>Stage due {date(c.deadline)}<br/>Checklist {x.flags.length}/8 {x.pending?'· Extension pending':''}</div>
   </div>
   <small>Reminder preview · {alerts.join(' · ')||'None today'}{alerts.length?' · '+(x.pending||!c.hr||elapsed!>30||x.special||status==='Urgent'?'Scoped management':c.party==='Decision approver'?'Decision approver':'Assigned HR'):''}</small>
   <div className="nw-links"><button className="nw-link" onClick={()=>{say('');pick(picked===c.id?'':c.id)}}>{picked===c.id?'Hide review':'Review checklist'}</button><button className="nw-link" onClick={()=>choose(c.id)}>Open timeline →</button></div>
   {picked===c.id&&<Detail key={x.revision} c={c} x={x} today={today} reload={()=>{say('Saved separate review for '+c.ref);refresh()}}/>}
  </div>)}
 </div>
}
