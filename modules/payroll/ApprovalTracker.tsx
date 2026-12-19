import React,{useEffect,useState} from 'react';
import {useAuth} from '../../hooks/useAuth';
import {PAYROLL_OVERVIEW_UNITS} from '../../constants';
import {PAYROLL_ACCESS_CHANGED} from './access';
import {approvalStages} from './approvals';
import {modeLabel,type Selection} from './workspace';
import type {Ticket} from './overviewModel';
import {elapsed,readDue,readTracking,reminderKey,saveDue,waitingSince,warnings,type Tracking} from './approvalTracking';
import './approvalTracking.css';

const stamp=(date:string|number)=>new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',
  month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(date));
const currency=new Intl.NumberFormat('en-PH',{currency:'PHP',style:'currency'});
const money=(v:string)=>v!=null && String(v).trim() && Number.isFinite(Number(v)) ? currency.format(Number(v)) : 'Unavailable';

function Reminder({storageKey,now}:{storageKey:string;now:number}){
  const [due,setDue]=useState(()=>readDue(storageKey));
  const [failed,setFailed]=useState(false);
  function change(minutes:number){
    const time=minutes ? Date.now()+minutes*60000 : 0;
    const saved=saveDue(storageKey,time);
    if(saved)setDue(time);
    setFailed(!saved);
  }
  return <div className="pat-row pat-remind">
    {due ? <><span role="status">{due<=now?'Reminder due':'Reminder set'} · {stamp(due)} Manila</span>
      <button type="button" onClick={()=>change(0)}>Clear reminder</button></> :
      <><span>Remind me in Dashboard Action Items on this browser</span>
        <button type="button" onClick={()=>change(15)}>In 15 min</button>
        <button type="button" onClick={()=>change(60)}>In 1 hour</button></>}
    {failed && <span role="alert">This browser could not save the change.</span>}
  </div>;
}

