import React,{useCallback,useEffect,useState} from 'react';
import {supabase} from '../services/supabaseClient';
const when=(value:string)=>new Date(value).toLocaleString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
export default function Stock86({unit}:{unit:string}){
 const [groups,setGroups]=useState<any[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const load=useCallback(async()=>{setLoading(true);const {data,error}=await supabase.rpc('stock86_workspace',{p_unit:unit||null});if(error)setError(error.message);else {setGroups(data.groups||[]);setError('');}setLoading(false);},[unit]);
 useEffect(()=>{void load();},[load]);
 const toggle=async(g:any)=>{setLoading(true);const {error}=await supabase.rpc('stock86_set_enabled',{p_chat:g.chat_id,p_enabled:!g.enabled});if(error){setError(error.message);setLoading(false);}else await load();};
 return <section className="space-y-5 p-4">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-2xl font-bold">86 reports & availability</h2><p className="text-sm">8 AM and 6 PM · 30-minute grace · Philippine time</p></div><button className="min-h-11 rounded-lg border px-4" disabled={loading} onClick={()=>void load()}>{loading?'Loading…':'Refresh reports'}</button></div>
  <div className="rounded-xl border border-teal-300 bg-teal-50 p-4 text-teal-950 dark:bg-teal-950 dark:text-teal-100"><p className="font-semibold">Report every period, including when all items are available.</p><p className="mt-2 text-sm">Five separate AM/PM reports containing an 86 within 14 calendar days create an incident review for HR verification and NTE preparation. Missing reports are tracked separately. HR confirms the responsible employee and the NTE follows the existing approval process before issuance.</p></div>
  {error&&<p role="alert" className="text-red-600">{error}</p>}
  {!loading&&!error&&!groups.length&&<div className="rounded-xl border p-4"><p>No reporting group is linked to this workspace yet.</p><p className="mt-2">In the Inflatable operations Telegram group, an authorized manager or BOD with a connected personal HRIS account should send:</p><code className="mt-3 block break-all rounded bg-gray-100 p-3 text-gray-900">/setup86@TNGHRIS_BOT balay</code></div>}
  {groups.map(g=><div key={g.chat_id} className="space-y-4 rounded-xl border p-4">
   <div><h3 className="text-xl font-bold">{g.venue}</h3><p>{g.title} · {g.enabled?'Monitoring active':'Paused'}</p>{g.can_manage&&<button className="mt-2 min-h-11 rounded-lg border px-3 text-sm" disabled={loading} onClick={()=>void toggle(g)}>{g.enabled?'Pause monitoring':'Resume monitoring'}</button>}</div>
   <div className="grid gap-3 sm:grid-cols-3"><div className={`rounded-lg p-3 ${g.reports_14d>=5?'bg-red-100 text-red-900':'bg-amber-100 text-amber-900'}`}><strong className="text-2xl">{g.reports_14d}/5</strong><p>Periods with an 86 in 14 days</p></div><div className="rounded-lg bg-orange-100 p-3 text-orange-900"><strong className="text-2xl">{g.open_items.length}</strong><p>Awaiting availability confirmation</p></div><div className="rounded-lg bg-slate-100 p-3 text-slate-900"><strong className="text-2xl">{g.incident_reviews}</strong><p>Incident reviews created for HR</p></div></div>
   <h4 className="font-bold">Open items</h4>
   {g.open_items.length?g.open_items.map((i:any)=><div key={i.id} className={`rounded-lg border p-3 ${Date.parse(i.eta)<Date.now()?'border-red-300 bg-red-50 text-red-950':''}`}><strong>#{i.id} {i.name}</strong><p className="text-sm">{i.reason}</p><p className="mt-1 text-sm">Expected: {when(i.eta)} {Date.parse(i.eta)<Date.now()?'· ETA overdue':''}</p></div>):<p>No open items recorded.</p>}
   <h4 className="font-bold">Reporting compliance</h4>
   <div className="grid gap-2 sm:grid-cols-2">{g.periods.map((p:any)=><div key={p.date+p.slot} className={`rounded-lg border p-3 text-sm ${p.status==='Missing'?'border-red-300 bg-red-50 text-red-950':p.status==='Late'?'border-amber-300 bg-amber-50 text-amber-950':''}`}><strong>{p.date} {p.slot}</strong> · {p.status}</div>)}</div>
   <h4 className="font-bold">Recent reports</h4>
   {g.reports.map((r:any)=><details key={r.id} className="rounded-lg border p-3"><summary className="cursor-pointer font-semibold">{r.work_date} {r.slot} · {r.has_86?'🔴 86 reported':'🟢 All available'} · {r.on_time?'On time':'🟠 Late'}</summary><p className="mt-2 text-sm">{r.reporter} · Submitted {when(r.submitted_at)}</p>{r.items.map((i:any)=><div key={i.id} className="mt-2 border-t pt-2 text-sm"><strong>#{i.id} {i.name}</strong><p>Reason: {i.reason}</p><p>ETA: {when(i.eta)}</p>{i.available_at&&<p className="text-green-700 dark:text-green-300">Available {when(i.available_at)} · {i.resolution}</p>}</div>)}</details>)}
  </div>)}
 </section>;
}
