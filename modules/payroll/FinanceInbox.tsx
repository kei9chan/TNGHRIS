import React from 'react';
import type {Period,Unit} from './overviewModel';
import type {HandoverRow} from './ReadyForPayroll';
import type {Readiness} from './workspace';
import {activeMode,financePath,handoffState,issueAction,type Snapshot} from './financePilot';

const peso=(s:string)=>new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(Number(s));
const sentAt=(s:string|null)=>s && Number.isFinite(Date.parse(s))
  ? ' · '+new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date(s))+' Manila' : '';

export default function FinanceInbox({unit,period,h,r,check,open}:{
  unit:Unit;period:Period;h:HandoverRow;r:Readiness;check?:{failed?:boolean;value?:Snapshot};open:(url:string)=>void;
}){
  const state=handoffState(unit,period,h,r);
  const received=state==='received', waiting=state==='waiting';
  const path=financePath(unit.id,period,h);
  const data=received?check?.value:undefined;
  const issues=data?.issues||[], a=data?.approval;
  const canCalculate=unit.finance?.canCalculate && activeMode(r.mode);
  const owner=issues.length ? [...new Set(issues.map(i=>issueAction(i).owner))].join(' / ') : 'Finance';
  const task=()=>{
    if(waiting)return ['HR','Waiting for HR','HR must send attendance for this cutoff before Finance can calculate pay.','View preparation','/payroll/run'];
    if(state==='unknown')return ['Check required','Handoff could not be verified','Refresh to check the business unit, cutoff and latest attendance version.'];
    if(!received)return ['HR','Attendance needs a recheck','Ask HR to review the current attendance and resend it if needed.','Review attendance','/payroll/attendance-readiness'];
    if(!r.payVisible)return ['Finance','Attendance received','Pay details are restricted. Ask the assigned Finance preparer to review this cutoff.'];
    if(check?.failed)return ['Finance','Draft checks unavailable','Refresh or recheck in Run Payroll. No amounts have been confirmed.','Open payroll',path];
    if(!data)return ['Finance','Checking saved versions…','Verifying the submitted attendance, pay packages and draft amounts.'];
    if(a)return [a.returned?'Finance':'Approval history',a.returned?'Returned to Finance':a.current?a.stage:'Submitted version needs a recheck',
      'Open the exact submitted version to review its history and next step.','View version','/payroll/approvals?run='+encodeURIComponent(a.id)];
    if(issues.length)return [owner,data.gross?'Net pay is on hold':'Resolve pay checks', 'Review the records below. Recheck approved corrections before recalculating.','Open payroll',path];
    if(data.stale)return ['Finance','Saved figures need a recheck','Inputs or dates have changed. Check the current version in Run Payroll.','Open payroll',path];
    if(data.net)return ['Finance','Review net pay v'+data.net.version,'Verify the breakdown and next recipient before sending this version.','Review draft',path];
    if(data.gross)return ['Finance','Gross saved · net pay not calculated','Review deductions, benefit classifications and any outstanding checks. No calculation is running.','Open payroll',path];
    return ['Finance','Attendance received','Review the approved inputs and any required receipts before calculating gross pay.','Review inputs',path];
  };
  const [responsible,title,detail,label,url]=task();
  const hold=!!issues.length || !!data?.stale || !!check?.failed || state==='unknown' || state==='recheck';
  const status=!received?(waiting?'Not started':'Unverified'):!r.payVisible?'Restricted':check?.failed?'Unavailable':!data?'Checking…':data.stale?'Recheck':issues.length?'On hold':'Not calculated';
  return <>
    <section className={'po-panel '+(hold?'warn':received&&data?'ok':'')} aria-label="Finance next step">
      <div className="po-row">
        <div className="po-copy" aria-live="polite">
          <div className="po-label">{unit.name} · {responsible}</div>
          <h2>{title}</h2><p>{detail}</p>
          {state!=='unknown' && h.packageId && <p>Attendance v{h.version}{sentAt(h.submittedAt)}</p>}
          {!canCalculate && <p>{r.mode==='off'?'Processing is off for this unit.':'Calculation is unavailable for your current access or processing mode.'}</p>}
        </div>
        {url && <button type="button" className="po-go" onClick={()=>open(url)}>{label} →</button>}
      </div>
      {!received && <div className="po-row po-item"><strong>{r.employees} employees</strong>
        <span>{r.publishedDays} of {r.totalDays} employee-days published</span>
        <span className={'po-badge '+(r.blockedDays?'warn':'')}>{r.blockedDays} employee-days blocked</span>
      </div>}
      {issues.length>0 && <div className="po-item">
        <h2>{issues.length} {issues.length===1?'issue':'issues'} to review</h2>
        {issues.map((i,k)=>{
          const action=issueAction(i);
          return <div key={k} className="po-row po-item">
            <div className="po-copy"><strong>{i.employeeName || 'Cutoff check'}{i.date?' · '+i.date:''}</strong>
              <p>{i.message}</p><span className="po-badge">{action.owner}</span>
            </div>
            <button type="button" onClick={()=>open(action.url||path)}>{action.label} →</button>
          </div>;
        })}
      </div>}
    </section>
    <dl aria-label="Payroll progress" style={{overflowWrap:'anywhere'}}>
      <div><dt>1 · Attendance</dt><dd>{received?'Received v'+h.version:waiting?'Awaiting HR':'Recheck'}</dd></div>
      <div><dt>2 · Gross pay{data?.gross?' v'+data.gross.version:''}</dt><dd>{data?.gross?peso(data.gross.total):status}</dd></div>
      <div><dt>3 · Net pay{data?.net?' v'+data.net.version:''}</dt><dd>{data?.net?peso(data.net.total):status}</dd></div>
    </dl>
  </>;
}
