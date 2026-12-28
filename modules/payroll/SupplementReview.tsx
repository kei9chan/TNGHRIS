import {BorrowerDeclaration,borrowerDeclaration,AcceptedDeclaration} from './BorrowerDeclaration';
import React,{useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import SignaturePad,{type SignaturePadRef} from '../../components/ui/SignaturePad';
import {supabase} from '../../services/supabaseClient';
import {buttonClass,inputClass,primaryClass} from '../operations/ui';
import {peso} from './debts';

type Packet={
  reference:string;employee:string;original:string;revision:number;version:number;signedAt:string;digest:string;
  employer:string;employerSec:string;creditor:string;creditorSec:string;released:string;method:string;release:string;
  principal:number;paid:number;balance:number;asOf:string;ledger:string;agreement:string;reason:string;
  schedule:{date:string;amount:number}[];consent:string;issuerConsent:string;
};
type Review={
  key:{step:number;revision:number;basis:string;draft:string};status:string;priority:number;reviewer:string;
  mine:boolean;finance:boolean;hr:boolean;canSign:boolean;blocked?:string;packet?:Packet;
  accountDeclaration?:string;issuer?:string;issuerSignature?:string;issuedAt?:string;borrower?:string;borrowerSignature?:string;at?:string;
  events?:{revision:number;action:string;name:string;note?:string;time:string}[];
};
const labels:Record<string,string>={
  pending:'Awaiting Finance verification',changes:'Changes requested',verified:'Finance verified · Awaiting HR',
  issued:'Awaiting employee signature',signed:'Separate supplement signed',disputed:'Employee discrepancy · Finance review',
  withdrawn:'Withdrawn · New revision required',
};
const time=(raw:string)=>new Date(raw).toLocaleString('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'})+' Manila';
const refreshQueue=()=>window.dispatchEvent(new Event('supplement-review-changed'));
type Entry={original:string;priority:number;reviewer:string;status:string};

export function FinanceReviewQueue({loans,onOpen}:{loans:{id:string;employeeName:string;record_number:string;acknowledgment:{id:string}|null}[];onOpen:(id:string)=>void}){
  const [queue,set]=useState<Entry[]>([]);
  const [failed,fail]=useState(false);
  useEffect(()=>{
    let active=true;
    const load=async()=>{
      try{
        const {data,error}=await supabase.rpc('supplement_queue');
        if(error)throw error;
        if(active){set(data||[]);fail(false);}
      }catch{if(active)fail(true);}
    };
    void load();
    window.addEventListener('supplement-review-changed',load);
    window.addEventListener('focus',load);
    return ()=>{active=false;window.removeEventListener('supplement-review-changed',load);window.removeEventListener('focus',load);};
  },[]);
  if(failed)return <p role="alert">The Finance review queue is unavailable. Refresh before continuing.</p>;
  const rows=queue.map(x=>({...x,loan:loans.find(l=>l.acknowledgment?.id===x.original)})).filter(x=>x.loan);
  if(!rows.length)return null;
  return <section className="space-y-3 rounded-xl border border-violet-200 bg-violet-50 p-4 text-sm dark:border-violet-800 dark:bg-violet-950/30">
    <div><h3 className="font-bold">Finance verification · Company loans</h3>
      <p>Check the release, agreed terms, ledger and next unpaid date. Only HR can release a verified revision. Payroll stays unchanged.</p></div>
    <div className="grid gap-3 lg:grid-cols-3">{rows.map(({original,loan,priority,status,reviewer})=>
      <button key={original} type="button" className="space-y-1 rounded-xl border bg-white p-3 text-left hover:border-violet-500 dark:border-slate-600 dark:bg-slate-900"
        onClick={()=>onOpen(loan!.id)}>
        <span className="block text-xs font-bold uppercase tracking-wide text-violet-700 dark:text-violet-300">{priority===1?'Priority 1 · Review first':'Review '+priority}</span>
        <strong className="block">{loan!.employeeName}</strong>
        <span className="block text-xs">{loan!.record_number} · {reviewer}</span>
        <span className="block font-semibold">{labels[status]}</span>
      </button>)}</div>
  </section>;
}

