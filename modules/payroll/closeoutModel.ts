import {PAYROLL_OVERVIEW_UNITS} from '../../constants';
import {cents} from './boardModel';
import {validCutoff} from './workspace';
import type {PaymentAttempt,PaymentWorkspace} from './payments';

export type Closeout=Pick<PaymentWorkspace,'batch'|'attempts'|'rows'|'totals'|'blockedReason'|'canRelease'|'canRecordOutcome'> & {
  id:string;scopeId:string;name:string;mode:string;unitMode:string;current:boolean;step:number;
  returned:boolean;version:number;from:string;to:string;payDate:string;loanPending:boolean;
  slips:{employeeId:string;visible:boolean;issuedAt:string}[];
  receipt:{paidOn:string;recordedAt:string;amount:string}|null;
};
export type Work={kind:'open'|'attempt'|'outcome'|'complete';employee?:string;attempt?:string};
export type Evidence={reference:string;date:string;amount:string;outcome:string;reason:string;request:string};
export const emptyEvidence=():Evidence=>({reference:'',date:'',amount:'',outcome:'',reason:'',request:crypto.randomUUID()});
const invalid=()=>{throw Error('The payment evidence and approved version do not match. Refresh or use Payments & Reports.');};
const amount=(v:unknown)=>{const n=cents(v);if(n<0)invalid();return n;};
const sum=(values:number[])=>values.reduce((n,v)=>{if(!Number.isSafeInteger(n+v))invalid();return n+v;},0);
const inactive=(t:PaymentAttempt)=>['failed','cancelled','returned'].includes(t.status);
const date=(s:string)=>validCutoff(s,s);
export const todayManila=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Manila'}).format(new Date());
export function summarize(w:Closeout,expected:string){
  if(!w || !expected || w.id!==expected || !w.scopeId || !PAYROLL_OVERVIEW_UNITS.includes(w.name) ||
    w.step!==6 || w.returned!==false || !Number.isInteger(w.version) || !['live','shadow'].includes(w.mode) ||
    !validCutoff(w.from,w.to) || !date(w.payDate) || !w.rows?.length ||
    !Array.isArray(w.slips) || !Array.isArray(w.attempts) || typeof w.loanPending!=='boolean' ||
    (w.batch!==null && (!w.batch?.id || typeof w.batch.closed!=='boolean')) ||
    (!w.batch && w.attempts.length) || (w.loanPending&&!w.receipt))invalid();
  const ids=new Set(w.rows.map(r=>r.employeeId));
  const slips=new Map(w.slips.map(s=>[s.employeeId,s]));
  const byId=new Map(w.attempts.map(t=>[t.id,t]));
  if(ids.size!==w.rows.length || slips.size!==w.slips.length || byId.size!==w.attempts.length ||
    w.slips.some(s=>!ids.has(s.employeeId)||typeof s.visible!=='boolean'||!Number.isFinite(Date.parse(s.issuedAt))))invalid();
  for(const t of w.attempts){
    if(!t.id || !ids.has(t.employee_id) || !amount(t.amount) || !date(t.scheduled_on) ||
      !['pending','confirmed','returned','failed','cancelled'].includes(t.status) ||
      !Number.isSafeInteger(t.lastEvent) || !Array.isArray(t.events) ||
      (t.events.at(-1)?.id??0)!==t.lastEvent || (t.events.at(-1)?.status??'pending')!==t.status)invalid();
    if(t.reissue_of){
      const original=byId.get(t.reissue_of);
      if(!original || original.id===t.id || original.employee_id!==t.employee_id || !inactive(original))invalid();
    }
  }
  const rows=w.rows.map(r=>{
    const due=amount(r.due),confirmed=amount(r.confirmed),pending=amount(r.pending),available=amount(r.available);
    const attempts=w.attempts.filter(a=>a.employee_id===r.employeeId);
    const evidence=(status:string)=>sum(attempts.filter(t=>t.status===status).map(t=>amount(t.amount)));
    if(!r.employeeId || confirmed!==evidence('confirmed') || pending!==evidence('pending') ||
      sum([confirmed,pending,available])!==due || amount(r.unpaid)!==pending+available ||
      r.complete!==(confirmed===due && pending===0))invalid();
    const slip=slips.get(r.employeeId);
    const links=attempts.filter(inactive).map(t=>{
      const used=sum(attempts.filter(x=>x.reissue_of===t.id && !inactive(x)).map(x=>amount(x.amount)));
      if(used>amount(t.amount))invalid();
      return {id:t.id,label:t.reference,status:t.status,limit:Math.min(available,amount(t.amount)-used)};
    });
    const status=pending?'Awaiting evidence':r.complete?'Matched':links.some(l=>l.limit>0)?'Reissue needed':
      confirmed?'Partially paid':'Unscheduled';
    return {r,due,confirmed,pending,available,attempts,links,status,slip,
      rank:pending?0:r.complete?3:links.length?1:2};
  }).sort((a,b)=>a.rank-b.rank);
  const net=sum(rows.map(p=>p.due)),confirmed=sum(rows.map(p=>p.confirmed)),pending=sum(rows.map(p=>p.pending));
  const available=sum(rows.map(p=>p.available));
  if(net!==amount(w.totals.net) || amount(w.totals.confirmed)!==confirmed || amount(w.totals.pending)!==pending ||
    amount(w.totals.unpaid)!==pending+available || (w.receipt!==null&&(!w.receipt || amount(w.receipt.amount)!==net ||
    !date(w.receipt.paidOn) || !Number.isFinite(Date.parse(w.receipt.recordedAt)))))invalid();
  const live=w.mode==='live' && w.unitMode==='live';
  const active=live && !w.batch?.closed;
  const release=active && w.canRelease===true && (w.current===true || !!w.receipt);
  const record=active && !!w.batch && w.canRecordOutcome===true;
  const matched=rows.filter(p=>p.r.complete).length,ready=matched===rows.length;
  const done=!!w.receipt && ready && !w.loanPending;
  const canComplete=release && !!w.batch && ready && !done;
  return {rows,net,confirmed,pending,available,matched,ready,done,canComplete,release,record,live,
    visible:w.slips.filter(s=>s.visible).length,issued:w.slips.length};
}
export type Summary=ReturnType<typeof summarize>;
export type Line=Summary['rows'][number];

