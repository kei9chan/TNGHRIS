import React,{useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {PAYROLL_ACCESS_CHANGED} from './access';
import {formatCutoff,formatPayrollDate} from './payrollCycle';
import {cents,pesos} from './boardModel';
import {emptyEvidence,issue,permitted,type Work,type Evidence,type Line,type Summary,type Closeout} from './closeoutModel';
import {readCloseout,submitEvidence} from './closeoutApi';
import './paymentCloseout.css';

const label={open:'Open payment batch',attempt:'Record pending attempt',outcome:'Record bank outcome',complete:'Complete reconciliation'};
const summaryLink=(id:string)=>'/payroll/payments?run='+encodeURIComponent(id);
const slipLabel=(line:Line)=>line.slip?.visible?'Visible in My Payslips':line.slip?'Prepared · hidden':'No payslip recorded';

function EvidenceForm({w,s,work,busy,send,cancel}:{w:Closeout;s:Summary;work:Work;busy:boolean;
  send:(values:Evidence)=>void;cancel:()=>void}){
  const [v,set]=useState(emptyEvidence);
  const [confirm,review]=useState(false);
  const [warning,warn]=useState('');
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{ref.current?.scrollIntoView({block:'nearest'});ref.current?.focus({preventScroll:true});},[confirm]);
  const line=s.rows.find(p=>p.r.employeeId===work.employee);
  const t=line?.attempts.find(a=>a.id===work.attempt);
  const limit=line?.links.find(l=>l.id===t?.id)?.limit??line?.available;
  const change=(patch:Partial<Evidence>)=>{set({...v,...patch});warn('');};
  const title=work.kind==='attempt'&&t?'Record linked reissue':label[work.kind];
  const action=work.kind==='outcome'?({confirmed:'Confirm payment received',returned:'Confirm full return',
    failed:'Record failure',cancelled:'Record cancellation'} as Record<string,string>)[v.outcome]:
    work.kind==='complete'?'Confirm reconciliation':work.kind==='open'?'Confirm batch opening':t?'Confirm linked reissue':'Confirm pending attempt';
  return <div className="pc-form" role="region" aria-label={title} ref={ref} tabIndex={-1}>
    <h3>{confirm?'Confirm · ':''}{title}</h3>
    <p>{w.name} · {formatCutoff(w.from,w.to)} · v{w.version}</p>
    {line && <strong>{line.r.employeeName}{t?' · '+t.reference+' · '+pesos(cents(t.amount)):''}</strong>}
    {t?.bankChanged && <p className="pc-alert">Bank details changed. Verify the original payment evidence before recording its outcome.</p>}
    {work.kind==='complete' && <p>{s.matched} matched · {pesos(s.net)} net. {w.receipt?'This restores eligible loan postings and retains the original receipt.':'This records the full-batch receipt and applies eligible loan postings.'}</p>}
    {work.kind==='open' && <p>Use the approved payment process. This creates a tracking record only.</p>}
    {work.kind==='attempt' && <p>Available for this {t?'reissue':'attempt'} · {pesos(limit!)}. Recording an attempt reserves the amount.</p>}
    {work.kind==='outcome' && t?.status==='confirmed' && <p className="pc-alert">Record a return only if the entire confirmed transfer came back. Refer partial or uncertain returns to Finance.</p>}
    {confirm?<div className="pc-summary">
      <p>Reference · {v.reference.trim()}</p>
      {v.date && <p>{formatPayrollDate(v.date)} · {v.outcome || pesos(cents(v.amount))}</p>}
      {v.reason && <p>Evidence · {v.reason}</p>}
      <p>No money is transferred by HRIS.</p>
    </div>:<div className="pc-fields">
      {work.kind==='attempt' && <label>Amount (PHP)<input inputMode="decimal" value={v.amount} onChange={e=>change({amount:e.target.value})}/></label>}
      {work.kind==='outcome' && <label>Actual outcome<select value={v.outcome} onChange={e=>change({outcome:e.target.value})}>
        <option value="">Choose a verified outcome</option>
        {t?.status==='confirmed'?<option value="returned">Returned in full</option>:
          <><option value="confirmed">Confirmed</option><option value="failed">Failed</option><option value="cancelled">Cancelled</option></>}
      </select></label>}
      {(work.kind==='attempt'||work.kind==='outcome') && <label>{work.kind==='attempt'?'Scheduled date':'Outcome date'}<input type="date" value={v.date} onChange={e=>change({date:e.target.value})}/></label>}
      <label>{({open:'Batch reference',attempt:'Unique transfer reference',outcome:'Bank outcome reference',complete:'Reconciliation reference'})[work.kind]}
        <input maxLength={work.kind==='attempt'||work.kind==='open'?300:1000} value={v.reference} onChange={e=>change({reference:e.target.value})}/></label>
      {work.kind==='outcome' && <label>Evidence or reason<textarea maxLength={1000} value={v.reason} onChange={e=>change({reason:e.target.value})}/></label>}
    </div>}
    {warning && <p role="alert">{warning}</p>}
    <div className="pc-wrap">
      <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
      {confirm && <button type="button" disabled={busy} onClick={()=>review(false)}>Edit</button>}
      {confirm?<button type="button" className="pc-go" disabled={busy} onClick={()=>send(v)}>
        {busy?'Checking and saving…':action}</button>:
        <button type="button" className="pc-go" onClick={()=>{
          const problem=issue(w,s,work,v);if(problem){warn(problem);return;}review(true);
        }}>Review details</button>}
    </div>
  </div>;
}

