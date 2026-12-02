import React, {useEffect, useState} from 'react';
import {supabase} from '../../services/supabaseClient';
import {buttonClass, inputClass} from '../operations/ui';
import {manilaDate} from './model';
import type {InventoryWorkspace} from './types';

type Slot = {start:string; due:string; completed:boolean; verified:boolean};
type Target = {id:string; name:string; cadence:string; manage:boolean; slots:Slot[]};
const cadences = ['Weekly','Twice monthly','Monthly','Unscheduled'];

export default function MonthlyTargets({unit,month,workspace}: {
  unit:string; month:string; workspace:InventoryWorkspace;
}) {
  const [rows,setRows] = useState<Target[]>([]);
  const [revision,setRevision] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [loading,setLoading] = useState(true);
  const [edits,setEdits] = useState<Record<string,string>>({});
  const today = manilaDate();
  const first = month+'-01';
  const monthLabel = new Date(first+'T12:00:00Z').toLocaleDateString('en-PH',{month:'long',year:'numeric',timeZone:'Asia/Manila'});

  useEffect(()=>{
    let current = true;
    setLoading(true);
    setError('');
    supabase.rpc('inventory_recon_monthly_targets',{p_month:first,p_unit:unit||null})
      .then(({data,error})=>{
        if (!current) return;
        setLoading(false);
        setRows(error ? [] : data as Target[]);
        if (error) setError(error.message);
      });
    return ()=>{current=false;};
  },[first,unit,workspace,revision]);

  async function save(row:Target) {
    setBusy(true);
    setError('');
    try {
      const {error} = await supabase.rpc('inventory_recon_set_cadence',{
        p_unit:row.id,p_month:first,p_cadence:edits[row.id]
      });
      if (error) throw error;
      setEdits(previous=>({...previous,[row.id]:''}));
      setRevision(value=>value+1);
    } catch (e) {setError((e as Error).message);}
    finally {setBusy(false);}
  }

  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900">
    <h3 className="font-bold">Monthly recon targets · {monthLabel}</h3>
    <p className="text-sm text-slate-600 dark:text-slate-300">Full month containing the period end date. A submitted report counts once for its count period. Weekly periods end Sunday. Twice-monthly periods end on the 15th and the last day.</p>
    {error&&<p role="alert">{error}</p>}
    {loading?<p role="status">Loading monthly targets…</p>:rows.length===0?<p>{error?'Monthly targets unavailable.':'Unit-wide targets are available to inventory oversight roles.'}</p>:
    <div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm">
      <thead><tr>{['Business unit','Frequency','Accomplished / expected','Finance verified','Overdue','Count periods'].map(title=><th key={title} className="p-2">{title}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.id} className="border-t align-top dark:border-slate-700">
        <th scope="row" className="p-2">{row.name}</th>
        <td className="p-2">{row.manage&&month>=today.slice(0,7)?<>
          <select aria-label={'Recon frequency for '+row.name} className={inputClass} disabled={busy}
            value={edits[row.id]||row.cadence} onChange={e=>setEdits({...edits,[row.id]:e.target.value})}>
            {cadences.map(value=><option key={value}>{value}</option>)}</select>
          {edits[row.id]&&edits[row.id]!==row.cadence&&<button className={buttonClass} disabled={busy} onClick={()=>void save(row)}>Save from {monthLabel}</button>}
        </>:row.cadence}</td>
        <td className="p-2">{row.slots.length?row.slots.filter(s=>s.completed).length+' / '+row.slots.length:'—'}</td>
        <td className="p-2">{row.slots.filter(s=>s.verified).length}</td>
        <td className="p-2">{row.slots.filter(s=>!s.completed&&s.due<today).length}</td>
        <td className="p-2">{row.slots.length>0&&<details><summary className="cursor-pointer">View periods</summary>
          {row.slots.map(s=><p key={s.due} className="mt-2">{s.start} – {s.due} · {s.verified?'Finance verified':s.completed?'Submitted':s.due<today?'Overdue':'Upcoming / open'}</p>)}
        </details>}</td>
      </tr>)}</tbody></table></div>}
  </section>;
}
