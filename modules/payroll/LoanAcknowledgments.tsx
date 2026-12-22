import {BorrowerDeclaration,borrowerDeclaration} from './BorrowerDeclaration';
import type {LoanIdentity} from './loanIdentity';
import {PartySummary} from './LoanParties';
import React,{useEffect,useState,useRef} from 'react';
import {LoanFormLink} from './LoanFormLink';
import SignaturePad,{type SignaturePadRef} from '../../components/ui/SignaturePad';
import {supabase} from '../../services/supabaseClient';
import {peso} from './debts';
import {buttonClass,inputClass,primaryClass} from '../operations/ui';

export type Acknowledgment = {
  identity?:LoanIdentity;accountDeclaration?:string;
  id:string; reference:string; employee:string; version:number;
  signature?:string|null; signer_name?:string|null; consent_text:string;
  snapshot:{balance_as_of:string;record_origin:string;reason:string;source:string;original:number;opening:number;paid:number;installment:number;first_date:string;authority:string};
  state:string; note:string; responded_at:string|null; own:boolean; can_remind:boolean;
  connected:boolean; reminder_state:string|null;
};

export default function LoanAcknowledgments({scope=null,revision=0}:{scope?:string|null;revision?:number}) {
  const [rows,setRows] = useState<Acknowledgment[]>([]);
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [refresh,setRefresh] = useState(0);
  const [filter,setFilter] = useState('Pending');
  const [notes,setNotes] = useState<Record<string,string>>({});
  useEffect(()=>{
    let current = true;
    async function load() {
      const {data,error} = await supabase.rpc('loan_acknowledgment_list',{p_scope:scope});
      if (!current) return;
      setLoading(false);
      setError(error?.message||'');
      setRows(error?[]:data as Acknowledgment[]);
    }
    setRows([]);
    setLoading(true);
    void load();
    const focus = ()=>void load();
    window.addEventListener('focus',focus);
    return ()=>{current=false;window.removeEventListener('focus',focus);};
  },[scope,revision,refresh]);

  async function respond(row:Acknowledgment,state:string,signature?:string,name?:string) {
    setBusy(true);setError('');setMessage('');
    try {
      const {error} = state==='Acknowledged'
        ? await supabase.rpc('sign_loan_acknowledgment',{p_id:row.id,p_signature:signature,p_name:name,...(row.identity?.company?{p_declaration:borrowerDeclaration}:{}),...(row.identity?{p_revision:row.identity.revision}:{})})
        : await supabase.rpc('respond_loan_acknowledgment',{p_id:row.id,p_state:state,p_note:notes[row.id]||''});
      if (error) throw error;
      if(state==='Acknowledged')setFilter('Acknowledged');
      setMessage(state==='Acknowledged'?'Acknowledgment recorded.':'Discrepancy recorded for Finance review.');
      setRefresh(value=>value+1);
    } catch (e) {setError((e as Error).message);}
    finally {setBusy(false);}
  }

  async function remind(row:Acknowledgment) {
    setBusy(true);setError('');
    try {
      const {data,error} = await supabase.rpc('remind_loan_acknowledgment',{p_id:row.id});
      if (error) throw error;
      setMessage(String(data));
      setRefresh(value=>value+1);
    } catch (e) {setError((e as Error).message);}
    finally {setBusy(false);}
  }

  if (!scope&&!loading&&!rows.length&&!error) return null;
  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
    <h2 className="text-xl font-bold">Loan acknowledgments</h2>
    {error&&<p role="alert" className="text-red-600 dark:text-red-300">{error}</p>}
    {message&&<p role="status">{message}</p>}
    <div className="flex flex-wrap gap-2">{['Pending','Acknowledged','Disputed','All'].map(state=>
      <button key={state} type="button" className={filter===state?primaryClass:buttonClass} aria-pressed={filter===state} onClick={()=>setFilter(state)}>
        {state} ({rows.filter(r=>state==='All'||r.state===state).length})
      </button>)}</div>
    {loading?<p role="status">Loading acknowledgments…</p>:rows.filter(r=>filter==='All'||r.state===filter).map(row=>
      <article key={row.id} className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
        <h3 className="font-semibold">{row.employee} · {row.reference}</h3>
        <PartySummary info={row.identity} original={row.state!=='Pending'}/>
        <p>Existing loan transfer · Balance as of {row.snapshot.balance_as_of}</p>
        <p>{row.snapshot.reason||row.snapshot.source}</p>
        <p>{row.snapshot.source} · Version {row.version} · {row.state}</p>
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt>Original loan</dt><dd>{peso(row.snapshot.original)}</dd></div>
          <div><dt>Previously paid</dt><dd>{peso(row.snapshot.paid)}</dd></div>
          <div><dt>Uploaded opening balance</dt><dd className="font-bold">{peso(row.snapshot.opening)}</dd></div>
          <div><dt>Scheduled per cutoff</dt><dd>{peso(row.snapshot.installment)}</dd></div>
          <div><dt>First scheduled cutoff</dt><dd>{row.snapshot.first_date}</dd></div>
          <div><dt>Authority reference</dt><dd>{row.snapshot.authority||'—'}</dd></div>
        </dl>
        {row.responded_at&&<p className="text-sm">Responded {new Date(row.responded_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})} · Manila time</p>}
        <LoanFormLink row={row}/>
        {row.note&&<p className="whitespace-pre-wrap">{row.note}</p>}
        {row.own&&row.state==='Pending'&&<div className="space-y-2">
          {row.identity?.canSign===false?<p role="status">Signing is paused for review. You can still report a discrepancy.</p>:<LoanSignature key={row.id+'-'+row.identity?.revision} company={row.identity?.company} employee={row.employee} consent={row.consent_text} disabled={busy} onSign={(signature,name)=>void respond(row,'Acknowledged',signature,name)}/>}
          <label className="block">Discrepancy details<textarea className={inputClass} maxLength={2000} value={notes[row.id]||''} onChange={e=>setNotes({...notes,[row.id]:e.target.value})}/></label>
          <div className="flex flex-wrap gap-2">
            <button className={buttonClass} disabled={busy||(notes[row.id]||'').trim().length<5} onClick={()=>void respond(row,'Disputed')}>Report a discrepancy</button>
          </div>
        </div>}
        {row.can_remind&&row.identity?.canSign!==false&&row.state==='Pending'&&<div className="flex flex-wrap items-center gap-3">
          <button className={buttonClass} disabled={busy||!row.connected} onClick={()=>void remind(row)}>Bump on Telegram</button>
          <span className="text-sm">{row.connected?row.reminder_state?'Last reminder · '+row.reminder_state:'Telegram connected':'Telegram not connected'}</span>
        </div>}
      </article>)}
    {!loading&&!rows.some(r=>filter==='All'||r.state===filter)&&<p>No {filter==='All'?'':filter.toLowerCase()+' '}loan acknowledgments.</p>}
  </section>;
}