function PaymentRow({line,s,choose,disabled,hasBatch}:{key?:string;hasBatch:boolean;line:Line;s:Summary;choose:(task:Work)=>void;disabled:boolean}){
  const employee=line.r.employeeId;
  const pending=line.attempts.filter(t=>t.status==='pending');
  const links=line.links.filter(l=>l.limit>0);
  const review=(attempt:string)=>choose({kind:'outcome',employee,attempt});
  return <article className="pc-row">
    <div className="pc-wrap">
      <div><strong>{line.r.employeeName}</strong><p className="pc-muted">Approved net · {pesos(line.due)}</p></div>
      <span className={line.r.complete?'pc-ok':'pc-flag'}>{line.status}</span>
    </div>
    <p>Confirmed {pesos(line.confirmed)} · Pending {pesos(line.pending)} · Unreserved {pesos(line.available)}</p>
    {pending.map(t=><div className="pc-wrap pc-pending" key={t.id}>
      <div><strong>{t.reference} · {pesos(cents(t.amount))}</strong><p>Reserved until the bank outcome is known. Do not reissue.</p>
        {t.bankChanged && <strong>Bank details changed since preparation.</strong>}</div>
      {s.record && <button type="button" onClick={()=>review(t.id)} disabled={disabled}>Review evidence</button>}
    </div>)}
    {hasBatch && s.release && line.available>0 && <div className="pc-wrap">
      {!line.links.length && <button type="button" disabled={disabled} onClick={()=>choose({kind:'attempt',employee})}>Prepare attempt</button>}
      {links.map(l=><button type="button" disabled={disabled} key={l.id} onClick={()=>choose({kind:'attempt',employee,attempt:l.id})}>
        Link reissue · {l.label} · {l.status} · up to {pesos(l.limit)}</button>)}
      {line.links.length>0 && !links.length && <p>Review the remaining balance with Finance before preparing another attempt.</p>}
    </div>}
    <details><summary>Payment history · {line.attempts.length} · {slipLabel(line)}</summary>
      {!line.attempts.length && <p>No transfer attempts recorded.</p>}
      {line.attempts.map(t=><div key={t.id} className="pc-item">
        <strong>{t.reference} · {pesos(cents(t.amount))} · {t.status}</strong>
        <p>Scheduled {formatPayrollDate(t.scheduled_on)}{t.reissue_of?' · Linked to '+line.attempts.find(o=>o.id===t.reissue_of)?.reference:''}</p>
        {t.bankChanged && <p>Bank details have changed since preparation.</p>}
        {t.events.map(e=><p key={e.id}>{e.occurred_on} · {e.status} · {e.reference} · {e.reason}</p>)}
        {s.record && t.status==='confirmed' && <button type="button" disabled={disabled} onClick={()=>review(t.id)}>Record full return</button>}
      </div>)}
    </details>
  </article>;
}

