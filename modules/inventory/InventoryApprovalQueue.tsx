import React,{useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {inventoryInbox} from './service';
import {money} from './model';
import type {InventoryInboxReport,InventoryInboxCharge} from './types';

export default function InventoryApprovalQueue({onCountChange}:{key?:React.Key;onCountChange:(count:number)=>void}){
 const [charges,setCharges]=useState<InventoryInboxCharge[]>([]);
 const [rows,setRows]=useState<InventoryInboxReport[]>([]),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 useEffect(()=>{
  let current=true;
  const refresh=()=>{void inventoryInbox().then(data=>{if(current){setRows(data.reports);setCharges(data.charges||[]);onCountChange(data.total);setError('');}}).catch(e=>{if(current){setError(e.message);onCountChange(0);}});};
  refresh();window.addEventListener('focus',refresh);
  return()=>{current=false;window.removeEventListener('focus',refresh);};
 },[attempt,onCountChange]);
 if(error)return <div role="alert" className="rounded-xl border border-amber-200 p-4 text-sm">Inventory approvals could not be loaded. <button className="underline" onClick={()=>setAttempt(n=>n+1)}>Retry inventory queue</button></div>;
 if(!rows.length&&!charges.length)return null;
 return <section className="rounded-xl border border-violet-200 bg-violet-50 p-5 dark:border-violet-800 dark:bg-violet-950/40">
  <h2 className="text-lg font-bold">Inventory reconciliation · assigned reviews</h2>
  <p className="mt-1 text-sm">Jed approves charges first, then Kay and Regine both approve. Finance verifies actual recovery separately.</p>
  {rows.length===100&&<p className="mt-2 text-sm">Showing the oldest 100 pending reviews.</p>}
  <div className="mt-3 space-y-2">{rows.map(r=><Link key={r.id} to={'/operations?view=Inventory%20Recon&reconUnit='+r.unit+'&recon='+r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
   <span><strong>{r.unit_name} · {r.location}</strong><span className="block text-sm text-slate-500">{r.period_start} – {r.period_end} · {['Awaiting HR','Awaiting final approvals'].includes(r.charge_status)?r.charge_status:r.status==='Operations reviewed'?'Manual Finance verification':'Operations review'}</span></span>
   <span className="text-sm font-semibold text-violet-700 dark:text-violet-300">{['Awaiting HR','Awaiting final approvals'].includes(r.charge_status)?money(r.proposed)+' proposed':money(r.confirmed)+' for review'} · Review →</span>
  </Link>)}{charges.map(c=><Link key={c.id} to={'/operations?view=Inventory%20Recon&reconUnit='+c.unit+'&charge='+c.id} className="flex flex-wrap justify-between gap-2 rounded-xl border bg-white p-3 dark:bg-slate-900"><span><strong>{c.employee_name} · {c.record_number}</strong><span className="block text-sm">{c.task}</span></span><span>{money(c.balance)} remaining · Review →</span></Link>)}</div>
 </section>;
}
