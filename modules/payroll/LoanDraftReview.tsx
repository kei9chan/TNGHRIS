import React,{useState} from 'react';
import {manilaDate} from '../inventory/model';
import {buttonClass,inputClass} from '../operations/ui';
import {agencyName,entities} from './loanIdentity';
import {LoanFormLink} from './LoanFormLink';
import type {Acknowledgment} from './LoanAcknowledgments';
import {peso,type PayrollDebt} from './debts';

export type ReviewForm = Pick<Acknowledgment,'id'|'state'|'version'|'responded_at'|'note'|'signature'|'signer_name'> & {
  consent_text:string|null;
  snapshot?:Acknowledgment['snapshot'] & {issued?:string};
};
type RecordForReview = PayrollDebt & {acknowledgment:ReviewForm|null};

const money=(amount?:number|string|null)=>amount==null||amount===''?'Unrecorded':peso(amount);
const terms=[
  ['issued','Release date','date'],['original','Principal','money'],['paid','Payments credited','money'],
  ['balance_as_of','Balance date','date'],['opening','Balance on that date','money'],
  ['first_date','First deduction','date'],['installment','Amount per payday','money'],
] as const;
const amountInCents=(s:string)=>/^\d{1,12}(?:\.\d{1,2})?$/.test(s)?Math.round(Number(s)*100):null;

export function draftChecks(d:Record<string,string>){
  const messages:string[]=[];
  const [principal,paid,opening,installment]=['original','paid','opening','installment'].map(k=>amountInCents(d[k]));
  if([principal,paid,opening,installment].some(n=>n===null))messages.push('Enter peso amounts with up to two decimal places.');
  if(principal!==null&&paid!==null&&opening!==null&&(principal<=0||principal-paid!==opening))
    messages.push('Reconcile principal less payments with the proposed balance.');
  if(opening!==null&&installment!==null&&(installment>opening||installment<=0))messages.push('Check the proposed payment against the balance.');
  if(!d.issued||!d.balance_as_of||!d.first_date||d.issued>manilaDate()||d.issued>d.balance_as_of||d.first_date<d.balance_as_of)
    messages.push('Review the release date, balance date and first payment. Account for any earlier deductions.');
  if(!/^[1-9]\d{0,3}$/.test(d.cutoffs||''))messages.push('Check the number of remaining paydays against the agreement.');
  else if(opening!==null&&installment!==null&&Math.abs(installment*Number(d.cutoffs)-opening)>Number(d.cutoffs))
    messages.push('Reconcile the payment amount and number of paydays with the balance, including final rounding.');
  if(!d.creditor||!d.evidence?.trim()||!d.reason?.trim())messages.push('Identify the lender, cite the evidence and explain each correction.');
  return messages;
}

// A review aid only. Local fields are discarded on close. Nothing writes back to an acknowledgment or payroll.
export function LoanDraftReview({loan}:{loan:RecordForReview}){
  const [open,setOpen]=useState(false);
  const a=loan.acknowledgment,info=loan.identity;
  if(!info?.canEdit||!a?.snapshot||!a.version)return null;
  const agency=agencyName(loan.debt_source);
  const supplement=info.company&&a.state==='Acknowledged'&&!info.signedWithParties;
  if(!supplement&&(!agency||a.state!=='Pending'))return null;
  return <details className="rounded-xl border border-violet-200 p-4 text-sm dark:border-violet-800 print:hidden" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">{supplement?'Prepare a correction supplement':'Preview agency acknowledgment'}</summary>
    {open&&<div className="mt-3 space-y-3">
      <p className="rounded-lg bg-amber-50 p-3 font-semibold text-amber-950">Internal draft · {manilaDate()} Manila time. Closing clears these notes. Nothing is saved, sent or applied to payroll.</p>
      <p>{loan.employeeName} · {loan.record_number} · Form v{a.version}
        {a.responded_at&&' · Recorded '+new Date(a.responded_at).toLocaleDateString('en-PH',{timeZone:'Asia/Manila'})}</p>
      <LoanFormLink row={a}/>
      <p>Payroll employer · {info.employer?.name||'Confirm employer'} {info.employer?.registration&&' · SEC '+info.employer.registration}
        {info.tradeName&&' · Trade name '+info.tradeName}{!info.verified&&' · Pending verification'}</p>
      {supplement?<Correction loan={loan} snapshot={a.snapshot}/>:<>
        <p className="font-semibold">Creditor · {agency}</p>
        <p>{a.snapshot.source} · Authority reference on file · {a.snapshot.authority||'Unrecorded'}</p>
        <p>I have reviewed the recorded balance of {money(a.snapshot.opening)} as of {a.snapshot.balance_as_of||'the date to confirm'} for this {a.snapshot.source} with {agency}. The recorded amount per payday is {money(a.snapshot.installment)}, starting {a.snapshot.first_date||'on a date to confirm'}.</p>
        <p>Check the {agency.startsWith('Social')?'SSS':'Pag-IBIG'} loan statement and any payments already remitted. Keep the existing remittance deadlines. Record any discrepancy before requesting a signature.</p>
      </>}
      <p className="border-t pt-2">Payroll deduction authority is reviewed separately. This draft grants no authority to deduct wages.</p>
    </div>}
  </details>;
}