function Statement({r,doc}:{r:Review;doc:Packet}){
  const list=doc.schedule;
  return <section className="space-y-3 break-words rounded-xl border bg-white p-4 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100">
    <h3 className="text-base font-bold">Acknowledgment of existing debt · Supplement {doc.revision}</h3>
    <p>{doc.employee} · {doc.reference} · <Link className="underline" to={'/loan-acknowledgments/'+doc.original}>Original v{doc.version}</Link> · {time(doc.signedAt)}</p>
    <p>Payroll employer · {doc.employer} · SEC {doc.employerSec}<br/>Lender · {doc.creditor} · SEC {doc.creditorSec}</p>
    <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">{[['Principal',doc.principal],['Credited',doc.paid],['Balance on '+doc.asOf,doc.balance]].map(([label,n])=>
      <div key={label} className="rounded-lg bg-slate-100 p-2 dark:bg-slate-800"><dt>{label}</dt><dd className="font-semibold">{peso(n)}</dd></div>)}</dl>
    <p>Released {doc.released} · {doc.method} · {doc.release}</p>
    <p className="whitespace-pre-line">Payment record · {doc.ledger}</p>
    <p className="whitespace-pre-line">Correction · {doc.reason}</p>
    <p className="whitespace-pre-line">Repayment terms · {doc.agreement}</p>
    <p>{list.length} payments from {list[0].date} through {list.at(-1)!.date}. Final payment {peso(list.at(-1)!.amount)}.</p>
    <ol className="grid max-h-64 list-decimal gap-x-8 overflow-auto pl-6 sm:grid-cols-2 print:block print:max-h-none print:overflow-visible">
      {list.map(x=><li key={x.date}>{x.date} · {peso(x.amount)}</li>)}</ol>
    <p>{doc.issuerConsent}</p>
    {r.issuerSignature&&<div><img className="max-h-24 max-w-full bg-white" src={r.issuerSignature} alt="Lender representative signature"/>
      <p>{r.issuer} · {time(r.issuedAt!)}</p></div>}
    <p>{doc.consent}</p>
    <AcceptedDeclaration text={r.accountDeclaration}/>
    {r.borrowerSignature&&<div><img className="max-h-24 max-w-full bg-white" src={r.borrowerSignature} alt="Employee supplement signature"/>
      <p>{r.borrower} · {time(r.at!)}</p></div>}
    <p className="break-all text-xs">Statement SHA-256 · {doc.digest}</p>
  </section>;
}

