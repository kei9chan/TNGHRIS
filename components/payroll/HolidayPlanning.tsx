import React,{createContext,useContext,useState,useEffect} from 'react';
import {supabase} from '../../services/supabaseClient';

type Person={employee:string;person:string;detail:string;ready:boolean};
type Plan={event:string;version:number;date:string;title:string;branch:string;unit:string;revision:number;required:number|null;selected:string[];people:Person[]};
const Calendar=createContext<Plan[]>([]);
const button='min-h-10 rounded-lg border border-slate-400/50 px-3 text-sm font-semibold disabled:opacity-50';
export function HolidayDate({date}:{date:string}){
 const plans=useContext(Calendar).filter(p=>p.date===date);
 if(!plans.length)return null;
 const names=Array.from(new Set(plans.map(p=>p.title+' · '+p.branch))).join(', ');
 return <span title={names} className="mt-1 block rounded bg-amber-100 px-1 py-0.5 text-xs font-bold text-amber-950">HOLIDAY</span>;
}
export function DutyTag({employee,date}:{employee:string;date:string}){
 const p=useContext(Calendar).find(x=>x.date===date&&x.selected.includes(employee));
 const staff=p?.people.find(x=>x.employee===employee);
 return staff?<div className="rounded bg-violet-100 px-1 text-xs font-semibold text-violet-950">{staff.ready?'Holiday duty':'Duty · review shift'}</div>:null;
}
const count=(p:Plan,selected:string[])=>p.people.filter(s=>s.ready&&selected.includes(s.employee)).length;
function Editor({plan:p,save,open,busy}:{plan:Plan;save:(v:Plan)=>void;open:(id:string,date:string)=>void;busy:boolean}){
 const [required,set]=useState(p.required==null?'':String(p.required));
 const [ids,pick]=useState(p.selected);
 const active=p.people.filter(s=>ids.includes(s.employee)&&s.detail!=='Unavailable').map(s=>s.employee);
 const n=count(p,active);
 const valid=/^(0|[1-9]\d{0,3})$/.test(required)&&Number(required)<=5000&&(Number(required)>0||active.length===0);
 const past=p.date<new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 return <details className="rounded-lg border border-amber-500/40 p-3">
  <summary className="cursor-pointer font-semibold">{p.date} · {p.title} · {p.branch} · {past?'Past holiday':p.required==null?p.people.filter(x=>x.ready).length+' working':count(p,p.selected)+' / '+p.required+' covered'}</summary>
  {past&&<p className="mt-2">Past holiday · Read only</p>}
  <fieldset disabled={busy||past} className="mt-3 min-w-0 space-y-3">
   <p>Plan for your direct reports at this branch. Saving does not assign, remove or publish shifts. Unselected employees keep their current schedule.</p>
   <button type="button" className={button} onClick={()=>{
    const working=p.people.filter(person=>person.ready).map(person=>person.employee);
    pick(working);if(!required)set(String(working.length));
   }}>Use published shifts ({p.people.filter(person=>person.ready).length})</button>
   <label className="block">People required <input type="number" min="0" max="5000" step="1" placeholder="Set target" className="w-32 rounded border bg-transparent p-2" value={required} onChange={e=>set(e.target.value)}/></label>
   <p aria-live="polite" className="font-semibold">{active.length} selected · {n} with published shifts · {valid?Math.max(0,Number(required)-n)+' still needed':'Enter a target. Use 0 only if nobody is needed.'}</p>
   {ids.length!==active.length&&<p role="alert">Unavailable or reassigned staff are excluded. Review your selections before saving.</p>}
   <div className="max-h-72 overflow-y-auto">{p.people.map(s=><div key={s.employee} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-400/30 py-2">
    <label className="flex items-center gap-2"><input type="checkbox" disabled={s.detail==='Unavailable'} checked={active.includes(s.employee)} onChange={e=>pick(e.target.checked?[...active,s.employee]:active.filter(x=>x!==s.employee))}/>
     <span>{s.person}<small className="block">{s.detail}</small></span></label>
    {s.detail!=='Unavailable'&&<button type="button" className={button} onClick={()=>open(s.employee,p.date)}>Edit shift</button>}
   </div>)}</div>
   <button type="button" className={button+' bg-violet-700 text-white'} disabled={!valid} onClick={()=>save({...p,required:Number(required),selected:active})}>Save duty plan</button>
  </fieldset>
 </details>;
}
export function HolidayPlanning({scope,week,open,children}:{scope:string;week:string;open:(id:string,date:string)=>void;children:React.ReactNode}){
 const [plans,set]=useState<Plan[]>([]),[busy,lock]=useState(false),[message,notify]=useState('');
 const seq=React.useRef(0),writing=React.useRef(false);
 async function load(plan?:Plan){
  if(writing.current||!scope)return;
  const id=++seq.current;
  if(plan){writing.current=true;lock(true);}
  try{
   const {data,error}=await supabase.rpc('holiday_builder_week',{p_scope:scope,p_week:week,p_save:plan?{event:plan.event,version:plan.version,unit:plan.unit,required:plan.required,selected:plan.selected,revision:plan.revision}:null});
   if(error||!Array.isArray(data))throw Error(error?.message||'Check schedule access.');
   if(id===seq.current){set(data);notify(plan?'Duty plan saved. Publish any shift changes separately.':'');}
  }catch(e){if(id===seq.current)notify((plan?'Could not save. ':'Holiday data may be incomplete. ')+(e as Error).message);}
  finally{if(plan){writing.current=false;lock(false);}}
 }
 useEffect(()=>{
  const update=()=>{if(!document.hidden)void load()};
  update();window.addEventListener('focus',update);const timer=setInterval(update,60000);
  return()=>{seq.current++;clearInterval(timer);window.removeEventListener('focus',update)};
 },[]);
 const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 const upcoming=plans.filter(p=>p.date>=today);
 const gaps=upcoming.filter(p=>p.people.length&&p.required!==null&&count(p,p.selected)<p.required);
 const dates=[...new Set(plans.map(p=>p.date))].sort();
 const [selected,choose]=useState('');
 const day=dates.includes(selected)?selected:(gaps[0]?.date||upcoming[0]?.date||dates[0]);
 return <Calendar.Provider value={plans}>
  {message&&<p className="px-4 py-2 text-sm" role="status">{message} <button type="button" className="underline" onClick={()=>void load()}>Refresh</button></p>}
  {!!plans.length&&<details className="mx-4 mb-3 space-y-2 rounded-xl border border-amber-500/50 p-3 text-sm">
   <summary className="cursor-pointer font-semibold">Holiday staffing · {dates.length} {dates.length===1?'date':'dates'} · {gaps.length?<span className="text-amber-800 dark:text-amber-300">{gaps.length} below target</span>:'Optional planning'}</summary>
   <p>Published shifts already show who is working. Only set a target if you need a separate duty list.</p>
   <div className="flex flex-wrap gap-2">{dates.map(d=><button type="button" key={d} aria-pressed={day===d} className={button+' aria-pressed:bg-violet-700 aria-pressed:text-white'} onClick={()=>choose(d)}>{d}{gaps.some(g=>g.date===d)?' · Short':''}</button>)}</div>
   {plans.filter(p=>p.date===day).map(p=>p.people.length?<Editor key={[p.event,p.version,p.unit,p.revision].join(':')} plan={p} save={v=>void load(v)} open={open} busy={busy}/>:<p key={p.event+p.unit}>{p.title} · {p.branch}</p>)}
   <button type="button" className="underline" onClick={()=>void load()}>Refresh coverage</button>
  </details>}
  {children}
 </Calendar.Provider>;
}

export function useHolidayPlans(){return useContext(Calendar)}