export function LoanSignature({consent,disabled,onSign,employee,company}:{employee:string;company?:boolean;consent:string;disabled:boolean;onSign:(signature:string,name:string)=>void}) {
  const pad = useRef<SignaturePadRef>(null);
  const [name,setName] = useState('');
  const [accepted,setAccepted] = useState(false);
  const [error,setError] = useState('');
  function sign() {
    if(!accepted||disabled)return;
    const signature = pad.current?.getSignatureDataUrl();
    if (!signature || pad.current?.isEmpty()) {setError('Please enter your signature.');return;}
    setError('');
    onSign(signature,name.trim());
  }
  return <div className="space-y-3">
    <p>{consent}</p>
    <label className="block">Full name<input className={inputClass} value={name} onChange={e=>setName(e.target.value)}/></label>
    <SignaturePad ref={pad} initialMode={company?'draw':'type'}/>
    {company?<BorrowerDeclaration employee={employee} accepted={accepted} onChange={setAccepted} disabled={disabled}/>:
    <label className="flex gap-2"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/>I have reviewed the existing loan details and agree to sign this acknowledgment.</label>}
    {error&&<p role="alert">{error}</p>}
    <button className={primaryClass} disabled={disabled||!accepted||name.trim().length<3} onClick={sign}>Sign acknowledgment</button>
  </div>;
}
