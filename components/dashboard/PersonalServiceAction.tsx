import React, {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {useAuth} from '../../hooks/useAuth';
import {supabase} from '../../services/supabaseClient';
import {Role} from '../../types';

type ServiceCase = {id:string; employee:string|null; number:string|null; days:number|null};
const dayLabel = (days:number) => days===1?'1 day':days+' days';

function PersonalServiceAction({cases}:{key?:React.Key;cases:ServiceCase[]}) {
  const [page,setPage]=useState(0);
  const pages=Math.ceil(cases.length/5);
  const current=Math.min(page,pages-1);
  const longest=cases[0].days;
  return <details className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-slate-900 dark:border-amber-700 dark:bg-slate-900 dark:text-slate-100">
    <summary className="cursor-pointer font-semibold">
      <span className="text-amber-800 dark:text-amber-300">Urgent</span> · NTEs awaiting personal service ({cases.length})
      <span className="mt-1 block text-sm font-normal">{longest!=null&&<>Longest wait {dayLabel(longest)} · </>}View cases</span>
    </summary>
    <p className="mt-4 text-sm">Serve the employee, then open the NTE and select <strong>Record personal service</strong> to enter the receipt time and proof.</p>
    <ul className="mt-3 divide-y divide-amber-200 dark:divide-slate-700">{cases.slice(current*5,current*5+5).map(c=><li key={c.id}>
      <Link className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-2 text-sm" to={'/feedback/nte/'+c.id+'#nte-receipt'}>
        <span className="break-words font-semibold text-violet-800 underline dark:text-violet-300">{c.number||'Open NTE'}{c.employee&&' · '+c.employee}</span>
        {c.days!=null&&<span>{dayLabel(c.days)} waiting</span>}
      </Link></li>)}</ul>
    {pages>1&&<div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
      <button type="button" className="min-h-11 underline disabled:opacity-40" disabled={current===0} onClick={()=>setPage(current-1)}>Previous</button>
      <span aria-live="polite">{current*5+1}–{Math.min(current*5+5,cases.length)} of {cases.length}</span>
      <button type="button" className="min-h-11 underline disabled:opacity-40" disabled={current===pages-1} onClick={()=>setPage(current+1)}>Next</button>
    </div>}
  </details>;
}

export function usePersonalServiceAction() {
  const {user}=useAuth();
  const allowed=[user?.role,...(user?.roles||[])].some(r=>r===Role.HRManager||r===Role.HRStaff||r===Role.Admin);
  const owner=allowed?user?.id:null;
  const [result,setResult]=useState<{owner:string;cases:ServiceCase[];error:boolean}|null>(null);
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
      }catch{if(active)setResult({owner,cases:[],error:true});}
      finally{loading=false;}
    }
    void load();window.addEventListener('focus',load);
    return ()=>{active=false;window.removeEventListener('focus',load);};
  },[owner,retry]);
  if(!owner||result?.owner!==owner)return null;
  if(result.error)return <p role="alert" className="text-sm">Personal service tasks could not load. <button type="button" className="underline" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>;
  return result.cases.length?<PersonalServiceAction key={owner} cases={result.cases}/>:null;
}