type Props={original:string;employeeView?:boolean;revision?:number;dirty?:boolean;onLock?:(locked:boolean)=>void};
export function SupplementReview({original,employeeView=false,revision,dirty=false,onLock}:Props){
  const [state,update]=useState<Review|null>();
  const [message,notify]=useState('');
  const [error,fail]=useState('');
  const [reload,refresh]=useState(0);
  const [busy,working]=useState(false);
  const section=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let active=true;
    update(undefined);fail('');
    const load=async()=>{
      try{
        const {data,error}=await supabase.rpc('get_supplement_review',{p_original:original});
        if(error)throw error;
        if(active){update(data||null);onLock?.(['issued','signed'].includes(data?.status));}
      }catch{if(active)fail('Could not confirm the review state. Reopen the loan before taking action.');}
    };
    void load();
    return ()=>{active=false;};
  },[original,revision,reload]);
  useEffect(()=>{if(employeeView&&state?.mine)section.current?.scrollIntoView({block:'start'});},[state,employeeView]);
  async function act(action:string,input:Record<string,unknown>){
    if(!state||busy||dirty)return;
    working(true);fail('');notify('');
    try{
      const {data,error}=await supabase.rpc('act_on_supplement_review',{p_original:original,p_action:action,p_expected:state.key,p_input:input});
      if(error||data?.status!==action)throw Error(error?.message||'Refresh to check whether the action was recorded.');
      notify(labels[action]+'. Payroll remains unchanged.');refreshQueue();refresh(n=>n+1);
    }catch(e){fail((e as Error).message||'Unable to record the action. Refresh to check the latest status.');}
    finally{working(false);}
  }
  if(!state)return error?<p role="alert">{error}</p>:employeeView?null:
    <p>{state===undefined?'Checking review status…':'No Finance review assigned. Ask HR to check routing.'} <button type="button" disabled className={buttonClass}>Verify &amp; Submit to HR</button></p>;
  if(employeeView&&!state.mine)return null;
  const current=employeeView||revision===state.key.revision;
  const r=state;
  return <div ref={section} id="supplement" className="scroll-mt-20 space-y-3 rounded-xl border border-violet-300 p-4 text-sm dark:border-violet-800">
    {!employeeView&&<ol aria-label="Verification progress" className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
      {['Draft','Finance Verified','HR Approved & Issued','Employee Signed'].map((label,i)=>{
        const stage=dirty?0:['pending','verified','issued','signed'].indexOf(r.status);
        return <li key={label} aria-current={stage===i?'step':undefined}
          className={'rounded-lg border p-2 '+(stage===i?'border-violet-500 font-bold':stage>i?'text-emerald-700 dark:text-emerald-300':'opacity-75')}>
          {stage>i?'✓ ':''}{label}</li>;
      })}
    </ol>}
    <strong className="text-base">{dirty?'Unsaved draft · Saved revision: ':''}{labels[r.status]}</strong>
    {!employeeView&&(!current||dirty||!r.finance||r.status!=='pending')&&<div>
      <button type="button" className={buttonClass} disabled>Verify &amp; Submit to HR</button>
      {!r.finance&&r.status==='pending'&&<p>Only the assigned Finance reviewer can verify.</p>}
    </div>}
    {!r.mine&&<p>Assigned to {r.reviewer} · Priority {r.priority} · Revision {r.key.revision}</p>}
    {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}
    {!current||dirty?<p>Save or reopen the latest revision before continuing. Any new revision needs a fresh Finance check.</p>:<>
      {r.blocked&&r.status!=='signed'&&<p className="font-medium text-amber-800 dark:text-amber-300">{r.blocked}</p>}
      {r.packet&&<Statement r={r} doc={r.packet}/>}
      {r.mine&&r.status==='signed'&&<button className={buttonClass+' print:hidden'} type="button" onClick={()=>window.print()}>Print signed copy</button>}
      <Actions key={r.key.draft+'-'+r.key.step} r={r} act={act} busy={busy}/>
    </>}
    {!!r.events?.length&&<details className="print:hidden">
      <summary className="cursor-pointer font-semibold">Review history · {r.events.length} decisions</summary>
      {r.events.map((e,i)=><p key={i} className="my-2 whitespace-pre-line">{labels[e.action]} · Revision {e.revision} · {e.name} · {time(e.time)}<br/>{e.note}</p>)}
    </details>}
  </div>;
}

