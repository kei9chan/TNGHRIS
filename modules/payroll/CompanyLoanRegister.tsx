import {FinanceReviewQueue} from './SupplementReview';
import {hasSupplement,LoanDraftReview,type ReviewForm} from './LoanDraftReview';
import {agencyName,exportLoanParties,loanBlocked,loanUnitName} from './loanIdentity';
import {PartyReview} from './LoanParties';
import { LoanFormLink } from './LoanFormLink';
import LoanImportTemplate from './LoanImportTemplate';
import React,{useEffect,useState} from 'react';
import {supabase} from '../../services/supabaseClient';
import {actDebt,openDebtDocument,openDebtLink,peso,reviewDebtDocument,type PayrollDebt} from './debts';
import {csvRows,manilaDate} from '../inventory/model';
import {buttonClass,inputClass,primaryClass} from '../operations/ui';

type RegisterLoan = PayrollDebt & {
  balance_as_of:string;notes:string;can_review:boolean;
  last_deduction:{date:string;amount:number}|null;
  acknowledgment:ReviewForm|null;
  approved_at:string|null;hr_reviewed_at:string|null;finance_reviewed_at:string|null;
};
type Deduction = {
  id:string;employee:string;loan_reference:string;business_unit:string;payment_date:string;amount:number;reference:string;
  proof_url:string;notes:string;status:string;can_review:boolean;comments:string|null;hr_at:string|null;finance_at:string|null;final_at:string|null;
};
type Register = {can_admin:boolean;scopes:{id:string;name:string;can_create:boolean}[];loans:RegisterLoan[];deductions:Deduction[]};
type PaymentRow = {loan_reference:string;payment_date:string;amount:string;reference:string;proof_url:string;notes:string};
const emptyPayment = ():PaymentRow=>({loan_reference:'',payment_date:manilaDate(),amount:'',reference:'',proof_url:'',notes:''});
const dateTime = (value:string|null)=>value?new Date(value).toLocaleString('en-PH',{timeZone:'Asia/Manila'}):'Pending';

