import React,{useState,useEffect} from 'react'
import { Link } from 'react-router-dom'
import {laneName,Case,Data,Entry,Show,age,api,days,fmt,identity,requestStatus,isOpen,stages,urgency} from './model'
import {Badge,Mark} from './visual'
import {authorizedFile} from './Actions'
import ServiceReceiptForm from '../../../modules/nte/ServiceReceiptForm'

export function Status({row:c,data}:{row:Case;data:Data}){
 const [tone,label]=urgency(c,data.today,data.mode==='staff')
 return <span style={tone==='critical'?{}:{color:'var(--'+tone+')'}} className={'nw-tag '+tone}>{label}</span>
}
const eventNames:Record<string,string>={request:'Update requested',read:'Follow-up read',opened:'Notification read',ack:'Acknowledged',assign:'Assignment changed',response:'Response',answered:'Management notified',block:'Blocker reported',resolve:'Blocker resolved',missed:'Missed commitment',automatic:'Automatic reminder',escalation:'Escalated',summary:'Summary delivered',instructions:'Instructions',private:'Management only',assistance:'Help assigned to HR Head',unassigned:'Sent for assignment',evidence_received:'Evidence received',evidence_reviewed:'Evidence reviewed',evidence_closed:'Evidence closed'}
const milestoneEvent:Record<string,string[]>={
 'NTE created':['NTE created'],'Submitted for approval':['PendingApproval'],Approved:['Approved','NTE approval · Approved'],
 'NTE sent':['Issued'],'NTE served':['Receipt documented','HR marked NTE served','Signed in person on HR device','Employee confirmed receipt'],
 'Employee acknowledgment':['Employee confirmed receipt','Signed in person on HR device'],'Employee reply received':['Employee explanation submitted'],
 'Evidence requested':['Evidence requested'],'Evidence completed':['evidence_reviewed','evidence_closed'],
 'Investigation completed':['Investigation completed'],'Ready for decision':['For Notice of Decision Drafting'],
 'Decision prepared':['Notice of Decision: save'],'Submitted for decision approval':['Notice of Decision: submit'],
 'Decision approved':['Notice of Decision: approve'],'Decision sent':['Notice of Decision: issue'],'Case closed':['Closed','Rejected']
}
type Props={key?:React.Key;c:Case;data:Data;show:Show;refresh:()=>void;back:()=>void;choose:(id:string)=>void}
export function Timeline({c,data,show,refresh,back,choose}:Props){
 const manage=data.mode!=='staff',assigned=c.hr===data.who
 const [entries,setEntries]=useState<Entry[]>(),[error,setError]=useState(''),[service,record]=useState<'personal'|'other'>()
 const task=(action:string)=>show({action,items:[c]})
 useEffect(()=>{
   let active=true
   async function load(){
    try{
     if(assigned&&c.unanswered&&(c.seen||'')<(c.requested_update||'')){
      await api('read',identity(c)); if(active)refresh()
    }
     const log=await api<Entry[]>('history',{id:c.id})
     if(active)setEntries(log)
    }catch{if(active){setEntries(undefined);setError('Case history unavailable. Refresh to check your access.')}}
   }
   void load()
   return ()=>{active=false}
 },[c])
 const milestones:[string,string|undefined,string][]=[
  ['NTE created',c.created,''],['Submitted for approval',c.submitted,'approval'],['Approved',c.approved,''],
  ['NTE sent',c.sent,''],['NTE served',c.served,'service'],['Employee acknowledgment',c.acknowledged,''],
  ['Employee reply received',c.reply,'explanation'],['Evidence requested',c.requested,''],['Evidence completed',c.evidence_done,'evidence'],
  ['Investigation completed',c.investigated,''],['Ready for decision',c.ready,''],['Decision prepared',c.prepared,'decision'],
  ['Submitted for decision approval',c.reviewed,''],['Decision approved',c.decision_approved,'review'],['Decision sent',c.decision_sent,''],
  ['Decision served',c.delivered,'delivery'],['Case closed',c.closed,'implementation']]
 const durations:[string,string|undefined,string|undefined][]=[
  ['Creation to approval',c.created,c.approved],['Approval to issuance',c.approved,c.sent],['Time to serve',c.sent,c.served],['Service to reply',c.served,c.reply],
  ['Evidence collection',c.requested,c.evidence_done],['Awaiting decision',c.ready,c.decision_sent],['Decision approval',c.reviewed,c.decision_approved],
  ['Time to deliver decision',c.decision_sent,c.delivered],['Total duration',c.created,c.closed],['With current owner',c.responsible_since,c.closed],
  ['Since last follow-up',c.last_request,c.closed],['Blocked',c.blocked_at,c.resolved&&c.blocked_at&&c.resolved>=c.blocked_at?c.resolved:undefined]]
 const recent=entries?.filter(e=>e.kind==='request').at(-1)
 const note=(k:string)=>c.blocker?.[k]||c.update_body?.[k]
 function fact(label:string,value?:React.ReactNode){return <div className="nw-row" key={label}><span className="nw-dim">{label}</span><b>{value||'—'}</b></div>}
 async function ack(){
  try{await api('ack',identity(c));refresh()}catch{setError('The action changed. Refresh and try again.')}
 }
 const labels=c.limited?milestones.filter(([l])=>l==='NTE sent'||l==='NTE served'):milestones
 const dated=labels.filter(([,date])=>date).sort((a,b)=>Date.parse(a[1]!)-Date.parse(b[1]!))
 const pending=labels.filter(([,t,k])=>!t&&k===c.stage)
 const other=labels.filter(([,t,k])=>!t&&k!==c.stage)
 return <div className="nw-stack">
  <div className="nw-row"><button className="nw-link" onClick={back}>← Follow-up list</button>
    <select className="nw-select" aria-label="Choose case" value={c.id} onChange={e=>choose(e.target.value)}>
     {data.cases.map(row=><option key={row.id} value={row.id}>{row.ref} · {row.unit}</option>)}</select>
  </div>
  <div className="nw-cards">
   <div className="nw-card"><Badge kind={c.stage}/><div><strong>{days(c.days)}</strong><small>{stages[c.stage]}</small></div></div>
   <div className="nw-card"><div>{c.stage==='service'?'Proof of service':'Assigned HR'}<strong style={{fontSize:19}}>{c.stage==='service'?c.method||'Pending':c.owner||'Unassigned'}</strong></div></div>
   <div className="nw-card"><div><strong>{days(age(c.sent,isOpen(c)?data.today:c.closed))}</strong><small>Since NTE sent</small></div></div>
  </div>
  {error&&<p role="alert">{error}</p>}
  <div className="nw-cols">
   <div className="nw-box">
    <div className="nw-row"><h4>Case history</h4><Status row={c} data={data}/></div>
    <p>{c.ref} · {c.employee||'Name unavailable'}<small>{c.unit}{c.limited?' · Service only':''}</small></p>
    <ol className="nw-timeline">{[...dated,...pending].map(([label,t,k],i)=>{
     const person=entries?.find(e=>t&&Date.parse(e.stamp)===Date.parse(t)&&e.name&&
       milestoneEvent[label]?.includes(e.kind==='Status changed'?e.body?.current||'':e.kind))?.name
     const elapsed=i&&t?age(dated[i-1]?.[1],t):null
     return <li key={label} className={t?'done':'current'}><div className="nw-row"><b>{label}</b><span>{t?fmt(t):'Pending'}</span></div>
      <small>{t?[fmt(t,true),person,elapsed!=null?'+'+days(elapsed):''].filter(Boolean).join(' · '):c.responsible||c.party}</small></li>
    })}</ol>
    <details><summary>Remaining or undated milestones</summary>{other.map(([l])=>fact(l,'Date unavailable'))}</details>
    {!c.limited&&<details><summary>Turnaround times</summary>{durations.map(([l,a,b])=>fact(l,days(age(a,b||(isOpen(c)&&a&&['Total duration','With current owner','Since last follow-up','Blocked','Awaiting decision','Time to serve','Time to deliver decision','Evidence collection'].includes(l)?data.today:undefined)))))}</details>}
   </div>
   <div className="nw-box">
    <h4>{laneName(c)}</h4><small>Current action · {stages[c.stage]}</small><p className="nw-note">{c.next_action}</p>
    {fact('Current owner',c.responsible||c.party)}{fact('Assigned HR',c.owner||'Unassigned')}
    {fact('Assigned since',fmt(c.assigned_at))}{fact('Time with current owner',days(age(c.responsible_since,isOpen(c)?data.today:c.closed)))}{fact('Pending since',fmt(c.started))}
    {c.personal&&fact('Awaiting in-person service',days(age(c.personal_day,data.today)))}{fact('Original due date',fmt(c.original_due,true))}{fact('Last activity',fmt(c.last_activity,true))}
    {fact('Last management follow-up',c.last_request?fmt(c.last_request,true):'None yet')}
    {fact('Update status',requestStatus(c))}{c.unanswered&&fact('Respond by',fmt(c.response_due,true))}
    {c.promised&&fact('Expected completion',fmt(c.promised))}{fact('Next check-in',fmt(c.blocker?.review||c.promised||c.deadline))}
    {c.escalated_at&&fact('Escalated',fmt(c.escalated_at,true))}
    {c.unanswered&&recent&&<div className="nw-note"><b>{recent.name||'Management'} requested an update</b><p>{recent.body?.note||'Report progress and your next action.'}</p></div>}
    {c.blocker&&<div className="nw-note"><b>{c.blocker.category}</b><p>{c.blocker.needed}</p><small>Blocked since {fmt(c.blocker.identified)} · {days(age(c.blocker.identified,data.today))}</small></div>}
    {note('note')&&<p>{note('note')}<small>{[note('reason'),note('next')].filter(Boolean).join(' · ')}</small></p>}
    {isOpen(c)&&<div className="nw-links nw-line">
     {manage&&<>
      <button className="nw-btn primary" onClick={()=>task(c.hr?'bump':'assign')}><Mark kind="bell"/>{c.hr?'Bump assigned HR':'Assign HR'}</button>
      {c.hr&&<><button className="nw-btn" onClick={()=>task('bump')}>Request update</button><button className="nw-btn" onClick={()=>task('assign')}>Reassign case</button><button className="nw-btn" onClick={()=>task('instructions')}>Give instructions</button></>}
      <button className="nw-btn" onClick={()=>task('escalate')}>Preview escalation</button>
      {c.blocker&&<><button className="nw-btn" onClick={()=>task('assistance')}>Assign assistance</button><button className="nw-btn" onClick={()=>task('resolve')}>Resolve blocker</button></>}
      <button className="nw-link" onClick={()=>task('private')}>Management-only note</button>
     </>}
     {assigned&&<>
      <button className="nw-btn primary" onClick={()=>task('response')}>Update status</button>
      {c.unanswered&&(c.acknowledged_update||'')<(c.requested_update||'')&&<button className="nw-btn" onClick={ack}>Acknowledge only</button>}
      <button className="nw-btn" onClick={()=>task('block')}>Report blocker</button><button className="nw-btn" onClick={()=>task('assist')}>Ask HR Head for help</button>
     </>}
     {c.can_record&&<><button className="nw-btn" onClick={()=>record('personal')}>Record service</button><button className="nw-btn" onClick={()=>record('other')}>Record external reply</button></>}
    </div>}
    {!c.limited&&<Link className="nw-link" to={'/feedback/nte/'+c.id+(c.stage==='service'?'#nte-receipt':'')}>Open authorized NTE and evidence →</Link>}
    {service&&c.can_record&&<ServiceReceiptForm nteId={c.id} method={service} onCancel={()=>record(undefined)} onRecorded={()=>{record(undefined);refresh()}}/>}
   </div>
  </div>
  <details open={!!c.unanswered||!!c.blocker} className="nw-box"><summary>Follow-ups and activity · {entries?.length??'…'}</summary>
   {entries?.slice().reverse().map((e,i)=><div key={i} className="nw-line">
    <div className="nw-row"><b>{eventNames[e.kind]||e.kind}</b><small>{fmt(e.stamp,true)}</small></div>
    <p>{e.name||'HRIS'}{e.target?' → '+e.target:''}{e.due?' · Due '+fmt(e.due):''}</p>
    {e.body&&<small>{Object.entries(e.body).filter(([k,v])=>v&&!['file','question'].includes(k)).map(([k,v])=>k+' · '+v).join(' / ')}</small>}
    {e.body?.file&&<button className="nw-link" onClick={()=>authorizedFile(e.body!.file).catch(e=>setError(e.message))}>Download supporting document</button>}
   </div>)}
  </details>
 </div>
}
