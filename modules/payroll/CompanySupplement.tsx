import {SupplementReview} from './SupplementReview';
import React,{useEffect,useRef,useState} from 'react';
import {supabase} from '../../services/supabaseClient';
import {manilaDate} from '../inventory/model';
import {buttonClass,inputClass,primaryClass} from '../operations/ui';
import {entities} from './loanIdentity';
import {reviewIssues,scheduleComparison,type DraftFields} from './loanSupplement';
import {LoanFormLink} from './LoanFormLink';
import type {ReviewForm} from './LoanDraftReview';
import {peso,type PayrollDebt} from './debts';

type Props={loan:PayrollDebt;original:ReviewForm;snapshot:NonNullable<ReviewForm['snapshot']>};
type Revision={basis:string;revision:number;at:string;author:string;fields:DraftFields};
type History={basis:string;editable:boolean;stale:boolean;versions:Revision[]};
const dateTime=(value:string)=>new Date(value).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'});
const money=(amount?:number|string|null)=>amount==null||amount===''||!Number.isFinite(Number(amount))?'Unconfirmed':peso(amount);
const terms=[
  ['issued','Release date','date'],['original','Principal','money'],['paid','Payments credited','money'],
  ['balance_as_of','Balance date','date'],['opening','Balance on that date','money'],
  ['first_date','Next unpaid date','date'],['installment','Amount per payday','money'],
] as const;
const refs=[
  ['method','Release method'],['release','Voucher or receipt reference'],['ledger','Dated ledger and credit references'],
  ['agreement','Repayment agreement and any change in terms'],['authority','Separate deduction authority reference, if any'],
] as const;
const notes=[['reason','Reason for the correction'],['evidence','Source documents and findings'],['pending','Open items for HR and Finance']] as const;
const party=(name:string)=>{
  const entity=entities.find(x=>x.name===name);
  return entity?entity.name+' · SEC '+entity.registration:'Unconfirmed';
};
const printReview=(source:HTMLElement|null)=>{
  if(!source)return;
  const tab=window.open('','_blank');
  if(!tab)return;
  tab.opener=null;
  const doc=tab.document;
  doc.title='Internal review only – unsigned loan supplement';
  const css=doc.createElement('style');
  css.textContent='@page{margin:18mm}body{font:11pt/1.4 system-ui;color:#18181b;overflow-wrap:anywhere}h3,h4,dt{font-weight:bold;break-after:avoid}dt{margin-top:6pt}dd{margin:0;white-space:pre-line}li,p,dd{break-inside:avoid}ol{columns:2}footer{position:fixed;bottom:-12mm;font-size:9pt}';
  doc.head.append(css);
  const copy=doc.importNode(source,true);
  copy.querySelectorAll('details').forEach(x=>x.open=true);
  const footer=doc.createElement('footer');
  footer.textContent='CONFIDENTIAL · UNSIGNED INTERNAL DRAFT · NO DEDUCTION AUTHORITY';
  doc.body.append(copy,footer);
  tab.focus();tab.print();
};

export function CompanySupplement(props:Props){
  const [open,setOpen]=useState(()=>typeof window!=='undefined'&&window.location.hash==='#supplement-'+props.original.id);
  useEffect(()=>{
    const reveal=()=>{if(window.location.hash==='#supplement-'+props.original.id)setOpen(true);};
    window.addEventListener('open-supplement-review',reveal);
    window.addEventListener('hashchange',reveal);
    return ()=>{window.removeEventListener('open-supplement-review',reveal);window.removeEventListener('hashchange',reveal);};
  },[props.original.id]);
  return <details open={open} className="rounded-xl border border-violet-200 p-4 text-sm dark:border-violet-800 print:hidden"
    onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open);}}>
    <summary className="cursor-pointer font-semibold">Prepare a correction supplement</summary>
    {open&&<Editor {...props}/>}
  </details>;
}