export default function CompanyLoanRegister({revision,onUpdated,onUnit}:{revision:number;onUpdated:()=>void;onUnit:(id:string)=>void}) {
  const [data,setData] = useState<Register|null>(null);
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  const [tab,setTab] = useState('Company overview');
  const [unit,setUnit] = useState('');
  const [search,setSearch] = useState('');
  const [ack,setAck] = useState('All');
  const [status,setStatus] = useState('Outstanding');
  const [selected,setSelected] = useState('');
  const reviewRef=React.useRef<HTMLElement>(null);
  useEffect(()=>{
    if(!data?.can_admin)return;
    const openLinkedReview=()=>{
      const match=data.loans.find(l=>hasSupplement(l)&&window.location.hash==='#supplement-'+l.acknowledgment?.id);
      if(match){setTab('Company overview');setSelected(match.id);}
    };
    openLinkedReview();
    window.addEventListener('hashchange',openLinkedReview);
    return ()=>window.removeEventListener('hashchange',openLinkedReview);
  },[data]);
  useEffect(()=>{if(selected)reviewRef.current?.scrollIntoView({block:'start'});},[selected]);
  const [comment,setComment] = useState('');
  const [payment,setPayment] = useState<PaymentRow>(emptyPayment);
  const [imports,setImports] = useState<PaymentRow[]>([]);
  useEffect(()=>{
    let current=true;
    supabase.rpc('company_loan_register').then(({data,error})=>{
      if (!current) return;
      setError(error?.message||'');
      setData(error?null:data as Register);
    });
    return ()=>{current=false;};
  },[revision]);
  async function action(run:()=>Promise<unknown>,success:string) {
    setBusy(true);setError('');setMessage('');
    try {const result=await run();setMessage(typeof result==='string'?result:success);setComment('');onUpdated();}
    catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  async function rpc(name:string,args:Record<string,unknown>) {
    const {data,error}=await supabase.rpc(name,args);
    if(error)throw error;
    return data;
  }
  async function read(file:File) {
    try {
      const [header,...rows]=csvRows((await file.text()).replace(/^\uFEFF/,''));
      const required=['loan_reference','payment_date','amount','reference','proof_url'];
      if(!header||required.some(h=>!header.includes(h)))throw new Error('CSV requires '+required.join(', '));
      const parsed=rows.map(row=>Object.fromEntries(header.map((key,i)=>[key.trim(),row[i]?.trim()||''])) as PaymentRow);
      setImports(parsed);setError('');
    }catch(e){setError((e as Error).message);}
  }
  if(!data)return error?<p role="alert">{error}</p>:<p>Loading company loan register…</p>;
  if(!data.can_admin)return null;
  const scopeLoans=data.loans.filter(l=>!unit||l.scope_id===unit);
  const outstanding=scopeLoans.filter(l=>Number(l.current_balance)>0&&!['Rejected','Cancelled','Paid or closed','Completed'].includes(l.status));
  const rows=scopeLoans.filter(l=>(l.employeeName+' '+l.employeeCode+' '+loanUnitName(l.businessUnit)+' '+(l.identity?.creditor?.name||'')+' '+l.debt_source+' '+(l.notes||'')).toLowerCase().includes(search.toLowerCase()))
    .filter(l=>ack==='All'||l.acknowledgment?.state===ack)
    .filter(l=>status==='All'||status==='Outstanding'&&outstanding.includes(l)||status==='Awaiting approval'&&l.status.startsWith('Pending'))
    .sort((a,b)=>Number(hasSupplement(b))-Number(hasSupplement(a))||
      (hasSupplement(a)?Number(b.opening_balance)-Number(a.opening_balance):0));
  const loan=data.loans.find(l=>l.id===selected);
  const paymentLoan=data.loans.find(l=>l.record_number===payment.loan_reference);
  const earliestPayment=paymentLoan?[paymentLoan.first_deduction_date,paymentLoan.balance_as_of].filter(Boolean).sort().at(-1):undefined;
  const beforeStart=!!earliestPayment&&payment.payment_date<earliestPayment;
  return <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-2xl font-bold">Company loans</h2><button className={buttonClass} disabled={busy} onClick={onUpdated}>Refresh</button>
      <label className="text-sm">Business unit<select className={inputClass} value={unit} onChange={e=>setUnit(e.target.value)}>
        <option value="">All authorized business units</option>{data.scopes.map(s=><option key={s.id} value={s.id}>{loanUnitName(s.name)}</option>)}
      </select></label></div>
    <div className="grid gap-3 sm:grid-cols-4">{[
      ['Employees with balances',new Set(outstanding.map(l=>l.employee_id)).size],
      ['Outstanding balance',peso(outstanding.reduce((sum,l)=>sum+Number(l.current_balance),0))],
      ['Awaiting signature',outstanding.filter(l=>l.acknowledgment?.state==='Pending').length],
      ['Disputed',outstanding.filter(l=>l.acknowledgment?.state==='Disputed').length]
    ].map(([title,value])=><div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-800" key={title}><p className="text-sm">{title}</p><strong className="text-2xl">{value}</strong></div>)}</div>
    <nav className="flex flex-wrap gap-2">{['Company overview','Manual deductions'].map(t=><button key={t} className={tab===t?primaryClass:buttonClass} onClick={()=>setTab(t)}>{t}</button>)}</nav>
    {error&&<p role="alert" className="text-red-600 dark:text-red-300">{error}</p>}{message&&<p role="status">{message}</p>}
    {tab==='Company overview'?<>
      <FinanceReviewQueue loans={scopeLoans} onOpen={loanId=>{
        const ref=scopeLoans.find(row=>row.id===loanId)?.acknowledgment?.id;
        if(!ref)return;
        setSelected(loanId);setComment('');
        const hash='#supplement-'+ref;
        if(window.location.hash!==hash)window.location.hash=hash;
        else reviewRef.current?.scrollIntoView({block:'start'});
        window.dispatchEvent(new Event('open-supplement-review'));
      }}/>
      <div className="grid gap-3 sm:grid-cols-3">
        <label>Search employees or loan reasons<input className={inputClass} value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <label>Signature status<select className={inputClass} value={ack} onChange={e=>setAck(e.target.value)}>{['All','Pending','Acknowledged','Disputed'].map(x=><option key={x}>{x}</option>)}</select></label>
        <label>Loan status<select className={inputClass} value={status} onChange={e=>setStatus(e.target.value)}>{['Outstanding','Awaiting approval','All'].map(x=><option key={x}>{x}</option>)}</select></label>
      </div>
      <button className={buttonClass} disabled={!rows.length} onClick={()=>exportLoanParties(rows)}>Export filtered loans (CSV)</button>
      <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm"><thead><tr>{['Employee / unit','Loan reason','Outstanding','Deduction starts','Last deduction','Employee acknowledgment','Payroll approval',''].map(h=><th scope="col" className="p-3" key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map(l=><tr className="border-t dark:border-slate-700" key={l.id}>
          <td className="min-w-[205px] p-3"><strong>{l.employeeName}</strong><p className="break-words">{loanUnitName(l.businessUnit)}</p><p>{l.record_number}</p></td>
          <td className="p-3">{l.notes||l.debt_source}<p className="text-xs">Creditor · {l.identity?.creditor?.name||agencyName(l.debt_source)||'To confirm'}</p></td><td className="p-3">{peso(l.current_balance)}</td>
          <td className="p-3">{l.first_deduction_date}{l.first_deduction_date>manilaDate()&&<p className="text-xs text-violet-700 dark:text-violet-300">Starts later</p>}</td>
          <td className="p-3">{l.last_deduction?<>{l.last_deduction.date}<br/>{peso(l.last_deduction.amount)}</>:'No posted deduction in HRIS'}</td>
          <td className="p-3">{l.acknowledgment?<LoanFormLink row={l.acknowledgment}/>: 'No acknowledgment on file'}{hasSupplement(l)&&<p className="mt-1 text-xs font-semibold text-amber-800 dark:text-amber-300">Supplement · Internal review</p>}</td><td className="p-3">{l.status==='Draft'?'Draft · Awaiting submission to Jed':l.status}{loanBlocked(l)&&!['Active','Paused','Completed','Paid or closed','Cancelled','Rejected'].includes(l.status)&&<p className="font-medium text-amber-800 dark:text-amber-300">Review required</p>}</td>
          <td className="p-3"><button className={buttonClass} onClick={()=>{setSelected(l.id);setComment('');}}>Review</button></td>
        </tr>)}</tbody></table>{!rows.length&&<p className="p-4">No matching loans.</p>}</div>
      {loan&&<article ref={reviewRef} className="scroll-mt-20 space-y-3 rounded-xl border p-4 dark:border-slate-700">
        <div className="flex justify-between"><h3 className="text-xl font-bold">{loan.employeeName} · {loan.record_number}</h3><button className={buttonClass} onClick={()=>setSelected('')}>Close</button></div>
        <LoanDraftReview key={[loan.id,loan.acknowledgment?.id,loan.identity?.revision].join('-')} loan={loan}/>
        <PartyReview key={loan.id+'-'+loan.identity?.revision} loan={loan} onSaved={onUpdated}/>
        <p>Existing loan transfer · Balance as of {loan.balance_as_of}</p><p>Deduction start date · {loan.first_deduction_date}</p>
        <p>{loan.notes||loan.debt_source}</p><p>{loan.cutoff_count} paydays · {peso(loan.installment)} per cutoff · Ends {loan.expected_final_date}</p><p>Original {peso(loan.original_amount)} · Opening {peso(loan.opening_balance)} · Outstanding {peso(loan.current_balance)}</p>
        <p>Jed · {dateTime(loan.hr_reviewed_at)}<br/>Lenny Rose · {dateTime(loan.finance_reviewed_at)}<br/>Regine · {dateTime(loan.approved_at)}</p>
        <p>Employee acknowledgment · {loan.acknowledgment?.state||'No acknowledgment on file'} {loan.acknowledgment?.responded_at&&' · '+dateTime(loan.acknowledgment.responded_at)}</p>
        {loan.acknowledgment?.note&&<p className="whitespace-pre-wrap">{loan.acknowledgment.note}</p>}
        {loan.acknowledgment && <LoanFormLink row={loan.acknowledgment}/>}
        {loan.acknowledgment?.state==='Pending'&&(!loanBlocked(loan)||loan.identity?.canSign)&&<button className={buttonClass} disabled={busy} onClick={()=>void action(()=>rpc('remind_loan_acknowledgment',{p_id:loan.acknowledgment!.id}),'Reminder requested. Check Telegram connection if delivery is unavailable.')}>Bump on Telegram</button>}
        <h4 className="font-bold">Supporting documents</h4>
        {loan.documents.map(doc=><div key={doc.id} className="flex flex-wrap gap-2">
          <button className={buttonClass} onClick={()=>void action(async()=>{if(doc.storage_path)await openDebtDocument(doc.storage_path);else if(doc.secure_url)openDebtLink(doc.secure_url);},'Document opened.')}>{doc.file_name||doc.document_title}</button><span>{doc.status}</span>
          {loan.can_review&&loan.status==='Pending Finance approval'&&<button className={buttonClass} disabled={busy} onClick={()=>void action(()=>reviewDebtDocument(doc.id,'Accepted','Finance verified this supporting document'),'Document accepted.')}>Accept evidence</button>}
        </div>)}
        {loan.can_review&&<div className="space-y-2"><label>Review comments<textarea className={inputClass} value={comment} onChange={e=>setComment(e.target.value)}/></label>
          <div className="flex gap-2">{['approve','return','reject'].map(a=><button key={a} className={a==='approve'?primaryClass:buttonClass} disabled={busy||comment.trim().length<3||(a==='approve'&&loanBlocked(loan))} onClick={()=>void action(()=>actDebt(loan.id,a,comment),'Review recorded.')}>{a==='approve'?'Approve this step':a==='return'?'Return for correction':'Reject'}</button>)}</div></div>}
      </article>}
      <div className="border-t pt-4 dark:border-slate-700"><h3 className="font-bold">Add or import existing loans</h3><LoanImportTemplate kind="loans"/><p className="text-sm">Choose a unit to use its loan entry and import tools below.</p><div className="mt-2 flex flex-wrap gap-2">{data.scopes.filter(s=>s.can_create).map(s=><button className={buttonClass} key={s.id} onClick={()=>onUnit(s.id)}>{loanUnitName(s.name)}</button>)}</div></div>
    </>:<>
      <h3 className="font-bold">Record actual manual deductions</h3><p className="text-sm">Jed approves first, Lenny Rose verifies the payment evidence, and Regine approves posting to the loan balance.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Loan<select className={inputClass} value={payment.loan_reference} onChange={e=>setPayment({...payment,loan_reference:e.target.value})}><option value="">Select approved loan</option>{data.loans.filter(l=>['Active','Paused'].includes(l.status)).map(l=><option key={l.id} value={l.record_number}>{l.employeeName} · {l.record_number} · {peso(l.current_balance)}</option>)}</select></label>
        <label>Actual deduction date<input type="date" min={earliestPayment} max={manilaDate()} className={inputClass} value={payment.payment_date} onChange={e=>setPayment({...payment,payment_date:e.target.value})}/></label>
        <label>Actual amount<input className={inputClass} type="number" min="0.01" step="0.01" value={payment.amount} onChange={e=>setPayment({...payment,amount:e.target.value})}/></label>
        <label>Payroll / payment reference<input className={inputClass} value={payment.reference} onChange={e=>setPayment({...payment,reference:e.target.value})}/></label>
        <label>Evidence link<input className={inputClass} type="url" placeholder="https://" value={payment.proof_url} onChange={e=>setPayment({...payment,proof_url:e.target.value})}/></label>
        <label>Notes<input className={inputClass} value={payment.notes} onChange={e=>setPayment({...payment,notes:e.target.value})}/></label>
      </div>{paymentLoan&&<p className="text-sm">Deduction starts {paymentLoan.first_deduction_date}. Record actual deductions on or after {earliestPayment}.</p>}{beforeStart&&<p role="alert" className="text-red-600 dark:text-red-300">The actual deduction date is before the allowed start date.</p>}<button className={primaryClass} disabled={busy||beforeStart||!payment.loan_reference||!payment.amount||!payment.proof_url} onClick={()=>void action(async()=>{await rpc('import_loan_manual_deductions',{p_rows:[payment]});setPayment(emptyPayment());},'Deduction submitted to Jed.')}>Submit deduction</button>
      <details className="rounded-xl border p-3 dark:border-slate-700"><summary className="cursor-pointer font-semibold">Upload a deduction list</summary><LoanImportTemplate kind="deductions"/>
        <p className="my-2 text-sm">CSV columns — loan_reference, payment_date, amount, reference, proof_url, notes. Use YYYY-MM-DD for dates. Each row requires its evidence link.</p>
        <input aria-label="Manual deduction CSV" type="file" accept=".csv" onChange={e=>{if(e.target.files?.[0])void read(e.target.files[0]);}}/>
        <p>{imports.length} deductions ready</p><button className={primaryClass} disabled={busy||!imports.length} onClick={()=>void action(async()=>{await rpc('import_loan_manual_deductions',{p_rows:imports});setImports([]);},'Deduction list submitted to Jed.')}>Submit list</button>
      </details>
      {data.deductions.filter(d=>!unit||data.loans.find(l=>l.record_number===d.loan_reference)?.scope_id===unit).map(d=><article key={d.id} className="space-y-2 rounded-xl border p-4 dark:border-slate-700">
        <h4 className="font-bold">{d.employee} · {peso(d.amount)} · {d.payment_date}</h4><p>{loanUnitName(d.business_unit)} · {d.loan_reference} · {d.reference}</p><p>{d.status}</p>
        <p className="text-sm">Jed · {dateTime(d.hr_at)} | Lenny Rose · {dateTime(d.finance_at)} | Regine · {dateTime(d.final_at)}</p>
        <button className={buttonClass} onClick={()=>openDebtLink(d.proof_url)}>Open payment evidence</button>
        {d.notes&&<p>{d.notes}</p>}{d.comments&&<p>{d.comments}</p>}
        {d.can_review&&<div className="space-y-2"><label>Verification comments<input className={inputClass} value={selected===d.id?comment:''} onChange={e=>{setSelected(d.id);setComment(e.target.value);}}/></label>
          <div className="flex gap-2">{['approve','reject'].map(a=><button key={a} className={a==='approve'?primaryClass:buttonClass} disabled={busy||selected!==d.id||comment.trim().length<3}
            onClick={()=>void action(()=>rpc('review_loan_manual_deduction',{p_id:d.id,p_action:a,p_comments:comment}),'Deduction review recorded.')}>{a==='approve'?'Approve this step':'Reject deduction'}</button>)}</div></div>}
      </article>)}
    </>}
  </section>;
}
