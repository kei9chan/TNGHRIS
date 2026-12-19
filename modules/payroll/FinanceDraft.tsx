import React,{useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import type {NetRun} from './netPay';
import type {GrossRun} from './grossPay';
import type {Approval} from './approvals';
import type {Period} from './overviewModel';
import {formatCutoff,formatPayrollDate} from './payrollCycle';
import {modeLabel} from './workspace';
import {issueAction,type Issue} from './financePilot';

const primary='min-h-11 rounded-xl bg-violet-700 px-5 py-3 font-semibold text-white disabled:opacity-50';
const secondary='min-h-11 rounded-xl border border-current px-4 py-2 font-semibold disabled:opacity-50';
const peso=(s:string)=>new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(Number(s));
type Props={
  key?:string;
  unit:string; period:Period; mode:string; attendance:number; gross:GrossRun|null; net:NetRun|null;
  approval:Approval|null; issues:Issue[]; hold:string; wait:boolean; finance:boolean;
  refresh:()=>void; calculate:()=>Promise<void>; send:()=>Promise<void>;
};

export default function FinanceDraft({unit,period,mode,attendance,gross,net,approval,issues,hold,wait,finance,refresh,calculate,send}:Props){
  const [confirm,review]=useState('');
  const [sent,mark]=useState('');
  const lock=useRef(false);
  const current=net && gross && !approval && !issues.length && !hold && !wait;
  const recipient=finance?'HR validation':'Finance';
  const key=JSON.stringify([unit,period.from,period.to,period.releaseDate,mode,attendance,gross?.id,
    net?.id,net?.version,net?.sourceHash,net?.result.net,recipient]);
  const submitted=sent===key;
  const confirming=current && key===confirm && !submitted;
  const title=wait?'Checking the current draft…':approval?approval.stage:issues.length?
    (gross?'Net pay is on hold':'Resolve the input checks'):hold?'Review required':submitted?'Sent to Finance':
    current?'Review net pay v'+net.version:gross?'Review deductions and net pay':'Review inputs before calculation';

  async function once(action:()=>Promise<void>){
    if(lock.current || wait || hold || issues.length || approval)return;
    lock.current=true;
    try {await action();} finally {lock.current=false;}
  }
  return <section className="mb-5 space-y-4 rounded-2xl border border-violet-300 bg-white p-5 dark:bg-slate-900" aria-label="Finance draft">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider text-violet-700 dark:text-violet-300">Finance · {modeLabel(mode)}</p>
        <h2 className="mt-1 text-xl font-bold" aria-live="polite">{title}</h2>
      </div>
      <button type="button" className={secondary} disabled={wait} onClick={()=>{review('');refresh();}}>Recheck inputs</button>
    </div>
    <p>{unit} · {formatCutoff(period.from,period.to)} · Pay {formatPayrollDate(period.releaseDate)}</p>
    <p className="text-sm font-semibold">Attendance v{attendance} · {gross?'Gross v'+gross.version:'Gross not calculated'} · {net?'Net v'+net.version:'Net not calculated'}</p>
    {!wait && hold && <p role="status" className="rounded-xl bg-amber-100 p-3 text-amber-950">{hold}</p>}
    {!wait && issues.length>0 && <>
      {issues.map((item,k)=>{
        const action=issueAction(item);
        return <div key={k} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 p-4 text-amber-950">
          <div className="min-w-0 flex-1"><strong>{item.employeeName || 'Payroll check'}{item.date?' · '+item.date:''}</strong>
            <p>{item.message}</p><p className="mt-2 text-sm font-semibold">Owner · {action.owner}</p></div>
          {action.url?<Link className="font-semibold underline" to={action.url}>{action.label} →</Link>:
            <a className="font-semibold underline" href="#payroll-finance-review">Review inputs ↓</a>}
        </div>;
      })}
      <p>After approval, recheck the whole cutoff. Recalculate gross if the source changed, then review deductions and net pay. No calculation is running.</p>
    </>}
    {!wait && gross?.current && !net && !hold && !issues.some(i=>i.code==='pan_daily_rate') && <p>Saved gross pay · <strong>{peso(gross.result.gross)}</strong></p>}
    {!wait && net && gross?.current && net.current && <div className="rounded-xl bg-violet-50 p-4 dark:bg-violet-950">
      <div className="text-sm font-semibold">Net pay · {net.result.employees.length} employees</div>
      <strong className="block break-words text-3xl">{peso(net.result.net)}</strong>
      <p>{peso(net.result.gross)} gross − {peso(net.result.deductions)} deductions</p>
      <p>Employer contributions · {peso(net.result.employer)}{net.result.employerTotalCost!=null?' · Company cost '+peso(net.result.employerTotalCost):''}</p>
      <a href="#payroll-employee-details" className="mt-2 inline-block font-semibold underline">View employee details ↓</a>
    </div>}
    {!wait && approval && <Link className="inline-block font-semibold underline" to={'/payroll/approvals?run='+encodeURIComponent(approval.id)}>View approval progress →</Link>}
    {!wait && !net && !approval && !hold && !issues.length && <button type="button" className={primary}
      onClick={()=>void once(calculate)}>{gross?'Recalculate draft payroll':'Calculate Payroll'}</button>}
    {current && !submitted && <div className="space-y-3 border-t pt-4">
      <strong>Next recipient · {recipient}</strong>
      {confirming?<div className="space-y-3" role="group" aria-label="Confirm payroll version">
        <p>Send {unit} net v{net.version} for {formatCutoff(period.from,period.to)} to {recipient}?</p>
        <p>{finance?'This starts the six approval steps.':'Finance must review this version before sending it to HR.'} Payments and payslips stay on hold.</p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className={secondary} onClick={()=>review('')}>Cancel</button>
          <button type="button" className={primary} onClick={()=>void once(async()=>{
            review('');mark(key);await send();
          })}>Send v{net.version} to {recipient}</button>
        </div>
      </div>:<div><button type="button" className={primary} onClick={()=>review(key)}>Review submission</button></div>}
    </div>}
  </section>;
}