function Correction({loan,snapshot}:{loan:RecordForReview;snapshot:NonNullable<ReviewForm['snapshot']>}){
  const initial=()=>Object.fromEntries(terms.map(([k])=>[k,String(snapshot[k]??'')])) as Record<string,string>;
  const [d,set]=useState(initial);
  const change=(k:string,value:string)=>set(current=>({...current,[k]:value}));
  const checks=draftChecks(d);
  const input=(k:string,label:string,type:string)=><input aria-label={label} className={inputClass} autoComplete="off"
      type={type==='money'?'number':type} min={type==='money'?0:type==='number'?1:undefined} step={type==='money'?'0.01':undefined}
      value={d[k]||''} onChange={e=>change(k,e.target.value)}/>;
  return <div className="space-y-3">
    <p>The original form remains on file. A dated supplement would require a fresh employee signature. HRIS will never copy the previous signature into this draft.</p>
    <label className="block">Proposed lender from proof of release
      <select className={inputClass} value={d.creditor||''} onChange={e=>change('creditor',e.target.value)}>
        <option value="">Confirm lender</option>{entities.map(e=><option key={e.registration} value={e.name}>{e.name} · SEC {e.registration}</option>)}
      </select>
    </label>
    <p>Original reason · {snapshot.reason||snapshot.source}. The current HRIS schedule lists {loan.cutoff_count} paydays.</p>
    <div className="grid grid-cols-2 items-center gap-3">
      <strong>Original form</strong><strong>Proposed terms</strong>
      {terms.map(([k,label,type])=><React.Fragment key={k}>
        <span>{label}<br/><b>{type==='money'?money(snapshot[k]):snapshot[k]||'Unrecorded'}</b></span>
        {input(k,'Proposed '+label.toLowerCase(),type)}
      </React.Fragment>)}
      <span>Agreed remaining paydays</span>{input('cutoffs','Proposed remaining paydays','number')}
    </div>
    <label className="block">Release and ledger references{input('evidence','Release and ledger references','text')}</label>
    <label className="block">Reason for the correction<textarea aria-label="Reason for the correction" className={inputClass} value={d.reason||''} onChange={e=>change('reason',e.target.value)}/></label>
    {!!checks.length&&<ul className="list-disc pl-5" role="status">{checks.map(x=><li key={x}>{x}</li>)}</ul>}
    {checks.length===0&&<p className="break-words rounded-lg bg-slate-100 p-3 dark:bg-slate-800">Draft for review · I refer to the original acknowledgment for {loan.record_number}. The proposed lender is {d.creditor}. I received {money(d.original)} on {d.issued}. After {money(d.paid)} in payments, the proposed balance on {d.balance_as_of} is {money(d.opening)}. The proposed schedule begins {d.first_date} with {d.cutoffs} paydays at {money(d.installment)} per payday, subject to reconciliation of the final installment. Reason for correction · {d.reason}. Supporting references · {d.evidence}.</p>}
    <p>Confirm the signed repayment terms and final installment separately with the employee before any issue.</p>
    <button type="button" className={buttonClass} onClick={()=>set(initial())}>Clear proposed changes</button>
  </div>;
}
