import React,{useEffect,useState} from 'react';
import {Link,useNavigate} from 'react-router-dom';
import {useAuth} from '../../hooks/useAuth';
import {PAYROLL_ACCESS_CHANGED} from './access';
import {Role} from '../../types';
import {listApprovals,type ApprovalSummary} from './approvals';
import {grossContext,type GrossScope} from './grossPay';
import {usePayrollField} from './usePayrollSelection';
import {formatCutoff} from './payrollCycle';

type Cutoff = {scope:string;name:string;from:string;to:string;mode:string;canCalculate:boolean};
export function openHandoffs(scopes:GrossScope[],runs:ApprovalSummary[]){
  const result=new Map<string,Cutoff>();
  for(const s of scopes){
    if(!s.canPrepare||!s.canView)continue;
    for(const p of s.timePackages){
      if(runs.some(r=>r.scopeId===s.id&&r.kind==='regular'&&r.from===p.from&&r.to===p.to
        &&r.mode===s.mode&&r.current&&!r.returned))continue;
      result.set([s.id,p.from,p.to].join('/'),{scope:s.id,name:s.name,from:p.from,to:p.to,mode:s.mode,canCalculate:s.canCalculate});
    }
  }
  return [...result.values()].sort((a,b)=>b.to.localeCompare(a.to)||a.name.localeCompare(b.name));
}
export default function PayrollApprovalNotice({onQueue,boardLinks}:{key?:string;boardLinks?:Map<string,{name:string;to:string}>;onQueue?:(queue:{pending:ApprovalSummary[];handoffs:Cutoff[]}|null,signal:AbortSignal)=>void}={}){
  const {user}=useAuth(), navigate=useNavigate();
  const finance=user?.role===Role.FinanceStaff||!!user?.roles?.includes(Role.FinanceStaff);
  const [,setScope]=usePayrollField('scope'),[,setFrom]=usePayrollField('from'),[,setTo]=usePayrollField('to');
  const [pending,setPending]=useState<ApprovalSummary[]>([]),[handoffs,setHandoffs]=useState<Cutoff[]>([]);
  const [error,setError]=useState(false);
  useEffect(()=>{
    let seq=0, task=new AbortController();
    const refresh=async()=>{
      const request=++seq;
      task.abort();task=new AbortController();
      onQueue?.(null,task.signal);
      const [approvals,context]=await Promise.allSettled([listApprovals(),finance?grossContext():Promise.resolve(null)]);
      if(seq!==request)return;
      const runs=approvals.status==='fulfilled'?approvals.value:[];
      const pending=runs.filter(r=>r.canAct);
      const handoffs=context.status==='fulfilled'&&context.value?openHandoffs(context.value.scopes,runs):[];
      setPending(pending);setHandoffs(handoffs);
      if(approvals.status==='fulfilled')onQueue?.({pending,handoffs},task.signal);
      setError(finance&&(context.status==='rejected'||approvals.status==='rejected'));
    };
    setPending([]);setHandoffs([]);setError(false);void refresh();
    window.addEventListener('focus',refresh);
    window.addEventListener(PAYROLL_ACCESS_CHANGED,refresh);
    return()=>{++seq;task.abort();window.removeEventListener('focus',refresh);window.removeEventListener(PAYROLL_ACCESS_CHANGED,refresh);};
  },[user?.id,finance,onQueue]);
  if(!pending.length&&!handoffs.length&&!error)return null;
  return <section className="mb-4 space-y-3 rounded-xl border border-indigo-200 bg-white p-4 dark:bg-slate-900">
    <h2 className="text-lg font-semibold">Payroll awaiting your review</h2>
    {error&&<p role="alert">The payroll list may be incomplete. <Link to="/payroll/ready" className="underline">Open Ready for Payroll</Link></p>}
    {pending.map(run=><Link key={run.id} className="block rounded-lg bg-indigo-50 p-3 font-semibold text-indigo-900"
      to={boardLinks?.get(run.id)?.to||'/payroll/approvals?run='+run.id}>
      {boardLinks?.has(run.id) && <strong>{boardLinks.get(run.id)?.name} · v{run.version} · {run.mode==='shadow'?'TEST':'LIVE'} · </strong>}
      {run.stage} · {formatCutoff(run.from,run.to)} →</Link>)}
    {handoffs.map(row=><div key={row.scope+row.from} className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
      <div><strong>{row.name} · {formatCutoff(row.from,row.to)}</strong>
        <p className="text-sm">HR submitted attendance · {row.mode==='shadow'?'Test only · No payment':row.canCalculate?'Ready for Finance':'Processing off'}</p></div>
      <button type="button" className="rounded-lg bg-indigo-700 px-4 py-2 font-semibold text-white"
        onClick={()=>{setScope(row.scope);setFrom(row.from);setTo(row.to);navigate('/payroll/run?stage=calculate');}}>Review payroll</button>
    </div>)}
  </section>;
}
