import React,{useState} from 'react';
import {manilaDate} from '../inventory/model';
import {buttonClass,inputClass} from '../operations/ui';
import {agencyName} from './loanIdentity';
import {CompanySupplement} from './CompanySupplement';
import {LoanFormLink} from './LoanFormLink';
import type {Acknowledgment} from './LoanAcknowledgments';
import {peso,type PayrollDebt} from './debts';

export type ReviewForm = Pick<Acknowledgment,'id'|'state'|'version'|'responded_at'|'note'|'signature'|'signer_name'> & {
  consent_text:string|null;
  snapshot?:Acknowledgment['snapshot'] & {issued?:string};
};
type RecordForReview = PayrollDebt & {acknowledgment:ReviewForm|null};

const money=(amount?:number|string|null)=>amount==null||amount===''?'Unrecorded':peso(amount);

export function hasSupplement(loan:RecordForReview){
  return loan.debt_source==='Company Loan'&&loan.acknowledgment?.state==='Acknowledged'&&
    !!loan.acknowledgment.signature&&!!loan.identity?.company&&!loan.identity.signedWithParties;
}

export function LoanDraftReview({loan}:{loan:RecordForReview}){
  const [open,setOpen]=useState(false);
  const a=loan.acknowledgment,info=loan.identity;
  if(!info||!a?.snapshot||!a.version)return null;
  if(hasSupplement(loan))return <CompanySupplement loan={loan} original={a} snapshot={a.snapshot}/>;
  const agency=agencyName(loan.debt_source);
  if(!info.canEdit||!agency||a.state!=='Pending')return null;
  return <details className="rounded-xl border border-violet-200 p-4 text-sm dark:border-violet-800 print:hidden" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Preview agency acknowledgment</summary>
    {open&&<div className="mt-3 space-y-3">
      <p className="rounded-lg bg-amber-50 p-3 font-semibold text-amber-950">Internal draft · {manilaDate()} Manila time. Closing clears these notes. Nothing is saved, sent or applied to payroll.</p>
      <p>{loan.employeeName} · {loan.record_number} · Form v{a.version}
        {a.responded_at&&' · Recorded '+new Date(a.responded_at).toLocaleDateString('en-PH',{timeZone:'Asia/Manila'})}</p>
      <LoanFormLink row={a}/>
      <p>Payroll employer · {info.employer?.name||'Confirm employer'} {info.employer?.registration&&' · SEC '+info.employer.registration}
        {info.tradeName&&' · Trade name '+info.tradeName}{!info.verified&&' · Pending verification'}</p>
      <p className="font-semibold">Creditor · {agency}</p>
      <p>{a.snapshot.source} · Authority reference on file · {a.snapshot.authority||'Unrecorded'}</p>
      <p>I have reviewed the recorded balance of {money(a.snapshot.opening)} as of {a.snapshot.balance_as_of||'the date to confirm'} for this {a.snapshot.source} with {agency}. The recorded amount per payday is {money(a.snapshot.installment)}, starting {a.snapshot.first_date||'on a date to confirm'}.</p>
      <p>Check the {agency.startsWith('Social')?'SSS':'Pag-IBIG'} loan statement and any payments already remitted. Keep the existing remittance deadlines. Record any discrepancy before requesting a signature.</p>
      <p className="border-t pt-2">Payroll deduction authority is reviewed separately. This draft grants no authority to deduct wages.</p>
    </div>}
  </details>;
}