function Actions({r,act,busy}:{r:Review;act:(action:string,input:Record<string,unknown>)=>Promise<void>;busy:boolean}){
  const [note,setNote]=useState('');
  const [checked,setChecked]=useState<Record<string,boolean>>({});
  const [amount,setAmount]=useState('');
  const [name,setName]=useState('');
  const [error,fail]=useState('');
  const pad=useRef<SignaturePadRef>(null);
  const confirm=(k:string,label:string)=><label className="flex items-start gap-2">
    <input type="checkbox" className="mt-1" checked={!!checked[k]} onChange={e=>setChecked({...checked,[k]:e.target.checked})}/>{label}
  </label>;
  const verify=r.finance&&r.status==='pending';
  const release=r.hr&&r.status==='verified';
  const signing=!!r.packet&&!r.blocked&&(release||r.canSign);
  const recall=r.hr&&r.status==='issued';
  const dispute=r.mine&&r.status==='issued';
  const changes=verify||r.status==='verified'&&(r.hr||r.finance);
  if(!changes&&!signing&&!recall&&!dispute)return null;
  function sign(){
    if(!checked.confirmed||busy||!signing)return;
    const signature=pad.current?.getSignatureDataUrl();
    if(!signature||pad.current?.isEmpty()){fail('Please draw a new signature.');return;}
    fail('');
    void act(release?'issued':'signed',{name:name.trim(),signature,confirmed:checked.confirmed,digest:r.packet?.digest,
      ...(release?{}:{declaration:borrowerDeclaration})});
  }
  const needed:string[]=[];
  if(verify){
    if(!r.packet||r.blocked)needed.push('Resolve the review blockers and save a corrected draft.');
    else{
      if(!checked.releaseChecked||!checked.termsChecked||!checked.ledgerChecked||!checked.confirmed)needed.push('Complete all four confirmations.');
      if(!/^\d{1,12}(\.\d{1,2})?$/.test(amount)||Number(amount)!==Number(r.packet.balance))needed.push('Enter the matching Finance balance with up to two decimal places.');
      if(note.trim().length<8)needed.push('Add an evidence note of at least eight characters.');
    }
  }
  return <fieldset className="min-w-0 space-y-3 print:hidden" disabled={busy}>
    {verify&&<p>Compare the lender’s release record, all payments and any amended terms. Save the reconciled figures below and clear open items only when resolved. The evidence notes and Finance comments stay internal. The correction, agreement and ledger references will appear on the employee copy.</p>}
    {verify&&r.packet&&!r.blocked&&<>
      {confirm('releaseChecked','I matched the lender, release date, evidence and principal.')}
      {confirm('termsChecked','I verified the terms, any interest or fees, first unpaid date, payment count and final installment.')}
      {confirm('ledgerChecked','I checked the paid registers and ledger, including offsets, duplicate entries and later credits.')}
      <label className="block">Outstanding amount from Finance records
        <input className={inputClass} type="number" min="0.01" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label>
      {confirm('confirmed','I confirm this exact revision for HR review. This does not release it to the employee.')}
    </>}
    {signing&&<>
      <p>{release?'Check the employer, source records and the complete employee copy above. Release only if authorized to represent the lender.':'Compare this supplement with the original form and evidence. Report a discrepancy below if any detail is wrong.'}</p>
      <label className="block">Full name for this supplement<input autoComplete="off" maxLength={180} className={inputClass} value={name} onChange={e=>setName(e.target.value)}/></label>
      <SignaturePad ref={pad} initialMode="draw"/>
      {release?confirm('confirmed','I confirm my authority and intend to sign and send this exact supplement to the named employee.'):
        <BorrowerDeclaration employee={r.packet!.employee} accepted={!!checked.confirmed}
          onChange={confirmed=>setChecked({...checked,confirmed})}/>}
      {error&&<p role="alert">{error}</p>}
      <button type="button" className={primaryClass} onClick={sign} disabled={!checked.confirmed||name.trim().length<3}>
        {release?'Sign and send to employee':'Sign separate supplement'}</button>
    </>}
    <label className="block">{dispute?'Discrepancy for Finance':recall?'Reason for withdrawal':'Finance evidence references or reason for changes'}
      <textarea className={inputClass} rows={3} maxLength={1800} value={note} onChange={e=>setNote(e.target.value)}/></label>
    {needed.length>0&&<ul aria-live="polite" className="list-disc pl-5">{needed.map(x=><li key={x}>{x}</li>)}</ul>}
    <div className="flex flex-wrap gap-2">
      {verify&&<button type="button" className={primaryClass} disabled={busy||needed.length>0}
        onClick={()=>void act('verified',{...checked,note,balance:amount,digest:r.packet?.digest})}>Verify &amp; Submit to HR</button>}
      {(changes||dispute||recall)&&<button type="button" className={buttonClass} disabled={note.trim().length<8}
        onClick={()=>void act(dispute?'disputed':recall?'withdrawn':'changes',{note})}>
        {dispute?'Report discrepancy to Finance':recall?'Withdraw unsigned request':'Request corrections'}</button>}
    </div>
    <p className="text-xs">Include at least eight characters for a comment. This review cannot change deductions, approvals or the signed original.</p>
  </fieldset>;
}

