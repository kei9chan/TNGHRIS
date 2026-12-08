import React, {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {useAuth} from '../../hooks/useAuth';
import {supabase} from '../../services/supabaseClient';
import ServiceReceiptForm from '../../modules/nte/ServiceReceiptForm';
import Button from '../ui/Button';
import {Role} from '../../types';

type ServiceCase = {id:string; employee:string|null; number:string|null; days:number|null};
const dayLabel = (days:number) => days===1?'1 day':days+' days';

function PersonalServiceAction({cases,onRecorded}:{key?:React.Key;cases:ServiceCase[];onRecorded:(c:ServiceCase)=>void}) {
  const [page,setPage]=useState(0);
  const [editing,setEditing]=useState<string|null>(null);
  const pages=Math.ceil(cases.length/5);
  const current=Math.min(page,pages-1);
  const longest=cases[0].days;
  const editorOpen=cases.slice(current*5,current*5+5).some(row=>row.id===editing);
  return <details className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-slate-900 dark:border-amber-700 dark:bg-slate-900 dark:text-slate-100">
    <summary className="cursor-pointer font-semibold">
      <span className="text-amber-800 dark:text-amber-300">Urgent</span> · NTEs awaiting personal service ({cases.length})
      <span className="mt-1 block text-sm font-normal">{longest!=null&&<>Longest wait {dayLabel(longest)} · </>}View cases</span>
    </summary>
    <p className="mt-4 text-sm">After the employee receives the notice in person, record the receipt on their row.</p>
    <ul className="mt-3 divide-y divide-amber-200 dark:divide-slate-700">{cases.slice(current*5,current*5+5).map(c=><li key={c.id} className="py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <Link className="break-words text-sm font-semibold text-violet-800 underline dark:text-violet-300" to={'/feedback/nte/'+c.id+'#nte-receipt'}>
            {c.number||'Open NTE'}{c.employee&&' · '+c.employee}</Link>
          {c.days!=null&&<p className="text-sm">{dayLabel(c.days)} waiting</p>}
        </div>
        {editing!==c.id&&<Button size="sm" disabled={editorOpen} onClick={()=>setEditing(c.id)}>Record personal service</Button>}
      </div>
      {editing===c.id&&<ServiceReceiptForm nteId={c.id} method="personal" onCancel={()=>setEditing(null)}
        onRecorded={()=>{setEditing(null);onRecorded(c);}}/>}
    </li>)}</ul>
    {pages>1&&<div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
      <button type="button" className="min-h-11 underline disabled:opacity-40" disabled={current===0||editorOpen} onClick={()=>setPage(current-1)}>Previous</button>
      <span aria-live="polite">{current*5+1}–{Math.min(current*5+5,cases.length)} of {cases.length}</span>
      <button type="button" className="min-h-11 underline disabled:opacity-40" disabled={current===pages-1||editorOpen} onClick={()=>setPage(current+1)}>Next</button>
    </div>}
  </details>;
}

export function usePersonalServiceAction() {
  const {user}=useAuth();
  const allowed=[user?.role,...(user?.roles||[])].some(r=>r===Role.HRManager||r===Role.HRStaff||r===Role.Admin);
  const owner=allowed?user?.id:null;
  const [result,setResult]=useState<{owner:string;cases:ServiceCase[];error:boolean}|null>(null);
  const [saved,setSaved]=useState<{owner:string;label:string}|null>(null);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    if(!owner)return;
    let active=true,loading=false;
    async function load(){
      if(loading)return;
      loading=true;
      try{
        const {data,error}=await supabase.rpc('get_nte_personal_service_tasks');
        if(error||!Array.isArray(data))throw Error();
        if(active)setResult({owner,cases:data,error:false});
      }catch{if(active)setResult(prev=>({owner,cases:prev?.owner===owner?prev.cases:[],error:true}));}
      finally{loading=false;}
    }
    void load();window.addEventListener('focus',load);
    return ()=>{active=false;window.removeEventListener('focus',load);};
  },[owner,retry]);
  if(!owner||result?.owner!==owner)return null;
  function recorded(c:ServiceCase){
    setResult(prev=>prev?.owner===owner?{...prev,cases:prev.cases.filter(row=>row.id!==c.id)}:prev);
    setSaved({owner,label:[c.number,c.employee].filter(Boolean).join(' · ')||'NTE'});
    setRetry(n=>n+1);
  }
  const confirmation=saved?.owner===owner?saved.label:null;
  if(!result.cases.length&&!result.error&&!confirmation)return null;
  return <div className="space-y-2">
    {confirmation&&<p role="status" className="text-sm text-emerald-800 dark:text-emerald-300">Receipt recorded for {confirmation}. <button type="button" className="underline" onClick={()=>setSaved(null)}>Dismiss</button></p>}
    {result.error&&<p role="alert" className="text-sm">Could not refresh personal service tasks. <button type="button" className="underline" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>}
    {result.cases.length>0&&<PersonalServiceAction key={owner} cases={result.cases} onRecorded={recorded}/>}
  </div>;
}
