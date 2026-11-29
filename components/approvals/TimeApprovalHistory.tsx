import React, {useEffect, useState} from 'react';
import {supabase} from '../../services/supabaseClient';

const empty = {search:'',kind:'all',from:'',to:''};
const size=25;
type Row={kind:string;reference:string;employee:string;work_date:string;through_date:string;start_time:string|null;end_time:string|null;status:string;minutes:number|null};
const field='rounded border border-slate-400 bg-white px-3 py-2 text-slate-900 dark:bg-slate-800 dark:text-white';
export default function TimeApprovalHistory(){
  const [open,setOpen]=useState(false),[draft,setDraft]=useState(empty),[query,setQuery]=useState(empty);
  const [page,setPage]=useState(0),[rows,setRows]=useState<Row[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    if(!open)return;
    let active=true;
    setLoading(true);setRows([]);setError('');
    const load=async()=>{
      try{
        const {data,error}=await supabase.rpc('approved_time_request_history',{p_search:query.search.trim(),p_kind:query.kind,p_from:query.from||null,p_to:query.to||null,p_offset:page*size});
        if(error)throw error;
        if(active)setRows(data||[]);
      }catch{if(active)setError('Approval history could not be loaded. Choose Search to try again.');}
      finally{if(active)setLoading(false);}
    };
    void load();return()=>{active=false};
  },[open,query,page]);
  return <section className="rounded-xl border bg-white p-4 dark:border-slate-600 dark:bg-slate-800">
    <button type="button" className="min-h-11 font-semibold text-indigo-700 dark:text-indigo-300" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'Hide':'View'} OT and leave approval history</button>
    {open && <div><p className="mb-3 text-sm">Find previously approved requests and manager reviews in your authorized scope. Dates refer to the day worked or taken as leave.</p>
      <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();setPage(0);setQuery({...draft});}}>
        <label>Employee or reference<input className={'block '+field} type="search" value={draft.search} onChange={e=>setDraft({...draft,search:e.target.value})}/></label>
        <label>Request type<select className={'block '+field} value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value})}><option value="all">OT and leave</option><option value="ot">OT only</option><option value="leave">Leave only</option></select></label>
        <label>From<input className={'block '+field} type="date" max={draft.to||undefined} value={draft.from} onChange={e=>setDraft({...draft,from:e.target.value})}/></label>
        <label>To<input className={'block '+field} type="date" min={draft.from||undefined} value={draft.to} onChange={e=>setDraft({...draft,to:e.target.value})}/></label>
        <button className="min-h-11 rounded bg-indigo-700 px-4 text-white">Search</button>
      </form>
      {loading?<p role="status">Loading history…</p>:error?<p role="alert">{error}</p>:rows.length?<ul className="mt-3 divide-y">{rows.slice(0,size).map(r=><li className="py-2" key={r.kind+r.reference}><b>{r.employee} · {r.kind}</b> · {r.status}<br/>{r.work_date}{r.through_date!==r.work_date?' to '+r.through_date:''}{r.start_time&&r.end_time?' · '+r.start_time.slice(0,5)+'–'+r.end_time.slice(0,5):''}{r.minutes!=null?' · '+r.minutes+' min':''} · {r.kind.toUpperCase()}-{r.reference.slice(0,8).toUpperCase()}</li>)}</ul>:<p>No matching approvals in your scope.</p>}
      {(page>0||rows.length>size)&&<div className="mt-2 flex items-center gap-4"><button className="underline" disabled={!page||loading} onClick={()=>setPage(page-1)}>Previous</button>Page {page+1}<button className="underline" disabled={loading||rows.length<=size} onClick={()=>setPage(page+1)}>Next</button></div>}
    </div>}
  </section>;
}