export default function PaymentCloseout({id}:{key?:string;id:string}){
  const [result,setResult]=useState<Awaited<ReturnType<typeof readCloseout>>>();
  const [rev,reload]=useState(0);
  const [filter,filterBy]=useState<'issues'|'all'|'slips'>('issues');
  const [query,search]=useState('');
  const [work,choose]=useState<Work>();
  const [error,setError]=useState('');
  const [message,notify]=useState('');
  const [busy,setBusy]=useState(false);
  const saving=useRef<AbortController|null>(null);
  const entry=useRef<HTMLDivElement>(null);
  const refresh=()=>{choose(undefined);setResult(undefined);setError('');reload(n=>n+1);};
  useEffect(()=>{
    const c=new AbortController();
    const timer=setTimeout(()=>{c.abort();setError('The payment check timed out. Refresh to try again.');},25000);
    const revoke=()=>{c.abort();saving.current?.abort();saving.current=null;setBusy(false);notify('');refresh();};
    window.addEventListener(PAYROLL_ACCESS_CHANGED,revoke);
    void readCloseout(id,c.signal).then(v=>{if(!c.signal.aborted)setResult(v);})
      .catch(()=>{if(!c.signal.aborted)setError('Could not verify this version, totals or access. Refresh or open the existing screen.');})
      .finally(()=>clearTimeout(timer));
    return ()=>{c.abort();clearTimeout(timer);saving.current?.abort();window.removeEventListener(PAYROLL_ACCESS_CHANGED,revoke);};
  },[id,rev]);
  useEffect(()=>{
    const onFocus=()=>{if(!saving.current && !work && result)refresh();};
    window.addEventListener('focus',onFocus);return ()=>window.removeEventListener('focus',onFocus);
  },[work,result]);
  async function save(v:Evidence){
    if(!work||!result||saving.current)return;
    const c=new AbortController();saving.current=c;setBusy(true);notify('');
    const timer=setTimeout(()=>{
      if(saving.current!==c || c.signal.aborted)return;
      c.abort();saving.current=null;setBusy(false);choose(undefined);setResult(undefined);
      setError('The outcome is unknown. Refresh the evidence before trying again.');
    },30000);
    try{
      const msg=await submitEvidence(result.w,work,v,c.signal);
      if(!c.signal.aborted){notify(msg);refresh();entry.current?.scrollIntoView({block:'start'});}
    }catch(e){
      if(!c.signal.aborted){
        choose(undefined);setResult(undefined);
        const detail=e instanceof Error?e.message:'Could not verify the result.';
        setError(detail+' Check the latest evidence before trying again.');
      }
    }finally{
      clearTimeout(timer);if(saving.current===c){saving.current=null;setBusy(false);}
    }
  }
  const classic=summaryLink(id);
  const heading=<div className="pc-wrap"><h1>Payment reconciliation</h1><div className="pc-wrap">
    <Link to={classic}>Payments &amp; Reports</Link>
    <button type="button" disabled={busy||!!work} onClick={()=>{notify('');refresh();}}>Refresh</button></div></div>;
  if(!result)return <div className="pc">{heading}{message && <p role="status">{message}</p>}
    {error?<p className="pc-alert" role="alert">{error}</p>:<p role="status">Checking approved totals, receipts and payslips…</p>}</div>;
  const {w,s}=result;
  const unmatched=s.rows.length-s.matched;
  const disabled=!!work||busy;
  const matches=s.rows.filter(line=>(filter!=='issues'||!line.r.complete) &&
    [line.r.employeeName,...line.attempts.map(t=>t.reference)].some(v=>v.toLowerCase().includes(query.trim().toLowerCase())));
  const attention=!s.live?'Review only':w.batch?.closed?'Unused batch closed':s.done?'Reconciled':
    !w.batch?'No payment batch':s.ready?'Ready for reconciliation':
    unmatched+' payment'+(unmatched===1?' needs':'s need')+' attention';
  return <div className="pc" ref={entry}>
    {heading}
    {message && <p role="status" className="pc-ok">{message}</p>}
    <section className="pc-hero">
      <div className="pc-wrap"><span>{w.name} · Regular v{w.version} · {w.mode==='shadow'?'TEST · NO PAYMENT':s.live?'LIVE':'PROCESSING STOPPED'}</span>
        <span>6 of 6 approved</span></div>
      <h2>{attention}</h2><p>{formatCutoff(w.from,w.to)} · Pay date {formatPayrollDate(w.payDate)}</p>
      <div className="pc-totals">{[['Approved net',s.net],['Confirmed',s.confirmed],['Pending · reserved',s.pending],['Unreserved',s.available]].map(([key,n])=>
        <div key={key}><span>{key}</span><strong>{pesos(Number(n))}</strong></div>)}</div>
      <div className="pc-bar" aria-hidden="true">{[s.confirmed,s.pending,s.available].map((n,i)=><i key={i} style={{width:(s.net?n/s.net*100:i===0?100:0)+'%'}}/>)}</div>
      <p>{s.matched} of {s.rows.length} employees matched · {pesos(s.pending+s.available)} outstanding, including reserved payments</p>
    </section>
    {!s.live?<p className="pc-alert">{w.mode==='shadow'?'Test payroll. No transfers, payment updates or employee payslip release.':'Live processing is off for this unit.'}</p>:
      !s.release && <p className="pc-alert">{w.blockedReason||'Review only. New payments require independent Finance authorization.'}</p>}
    {!w.current && <p className="pc-alert">Payroll inputs changed. Verify existing transfers before proceeding.</p>}
    <div className="pc-cards">
      <section><h3>Employee payslips</h3><strong>{s.visible} of {s.rows.length} visible</strong>
        <p>{s.issued} prepared · {s.rows.length-s.issued} without a payslip</p>
        <p>Visibility follows the employee portal rules. It does not confirm payment.</p>
        <button type="button" onClick={()=>{search('');filterBy('slips');}}>Check payslip status</button></section>
      <section><h3>Reconciliation</h3>
        <strong>{w.batch?'Batch · '+w.batch.reference:'Awaiting batch'}</strong>
        <p>{w.receipt?'Receipt on file · '+pesos(cents(w.receipt.amount))+' · '+formatPayrollDate(w.receipt.paidOn):'No settlement receipt recorded.'}</p>
        {w.loanPending && <p className="pc-alert">Loan postings need reconciliation after a return.</p>}
        {s.canComplete && <button type="button" disabled={disabled} className="pc-go" onClick={()=>choose({kind:'complete'})}>Complete reconciliation</button>}
        {permitted(w,s,{kind:'open'}) && <button type="button" disabled={disabled} className="pc-go" onClick={()=>choose({kind:'open'})}>Open payment batch</button>}
        {!s.ready && w.batch && !w.batch.closed && <p>Match every employee before recording completion.</p>}
      </section>
    </div>
    {work && <EvidenceForm w={w} s={s} work={work} busy={busy} send={save} cancel={()=>choose(undefined)}/>}
    <section>
      <div className="pc-wrap"><div><h3>{filter==='slips'?'Payslip visibility':'Employee payments'}</h3>
        <p className="pc-muted">HRIS records evidence. It does not transfer funds.</p></div>
        <input type="search" value={query} onChange={e=>search(e.target.value)} placeholder="Employee or reference" aria-label="Employee or reference"/></div>
      <div className="pc-wrap pc-tabs">{(['issues','all','slips'] as const).map(k=><button key={k} type="button" aria-pressed={filter===k}
        onClick={()=>filterBy(k)}>{k==='issues'?'Unmatched · '+unmatched:k==='all'?'All · '+s.rows.length:'Payslips'}</button>)}</div>
      {!matches.length && <p>{filter==='issues'&&s.ready?'All approved amounts match. See All for payment history.':'No matching employees.'}</p>}
      {matches.map(line=>filter==='slips'?<div key={line.r.employeeId} className="pc-wrap pc-item">
        <strong>{line.r.employeeName}</strong><span>{slipLabel(line)}</span></div>:
        <PaymentRow key={line.r.employeeId} line={line} s={s} choose={choose} disabled={disabled} hasBatch={!!w.batch}/>)}
    </section>
    <footer className="pc-wrap"><Link to={'/payroll/approvals?run='+encodeURIComponent(id)}>Approved files and review history →</Link>
      <Link to={classic+'&reports=1'}>Register and contribution reports →</Link>
      <Link to={classic}>Bank setup and unused batch closure →</Link></footer>
  </div>;
}
