import React,{useEffect,useState,useMemo,useContext,createContext} from 'react';
import {supabase} from '../../services/supabaseClient';
import {leaveLabel} from '../../services/scheduleStatuses';
import type {LeaveRequest} from '../../types';

type Balance={person:string;vacation:number|null;sick:number|null;offset_days:number|null;synced:string|null};
type Entry={employee:string;first_day:string;last_day:string;kind:string;begins?:string;finishes?:string;minutes?:number;days?:number};
const day=(value:string)=>new Date(value+'T00:00:00');
const span=(r:Entry)=>r.begins&&r.finishes?' · '+r.begins.slice(0,5)+'–'+r.finishes.slice(0,5):'';
const days=(n:number|null)=>n==null?'Unavailable':Number(n).toLocaleString('en-PH',{maximumFractionDigits:3});

function useRead<T>(key:string,read:()=>PromiseLike<any>,interval:number){
 const [result,set]=useState<{key:string;rows:T[];failed:boolean}>();
 const [attempt,retry]=useState(0);
 useEffect(()=>{
   if(!key)return;
   let active=true,serial=0;
   async function refresh(){
     if(document.hidden)return;
     const seq=++serial;
     try{
       const {data,error}=await read();
       if(error||!Array.isArray(data))throw Error();
       if(active&&seq===serial)set({key,rows:data,failed:false});
     }catch{
       if(active&&seq===serial)set({key,rows:[],failed:true});
     }
   }
   void refresh();
   const timer=window.setInterval(refresh,interval);
   window.addEventListener('focus',refresh);
   document.addEventListener('visibilitychange',refresh);
   return ()=>{active=false;clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
 },[key,attempt,interval]);
 const current=result?.key===key?result:undefined;
 return {rows:current?.rows,failed:current?.failed,retry:()=>retry(n=>n+1)};
}
export function TeamBalances({viewer}:{viewer:string}){
 const [search,filter]=useState('');
 const {rows,failed,retry}=useRead<Balance>(viewer,()=>supabase.rpc('direct_team_leave_balances'),60000);
 if(failed)return <p role="alert">Could not load team balances. <button type="button" className="underline" onClick={retry}>Retry</button></p>;
 if(!rows?.length)return null;
 const matches=rows.filter(r=>r.person.toLowerCase().includes(search.toLowerCase().trim()));
 return <section className="rounded-xl bg-white p-4 shadow-sm dark:bg-slate-800">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <h2 className="font-semibold">Team leave balances ({rows.length})</h2>
    <input aria-label="Find a direct report" className="max-w-full rounded-lg border bg-transparent px-3 py-2 text-sm" placeholder="Find an employee" value={search} onChange={e=>filter(e.target.value)}/>
   </div>
   <p className="my-2 text-xs text-slate-500 dark:text-slate-300">Remaining days for active direct reports. Pending requests have not been deducted.</p>
   <div className="max-h-80 overflow-auto"><table className="w-full text-right text-sm">
    <thead className="sticky top-0 bg-slate-100 dark:bg-slate-900"><tr>{['Employee','Vacation','Sick','Offset','Ledger through'].map(t=><th key={t} className="whitespace-nowrap p-2 first:text-left">{t}</th>)}</tr></thead>
    <tbody>{matches.map((r,i)=><tr key={i} className="border-b border-slate-400/20"><th className="p-2 text-left font-medium">{r.person}</th>
      {[r.vacation,r.sick,r.offset_days].map((n,j)=><td key={j} className="p-2 tabular-nums">{days(n)}</td>)}
      <td className="whitespace-nowrap p-2">{r.synced||'Not synced'}</td></tr>)}</tbody>
   </table>{!matches.length&&<p className="p-3">No matching direct reports.</p>}</div>
 </section>;
}

export const ApprovedContext=createContext(new Map<string,string[]>());
export function ApprovedBadges({employee,date}:{employee:string;date:string}){
 const labels=useContext(ApprovedContext).get(employee+'|'+date);
 return labels?.length?<div className="space-y-1">{labels.map((label,i)=><div key={i} className="rounded bg-indigo-100 px-2 py-1 text-xs font-semibold text-indigo-950 dark:bg-indigo-950 dark:text-indigo-100">Approved · {label}</div>)}</div>:null;
}
export function groupTime(rows:Entry[],week:string){
 const leaves:LeaveRequest[]=[],badges=new Map<string,string[]>();
 for(const r of rows){
   if(r.kind==='Leave'||r.kind==='Offset'){
     const leave={id:r.employee+'|'+r.first_day+'|'+leaves.length,employeeId:r.employee,employeeName:'',
       leaveTypeName:r.kind,leaveTypeId:'',startTime:r.begins||undefined,endTime:r.finishes||undefined,
       startDate:day(r.first_day),endDate:day(r.last_day),durationDays:Number(r.days),status:'Approved',
       reason:'',historyLog:[],approverChain:[]} as LeaveRequest;
     const end=day(week);end.setDate(end.getDate()+6);
     for(let d=day(r.first_day<week?week:r.first_day);d<=end&&d<=day(r.last_day);d.setDate(d.getDate()+1)){
       if(leaves.some(l=>l.employeeId===r.employee&&d>=l.startDate&&d<=l.endDate)){
         const k=r.employee+'|'+[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
         badges.set(k,[...(badges.get(k)||[]),leaveLabel(leave).replace(/^Approved · /,'')]);
       }
     }
     leaves.push(leave);
   }else{
     const amount=r.kind==='OT'&&r.minutes!=null?' · '+Number((r.minutes/60).toFixed(2))+' h':'';
     const end=day(week);end.setDate(end.getDate()+6);
     for(let d=day(r.first_day<week?week:r.first_day);d<=end&&d<=day(r.last_day);d.setDate(d.getDate()+1)){
       const k=r.employee+'|'+[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
       badges.set(k,[...(badges.get(k)||[]),r.kind+amount+span(r)]);
     }
   }
 }
 return {leaves,badges};
}
export function useApprovedTime(viewer:string,scope:string,week:string,refresh:string){
 const {rows,failed,retry}=useRead<Entry>(viewer&&scope?JSON.stringify([viewer,scope,week,refresh]):'',
  ()=>supabase.rpc('builder_approved_time',{p_scope:scope,p_week:week}),30000);
 const grouped=useMemo(()=>groupTime(rows||[],week),[rows,week]);
 return {...grouped,notice:failed?<p role="alert" className="px-4 py-2 text-amber-600">Approved requests unavailable. Check before publishing. <button type="button" className="underline" onClick={retry}>Retry</button></p>:!rows?<p role="status" className="px-4">Checking approved requests…</p>:null};
}