function Editor({loan,original,snapshot}:Props){
  const paper=useRef<HTMLElement>(null);
  const [history,setHistory]=useState<History>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,notify]=useState('');
  const [fields,setFields]=useState<DraftFields>({});
  const [locked,lock]=useState(false);
  const [past,showPast]=useState<Revision>();
  const args={p_debt:loan.id,p_original:original.id};
  const initial=()=>({employer:loan.identity?.employer?.name||'',original:String(snapshot.original)});
  useEffect(()=>{
    let active=true;
    const read=async()=>{
      try{
        const {data,error}=await supabase.rpc('get_company_supplement',args);
        if(error||!data)throw Error();
        if(active){setHistory(data);setFields(data.versions[0]?.fields??initial());}
      }catch{if(active)setError('Could not open this supplement. Check access and reopen the current signed record.');}
    };
    void read();
    return ()=>{active=false;};
  },[loan.id,original.id]);
  if(!history)return <p className="mt-3" role="status">{error||'Checking the signed original…'}</p>;
  const latest=history.versions[0];
  const version=past??latest;
  const d=past?.fields??fields;
  const readonly=locked||!history.editable||!!past;
  const changed=history.stale||!!version&&version.basis!==history.basis;
  const dirty=!past&&JSON.stringify(fields)!==JSON.stringify(latest?.fields??initial());
  const issues=reviewIssues(d,manilaDate());
  const dates=scheduleComparison(d);
  const count=Number(d.cutoffs);
  const gap=Math.round(Number(d.opening)*100)-Math.round(Number(d.installment)*100)*count;
  const missing=issues.filter(x=>!x.startsWith('Identify the payroll')&&!x.startsWith('Resolve the outstanding'));
  if(!d.creditor?.trim())missing.unshift('Select the lender shown on the release evidence.');
  if(!d.employer?.trim())missing.unshift('Select the payroll employer.');
  if(d.pending?.trim())missing.push('Resolve the items in “Open items for HR and Finance”. Record the findings under source documents before clearing resolved items.');
  if(Number.isInteger(count)&&count>0&&count<=360&&Number(d.opening)>0&&Number(d.installment)>0&&Math.abs(gap)>count)
    missing.push(count+' installments of '+peso(Number(d.installment))+' are '+peso(Math.abs(gap)/100)+(gap>0?' short of':' over')+' the balance. Check the actual payments and agreed schedule.');
  if((d.reason||'').trim().length<3)missing.push('Enter at least three characters for the correction reason to save.');
  const complete=!changed&&!issues.length&&!!dates.length;
  const change=(key:string,value:string)=>{
    setFields(f=>({...f,[key]:value}));notify('');setError('');
  };
  const save=async()=>{
    if(busy||readonly||!dirty)return;
    setBusy(true);setError('');notify('');
    try{
      const {data,error}=await supabase.rpc('save_company_supplement',{...args,p_revision:latest?.revision??0,
        p_basis:history.basis,p_fields:fields});
      if(error||!data?.versions?.length)throw Error(error?.message||'No saved revision returned.');
      setHistory(data);setFields(data.versions[0].fields);window.dispatchEvent(new Event('supplement-review-changed'));notify('Saved a new internal revision. No signature was requested.');
    }catch(e){setError('Could not save. '+(e as Error).message);}
    finally{setBusy(false);}
  };
  const select=(k:string,label:string)=><label>{label}
    <select aria-label={label} className={inputClass} value={d[k]||''} onChange={e=>change(k,e.target.value)}>
      <option value="">Confirm from evidence</option>{entities.map(e=><option key={e.registration} value={e.name}>{party(e.name)}</option>)}
    </select>
  </label>;
  const input=(k:string,label:string,type:string)=><input aria-label={label} className={inputClass+' min-w-0'} autoComplete="off"
    type={type==='money'?'number':type} min={type==='money'?0:type==='number'?1:undefined} step={type==='money'?'0.01':undefined}
    value={d[k]||''} onChange={e=>change(k,e.target.value)}/>;
  const title=version?'Revision '+version.revision+' · '+dateTime(version.at)+' Manila · '+version.author:'New draft';
  return <div className="mt-3 min-w-0 space-y-4 break-words">
    <div className="space-y-1 rounded-lg bg-amber-50 p-3 text-amber-950">
      <strong>{locked?'Internal source revision':'Internal draft only'} · {title}</strong>
      <p>Saving keeps the signed original and every earlier revision intact. It sends nothing and has no effect on payroll. Closing discards unsaved edits.</p>
      {changed&&<p role="alert">The original evidence or loan details changed since this revision. Reconcile them and document any differences in a new revision. Earlier revisions remain read only.</p>}
    </div>
    <p>{loan.employeeName} · {loan.record_number} · Original form v{original.version} · {original.responded_at&&dateTime(original.responded_at)} Manila · <LoanFormLink row={original}/></p>

    {history.versions.length>1&&<label className="block">Review history
      <select className={inputClass} value={version.revision} disabled={busy||dirty}
        onChange={e=>{showPast(history.versions.slice(1).find(v=>v.revision===Number(e.target.value)));notify('');}}>
        {history.versions.map((v,i)=><option key={v.revision} value={v.revision}>Revision {v.revision} · {dateTime(v.at)} · {v.author}{i?' · Read only':' · Latest'}</option>)}
      </select>
    </label>}
    <fieldset className="min-w-0 space-y-3" disabled={readonly||busy}>
      {notes.map(([k,label])=><label className="block font-semibold" key={k}>{label}
        <textarea aria-label={label} className={inputClass+' font-normal'} maxLength={2400} rows={Math.min(8,Math.max(2,Math.ceil((d[k]||'').length/72)+1))}
          value={d[k]||''} onChange={e=>change(k,e.target.value)}/>
      </label>)}
      <div className="grid gap-3 sm:grid-cols-2">
        {select('employer','Proposed payroll employer')}{select('creditor','Proposed lender from proof of release')}
      </div>
      <p>Signed reason · {snapshot.reason||snapshot.source}. The current HRIS schedule lists {loan.cutoff_count} paydays, ending {loan.expected_final_date||'on an unconfirmed date'}. Confirm the next unpaid date separately.</p>
      <div className="grid grid-cols-2 items-center gap-3">
        <strong>Original form</strong><strong>Proposed terms</strong>
        {terms.map(([k,label,type])=><React.Fragment key={k}>
          <span>{k==='first_date'?'First deduction':label}<br/><b>{type==='money'?money(snapshot[k]):snapshot[k]||'Unrecorded'}</b></span>
          <label className="min-w-0">{k==='first_date'?'Next unpaid date':''}{input(k,'Proposed '+label.toLowerCase(),type)}</label>
        </React.Fragment>)}
        <span>Remaining paydays · 5th and 20th</span>{input('cutoffs','Proposed remaining paydays','number')}
      </div>
      {refs.map(([k,label])=><label className="block" key={k}>{label}
        <textarea aria-label={label} className={inputClass} rows={2} maxLength={k==='ledger'||k==='agreement'?2400:400}
          value={d[k]||''} onChange={e=>change(k,e.target.value)}/></label>)}
    </fieldset>
    {error&&<p role="alert" className="font-semibold">{error}</p>}
    {!past&&!locked&&<section aria-live="polite" className="space-y-2 rounded-xl border p-3">
      <h4 className="font-semibold">{missing.length?'Missing requirements ('+missing.length+')':'Draft checks complete'}</h4>
      {missing.length>0&&<ul className="list-disc space-y-1 pl-5">{missing.map(x=><li key={x}>{x}</li>)}</ul>}
      <p>{dirty||!latest?'Save the draft before Finance reviews it.':'Saving a draft does not verify it. See the review status below.'}</p>
    </section>}
    <div className="flex flex-wrap items-center gap-2">
      {!readonly&&<>
        <button type="button" className={primaryClass} disabled={!dirty||busy||(fields.reason||'').trim().length<3}
          onClick={()=>void save()}>{busy?'Saving…':'Save Draft Revision'}</button>
        <button type="button" className={buttonClass} disabled={busy||!dirty} onClick={()=>{
          setFields(latest?.fields??initial());setError('');notify('');
        }}>Discard unsaved edits</button>
      </>}
      <button type="button" className={buttonClass} disabled={!version||dirty||busy||(locked&&!past)}
        onClick={()=>printReview(paper.current)}>Print saved review</button>
      <p role="status">{dirty?'Unsaved changes':message}</p>
    </div>
    {!past&&(latest?<SupplementReview original={original.id} revision={latest.revision} dirty={dirty} onLock={lock}/>:
      <p>Draft · Save the first revision for routing. <button type="button" className={buttonClass} disabled>Verify &amp; Submit to HR</button></p>)}
    {(!locked||!!past)&&<article ref={paper} className="space-y-3 rounded-xl border p-4 dark:border-slate-700">
      <h3 className="font-bold">Correction supplement · Unsigned internal draft</h3>
      <p>{dirty?'Unsaved comparison · '+manilaDate()+' Manila':title} · {loan.employeeName} · {loan.record_number}</p>
      <p>Original acknowledgment v{original.version} · {original.responded_at&&dateTime(original.responded_at)} Manila · <LoanFormLink row={original}/></p>
      {version&&<p className="break-all text-xs">Source record SHA-256 · {version.basis}</p>}
      <p>Payroll employer · {party(d.employer)}{loan.identity?.tradeName&&' · Trade name '+loan.identity.tradeName}<br/>
        Proposed creditor · {party(d.creditor)}</p>
      <p>Original record · Principal {money(snapshot.original)}, credits {money(snapshot.paid)}, balance {money(snapshot.opening)} as of {snapshot.balance_as_of}. Recorded release {snapshot.issued||'unconfirmed'}. First deduction {snapshot.first_date}, {money(snapshot.installment)} per payday. {snapshot.reason}</p>
      <dl className="space-y-2">{[...notes,...refs].map(([k,label])=><div key={k}><dt className="font-semibold">{label}</dt>
        <dd className="whitespace-pre-line">{d[k]||'—'}</dd></div>)}</dl>
      <h4 className="font-bold">A · Existing debt and proposed corrections</h4>
      <p>Proposed release {d.issued||'unconfirmed'} · Principal {money(d.original)} · Credits {money(d.paid)} · Balance {money(d.opening)} as of {d.balance_as_of||'a date to confirm'}.</p>
      <p>Next unpaid date {d.first_date||'unconfirmed'} · {d.cutoffs||'Unconfirmed'} remaining paydays · {money(d.installment)} per payday.</p>
      {complete?<p>Draft for review · I, {loan.employeeName}, received {money(d.original)} from {d.creditor} on {d.issued} by {d.method} under loan {loan.record_number}. After payments and credits of {money(d.paid)} in the referenced statement, I acknowledge a balance of {money(d.opening)} owed to {d.creditor} on {d.balance_as_of}. I will repay it under {d.agreement} and the dated schedule below. This supplements form v{original.version}. No new funds are released. This acknowledgment gives no permission to deduct wages.</p>:
        <><strong>Hold for reconciliation · No request for signature</strong><ul className="list-disc pl-5">
          {changed&&<li>Source data changed. Review the original again.</li>}
          {issues.map(x=><li key={x}>{x}</li>)}</ul></>}
      <p>Any change to agreed terms requires separate agreement by both parties. Report discrepancies to Finance before signing. A fresh employee signature and a dated authorized lender signature are required for the supplement. Neither has been collected.</p>
      <h4 className="font-bold">B · Optional payroll deduction authorization</h4>
      <p>Payroll deduction authority is reviewed separately. The employee may decline or dispute it. No final-pay offset is included.</p>
      {complete&&<><p>Proposed wording · I authorize {d.employer} to deduct {money(d.installment)} per payday for loan {loan.record_number} payable to {d.creditor}, on the {dates.length} dates below from {dates[0].date} through {dates.at(-1)!.date}, with a final deduction of {money(dates.at(-1)!.cents/100)}. Total deductions cannot exceed {money(d.opening)}. Each deduction is limited to the unpaid balance. Stop once paid.</p>
        <details><summary className="cursor-pointer font-semibold">Proposed schedule · {loan.record_number} · {dates.length} paydays</summary>
          <ol className="list-decimal pl-5">{dates.map(r=><li key={r.date}>{r.date} · {money(r.cents/100)}</li>)}</ol>
        </details></>}
      <p>Separate employee decision and signature, employer confirmation and Manila timestamps pending. This internal copy cannot authorize payroll.</p>
    </article>}
  </div>;
}

