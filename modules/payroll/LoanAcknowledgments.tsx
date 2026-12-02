import React,{useEffect,useState} from 'react';
import {supabase} from '../../services/supabaseClient';
import {peso} from './debts';
import {buttonClass,inputClass,primaryClass} from '../operations/ui';

type Acknowledgment = {
  id:string; reference:string; employee:string; version:number;
  snapshot:{source:string;original:number;opening:number;paid:number;installment:number;first_date:string;authority:string};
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

  async function respond(row:Acknowledgment,state:string) {
    if (state==='Acknowledged'&&!window.confirm('Confirm that you have reviewed and acknowledge the recorded loan balance of '+peso(row.snapshot.opening)+'?')) return;
    setBusy(true);setError('');setMessage('');
    try {
      const {error} = await supabase.rpc('respond_loan_acknowledgment',{p_id:row.id,p_state:state,p_note:notes[row.id]||''});
      if (error) throw error;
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
        {row.note&&<p className="whitespace-pre-wrap">{row.note}</p>}
        {row.own&&row.state==='Pending'&&<div className="space-y-2">
          <p>Review the recorded balance. Choose Acknowledge balance to confirm these details, or describe a discrepancy for Finance to review.</p>
          <label className="block">Discrepancy details<textarea className={inputClass} maxLength={2000} value={notes[row.id]||''} onChange={e=>setNotes({...notes,[row.id]:e.target.value})}/></label>
          <div className="flex flex-wrap gap-2">
            <button className={primaryClass} disabled={busy} onClick={()=>void respond(row,'Acknowledged')}>Acknowledge balance</button>
            <button className={buttonClass} disabled={busy||(notes[row.id]||'').trim().length<5} onClick={()=>void respond(row,'Disputed')}>Report a discrepancy</button>
          </div>
        </div>}
        {row.can_remind&&row.state==='Pending'&&<div className="flex flex-wrap items-center gap-3">
          <button className={buttonClass} disabled={busy||!row.connected} onClick={()=>void remind(row)}>Bump on Telegram</button>
          <span className="text-sm">{row.connected?row.reminder_state?'Last reminder · '+row.reminder_state:'Telegram connected':'Telegram not connected'}</span>
        </div>}
      </article>)}
    {!loading&&!rows.some(r=>filter==='All'||r.state===filter)&&<p>No {filter==='All'?'':filter.toLowerCase()+' '}loan acknowledgments.</p>}
  </section>;
}
