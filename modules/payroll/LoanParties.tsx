import React,{useState} from 'react';
import {supabase} from '../../services/supabaseClient';
import {buttonClass,inputClass,primaryClass} from '../operations/ui';
import {agencyName,entities,loanUnitName,suggestedEmployer,type LoanIdentity,type PartyFields} from './loanIdentity';
import type {PayrollDebt} from './debts';

export function PartyInputs({unit,source,values,onChange}:{unit:string;source:string;values:PartyFields;onChange:(fields:PartyFields)=>void}){
  const agency=agencyName(source);
  const options=entities.map(entity=><option key={entity.registration} value={entity.name}>{entity.name}</option>);
  const employer=values.employer??suggestedEmployer(unit);
  return <fieldset className="col-span-full space-y-2 rounded-xl border p-3 dark:border-slate-600">
    <legend className="px-1 font-semibold">Loan parties</legend>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Payroll employer<select className={inputClass} value={employer} onChange={e=>onChange({employer:e.target.value})}>
        <option value="">Confirm employer</option>{options}</select></label>
      {agency?<div>Creditor<p className="font-semibold">{agency}</p></div>:
        <label>Creditor<select className={inputClass} value={values.creditor||''} onChange={e=>onChange({creditor:e.target.value})}>
          <option value="">Confirm lender from evidence</option>{options}</select></label>}
    </div>
    <p className="text-sm text-slate-600 dark:text-slate-300">{loanUnitName(unit)} · Check the employer against the employment record and the lender against proof of release. Leave unconfirmed parties for review.</p>
  </fieldset>;
}

export function PartySummary({info,original=false}:{info?:LoanIdentity;original?:boolean}){
  if(!info)return null;
  const separate=original&&!info.signedWithParties;
  return <section aria-label="Loan parties" className="space-y-2 rounded-xl border border-slate-200 p-4 text-sm dark:border-slate-600">
    <p className="font-semibold">{separate?'Current HRIS details · outside the original acknowledgment':info.signedWithParties?'Loan parties recorded at signing':'Loan parties'}</p>
    <dl className="grid gap-3 sm:grid-cols-2">
      {(['employer','creditor'] as const).map(k=><div key={k}>
        <dt className="text-slate-600 dark:text-slate-300">{k==='employer'?'Payroll employer':'Creditor'}</dt>
        <dd className="break-words font-semibold">{info[k]?.name||'Awaiting confirmation'}</dd>
        {info[k]?.registration&&<dd>SEC No. {info[k]?.registration}</dd>}
        {k==='employer'&&info.tradeName&&<dd>Trade name · {info.tradeName}</dd>}
      </div>)}
    </dl>
    {!info.verified&&<p className="text-amber-800 dark:text-amber-200">Pending verification. A unit assignment alone does not establish who funded the loan.</p>}
  </section>;
}

export function PartyReview({loan,onSaved}:{loan:PayrollDebt;onSaved:()=>void}){
  const info=loan.identity;
  const [values,set]=useState<Record<string,string>>({
    employer:info?.employer?.name||suggestedEmployer(loan.businessUnit),creditor:info?.creditor?.name||'',
  });
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  if(!['previous_debt','existing_loan'].includes(loan.debt_kind))return null;
  if(!info)return <p role="alert">Loan identity review is unavailable. Refresh before submitting a company loan.</p>;
  async function save(verify:boolean){
    if(!info||busy)return;
    setBusy(true);setError('');
    try{
      const {error}=await supabase.rpc('review_loan_parties',{p_id:loan.id,p_revision:info.revision,p_fields:values,p_verify:verify});
      if(error)throw error;
      onSaved();
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <div className="my-4 space-y-3">
    <PartySummary info={info}/>
    {info.company&&info.blocked&&['Draft','Returned for correction','Pending HR approval','Pending Finance approval','Pending Regine approval'].includes(loan.status)&&
      <div role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
        <strong>Payroll approval blocked</strong>
        <ul className="list-disc pl-5">{info.issues.length?info.issues.map(issue=><li key={issue}>{issue}</li>):<li>Awaiting the employee’s signature on the verified record.</li>}</ul>
      </div>}
    {info.canEdit&&<details className="rounded-xl border p-3 dark:border-slate-600">
      <summary className="cursor-pointer font-semibold">Review employer, creditor and evidence</summary>
      <div className="mt-3 space-y-3">
        <PartyInputs unit={loan.businessUnit} source={loan.debt_source} values={values} onChange={v=>set(prev=>({...prev,...v}))}/>
        {info.company&&<>
          <p className="text-sm">Use the release voucher, paid payroll registers and written agreement. Enter the documented figures for comparison. This review cannot change a balance or schedule.</p>
          <div className="grid gap-3 sm:grid-cols-2">{[
            ['released','Original release date','date'],['credited','Payments credited at opening','text'],
            ['first','First authorized payday','date'],['cutoffs','Agreed remaining paydays','text'],
            ['releaseRef','Release voucher or receipt','text'],['ledgerRef','Reconciled payment ledger','text'],
            ['authorityRef','Signed deduction authority reference','text'],
          ].map(([key,label,type])=><label key={key} className="text-sm">{label}<input className={inputClass} type={type}
            maxLength={180} value={values[key]||''} onChange={e=>set({...values,[key]:e.target.value})}/></label>)}</div>
        </>}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={values.confirm==='yes'}
          onChange={e=>set({...values,confirm:e.target.checked?'yes':''})}/>I checked the parties and the supporting records against the original documents.</label>
        {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
        <div className="flex flex-wrap gap-3"><button type="button" className={buttonClass} disabled={busy} onClick={()=>void save(false)}>Save for review</button>
          <button type="button" className={primaryClass} disabled={busy||values.confirm!=='yes'} onClick={()=>void save(true)}>Verify records</button></div>
      </div>
    </details>}
  </div>;
}