export function TrackingCard({data,userId,now,open}:{data:Tracking;userId:string;now:number;open?:(path:string)=>void}){
  const {run:r,reviewers}=data;
  const missing=warnings(data);
  const warning=missing.length>0 && <div className="pat-warning" role="status">
    <strong>Check reviewer assignments</strong><p>Missing or unavailable · {missing.join(', ')}.</p>
    <p>Ask a payroll access manager to check the assignments and salary access for this unit.</p>
  </div>;
  if(!r)return <section className="pat" aria-label="Approval tracker">
    <div className="pat-row"><h2>Approval tracker</h2><span>Before submission · {modeLabel(data.mode)}</span></div>
    {warning}
    <details><summary>Reviewer assignments · {missing.length?'Check needed':'Configured'}</summary>
      <p>{data.coverage.map((n,i)=>['HR review','HR Manager','Finance','Board'][i]+' · '+n).join('   /   ')}</p>
      <p>Each version needs six decisions, including two different board members. Final eligibility depends on the saved payroll.</p>
    </details>
  </section>;
  const since=waitingSince(r);
  const sentBack=r.actions.find(a=>a.action==='return');
  const status=r.paid?'Payment recorded':r.returned?'Returned for revision':!r.current?'Inputs changed':
    r.step===6?'All six approvals recorded':r.active?approvalStages[r.step]:'Review on hold';
  const mine=r.active && r.canAct;
  return <section className="pat" aria-label="Approval tracker">
    <div className="pat-row">
      <div><span className="pat-tag">Approval tracker · v{r.version} · {modeLabel(r.mode)}</span>
        <h2>{r.active && 'Step '+(r.step+1)+' of 6 · '}{status}</h2>
        {r.active && <p>{mine && <strong className="pat-mine">Your decision · </strong>}
          {reviewers.count ? 'Assigned for this role · '+(reviewers.names.join(', ')||reviewers.count+' configured')+
            (reviewers.names.length && reviewers.names.length<reviewers.count?' and '+(reviewers.count-reviewers.names.length)+' more':'') : 'Check role coverage'}</p>}
        {since && <p>Waiting {elapsed(since,now)} · since {stamp(since)} Manila</p>}
        {!r.active && <p>{r.stage}{!r.current && !r.paid && !r.returned?' · A new version needs fresh approvals.':''}</p>}
      </div>
      {open && <button type="button" className="pat-go" onClick={()=>open('/payroll/approvals?run='+encodeURIComponent(r.id)+'&track=1')}>
        {mine?'Review':'View'} v{r.version} →</button>}
    </div>
    {sentBack && <div className="pat-warning"><strong>Returned by {sentBack.actor||'reviewer'} · {stamp(sentBack.at)} Manila</strong>
      <p>{sentBack.reason||'No reason recorded.'}</p><p>Correct the inputs and submit a new version for review.</p></div>}
    {warning}
    <div className="pat-amounts">{[['Employees',r.employees],['Gross',money(r.gross)],['Deductions',money(r.deductions)],['Net pay',money(r.net)]]
      .map(([label,value])=><div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <ol className="pat-stages" aria-label="Six approval steps">
      {approvalStages.map((title,i)=>{
        const a=r.actions[i],current=r.active && r.step===i;
        return <li key={title} aria-current={current?'step':undefined} className={a?.action==='approve'?'done':a?'back':current?'here':''}>
          <span aria-hidden="true">{a?.action==='approve'?'✓':a?'↩':i+1}</span>
          <div><strong>{title}</strong><small>{a?(a.action==='approve'?'Approved':'Returned')+' · '+(a.actor||'Reviewer'):current?'Waiting':r.active?'Upcoming':'No decision'}</small></div>
        </li>;
      })}
    </ol>
    {mine && <Reminder storageKey={reminderKey(userId,r)} now={now}/>}
    <details><summary>Decision history · Manila time</summary>
      <p>{stamp(r.submittedAt)} · Submitted by {r.submittedBy||'Finance'}</p>
      {r.actions.map(a=><p key={a.step}>{stamp(a.at)} · {approvalStages[a.step]} · {a.actor||'Reviewer'} · {a.action==='approve'?'Approved':'Returned'}{a.reason?' — '+a.reason:''}</p>)}
      <p>Assignments reflect configured roles. HRIS checks each person’s access again during review.</p>
    </details>
  </section>;
}

type Props={selection:Selection;ticket?:Ticket;open?:(path:string)=>void};
export default function ApprovalTracker(props:Props){
  const {user}=useAuth();
  if(!user || !PAYROLL_OVERVIEW_UNITS.length)return null;
  const key=JSON.stringify([user.id,user.role,user.roles,props.selection,props.ticket]);
  return <Request key={key} {...props} userId={user.id}/>;
}
function Request({selection,ticket,open,userId}:Props & {key?:string;userId:string}){
  const [result,setResult]=useState<Tracking|null>();
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    let controller:AbortController|undefined, timer:ReturnType<typeof setTimeout>;
    const load=()=>{
      controller?.abort();clearTimeout(timer);
      controller=new AbortController();
      const {signal}=controller;
      setResult(undefined);
      timer=setTimeout(()=>{controller?.abort();setResult(null);},20000);
      void readTracking(selection,ticket,signal).then(data=>{
        if(!signal.aborted){setNow(Date.now());setResult(data);}
      }).catch(()=>{if(!signal.aborted)setResult(null);}).finally(()=>{if(!signal.aborted)clearTimeout(timer);});
    };
    load();
    window.addEventListener('focus',load);
    window.addEventListener(PAYROLL_ACCESS_CHANGED,load);
    const clock=setInterval(()=>setNow(Date.now()),30000);
    return ()=>{controller?.abort();clearTimeout(timer);clearInterval(clock);
      window.removeEventListener('focus',load);window.removeEventListener(PAYROLL_ACCESS_CHANGED,load);};
    // Parent keys this instance to the exact account, scope, cutoff and run state.
  },[]);
  if(result===undefined)return <p role="status">Checking approval history…</p>;
  if(!result)return <p role="status">Approval tracking unavailable or version changed. Refresh payroll or open Payroll Approvals.</p>;
  return <TrackingCard data={result} userId={userId} now={now} open={open}/>;
}
