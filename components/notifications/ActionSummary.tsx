import React,{useCallback,useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {supabase} from '../../services/supabaseClient';

type Summary={operations_updates?:{path:string;label:string;updated_at:string}[];counts:Record<string,number>;decisions:{id:string}[];requirements:{id:string;category:string;remaining:number}[]};
export default function ActionSummary(){
 const [data,setData]=useState<Summary|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const refresh=useCallback(async()=>{
  setLoading(true);
  try{const {data,error}=await supabase.rpc('telegram_action_summary');if(error)throw error;setData(data);setError('');}
  catch{setError('Could not load your current actions. Please refresh.');}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{void refresh();const onFocus=()=>void refresh();window.addEventListener('focus',onFocus);return()=>window.removeEventListener('focus',onFocus);},[refresh]);
 const counts=data?.counts||{};
 const cards=[
  {count:Math.max(0,(counts.approvals||0)-(data?.decisions.length||0)),label:'Pending approvals',path:'/approvals'},
  {count:counts.tasks,label:'Tasks due today',path:'/operations?view=Tasks'},
  {count:counts.upcoming_tasks,label:'Upcoming tasks',path:'/operations?view=Tasks'},
  {count:counts.overdue_tasks,label:'Overdue tasks',path:'/operations?view=Tasks'},
  {count:counts.escalations,label:'Team items for follow-up',path:'/operations?view=Coverage'},
  {count:counts.evaluations,label:'Pending evaluations',path:'/evaluation/reviews'},
  {count:counts.overdue_evaluations,label:'Overdue evaluations',path:'/evaluation/reviews'},
  ...(data?.decisions||[]).map(d=>({count:1,label:'Confidential HR decision to review',path:`/feedback/nte/${d.id}`})),
  ...(data?.requirements||[]).map(r=>({count:r.remaining,label:r.category==='clearance'?'Clearance requirements':'Onboarding requirements',path:`/employees/onboarding/view/${r.id}`})),
 ].filter(c=>c.count>0);
 return <section id="pending-actions" className="mb-6 rounded-2xl border border-indigo-200 bg-indigo-50 p-4 text-gray-900 dark:border-indigo-800 dark:bg-slate-800 dark:text-white">
  <div className="flex items-center justify-between gap-3"><h3 className="text-lg font-bold">My pending actions</h3><button type="button" disabled={loading} onClick={()=>void refresh()} className="min-h-11 rounded-lg border border-indigo-300 px-3 text-sm disabled:opacity-50">{loading?'Refreshing…':'Refresh'}</button></div>
  <p className="mt-1 text-sm">Current work assigned to you. Counts update as items are completed.</p>
  {error?<p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>:data&&<div className="mt-3 grid gap-2 sm:grid-cols-2">
   {cards.length?cards.map(c=><Link key={c.path+c.label} to={c.path} className="flex min-h-14 items-center gap-3 rounded-xl bg-white p-3 shadow-sm dark:bg-slate-700"><span className="text-xl font-bold text-indigo-700 dark:text-indigo-200">{c.count}</span><span className="text-sm font-medium">{c.label} →</span></Link>):!data.operations_updates?.length&&<p className="text-sm">No pending items in this summary.</p>}
   {!!data.operations_updates?.length&&<details className="rounded-xl bg-white p-3 dark:bg-slate-700 sm:col-span-2"><summary className="cursor-pointer font-semibold">Unread operations updates ({data.operations_updates.length})</summary><ul className="mt-2 space-y-2">{data.operations_updates.map(item=><li key={item.path}><Link className="text-sm underline" to={item.path} onClick={()=>{void supabase.rpc('telegram_read_operations_update',{p_path:item.path,p_seen_until:item.updated_at}).then(({error})=>{if(error)console.warn('Unable to mark the Operations update read');});}}>{item.label}</Link></li>)}</ul></details>}
  </div>}
 </section>;
}