export function permitted(w:Closeout,s:Summary,work:Work){
  switch(work.kind){
    case 'open':return s.release&&!w.batch&&!w.receipt;
    case 'complete':return s.canComplete;
    case 'outcome':return s.record && w.attempts.some(a=>a.id===work.attempt && a.employee_id===work.employee &&
      ['pending','confirmed'].includes(a.status));
    case 'attempt':{
      const line=s.rows.find(p=>p.r.employeeId===work.employee);
      return !!line && !!w.batch && s.release && line.available>0 &&
        (line.links.length ? line.links.some(l=>l.id===work.attempt&&l.limit>0) : !work.attempt);
    }
  }
}
export function issue(w:Closeout,s:Summary,work:Work,v:Evidence){
  if(!permitted(w,s,work))return 'This action is no longer available.';
  const ref=v.reference.trim();
  if(ref.length<3 || ref.length>(['open','attempt'].includes(work.kind)?300:1000))return 'Enter the reference for this action.';
  if(work.kind==='attempt'){
    const line=s.rows.find(p=>p.r.employeeId===work.employee)!;
    const max=line.links.find(l=>l.id===work.attempt)?.limit??line.available;
    if(!/^\d{1,15}(?:\.\d{1,2})?$/.test(v.amount))return 'Enter a valid peso amount.';
    try{if(cents(v.amount)<=0 || cents(v.amount)>max)return 'Use the available amount or less.';}
    catch{return 'Check the payment amount.';}
    if(!date(v.date))return 'Select the scheduled date.';
    if(w.attempts.some(a=>a.reference.trim()===ref))return 'Use a unique attempt reference.';
  }
  if(work.kind==='outcome'){
    const t=w.attempts.find(a=>a.id===work.attempt)!;
    if(!(t.status==='confirmed'?['returned']:['confirmed','failed','cancelled']).includes(v.outcome))return 'Select the actual outcome.';
    if(!date(v.date)||v.date>todayManila() || v.date<(t.events.at(-1)?.occurred_on||'') ||
      (['confirmed','returned'].includes(v.outcome)&&v.date<t.scheduled_on))return 'Check the actual bank outcome date.';
    if(v.reason.trim().length<3 || v.reason.length>1000 || !v.request)return 'Enter the evidence or reason.';
  }
  return '';
}
