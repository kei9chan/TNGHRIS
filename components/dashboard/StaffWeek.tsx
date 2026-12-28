import React,{useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {supabase} from '../../services/supabaseClient';
import {getScheduleWeek} from '../../services/schedulePublicationService';
import {currentScheduleWeek,moveScheduleWeek,personalScheduleDays} from '../../services/personalSchedule';

type Holiday={date:string;title:string;kind:string;scope:string};
const format=(s:string)=>new Date(s+'T12:00:00Z').toLocaleDateString('en-PH',{timeZone:'Asia/Manila',weekday:'short',month:'short',day:'numeric',year:'numeric'});
const btn='min-h-10 rounded-lg border border-slate-400/50 px-3 text-sm font-semibold';
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function StaffWeek({viewer}:{viewer:string}){
 const [selected,choose]=useState(''),[refresh,retry]=useState(0);
 const week=selected||currentScheduleWeek(),now=today(),key=viewer+week+now;
 const [schedule,setSchedule]=useState<{key:string;days:(ReturnType<typeof personalScheduleDays>[number]|null)[];failed:boolean}>();
 const [calendar,setCalendar]=useState<{key:string;entries:Holiday[];failed:boolean}>();
 useEffect(()=>{
  let active=true;
  void Promise.all([0,7,14,21].map(async offset=>{
   const start=moveScheduleWeek(week,offset);
   try{
    const rows=await getScheduleWeek([viewer],start);
    return personalScheduleDays(rows.find(r=>r.employeeId===viewer)||null,start);
   }catch{return Array<null>(7).fill(null);}
  })).then(parts=>{
   const days=parts.flat();
   if(active)setSchedule({key,days,failed:days.includes(null)});
  });
  async function dates(){
   try{
    const {data,error}=await supabase.rpc('staff_calendar_dates',{p_start:week});
    if(error||!Array.isArray(data))throw Error();
    if(active)setCalendar({key,entries:data,failed:false});
   }catch{if(active)setCalendar({key,entries:[],failed:true});}
  }
  void dates();return()=>{active=false};
 },[key,refresh]);
 useEffect(()=>{
  const update=()=>{if(!document.hidden)retry(n=>n+1)};
  const timer=setInterval(update,300000);
  window.addEventListener('focus',update);
  return()=>{clearInterval(timer);window.removeEventListener('focus',update)};
 },[]);
 const shifts=schedule?.key===key?schedule:null,events=calendar?.key===key?calendar:null;
 const [picked,pick]=useState('');
 const last=moveScheduleWeek(week,27);
 const inside=(s:string)=>s>=week&&s<=last;
 const focus=inside(picked)?picked:inside(now)?now:week;
 const details=(date:string,i:number)=>{
  const entries=shifts?.days[i]?.entries;
  return <span className="block w-full space-y-1 break-words">
   {events?.entries.filter(h=>h.date===date).map((h,j)=><span key={j} className="block rounded bg-amber-100 p-1 text-xs font-semibold text-amber-950">HOLIDAY · {h.title} · {h.kind}</span>)}
   {!shifts?'Loading…':!shifts.days[i]?'Unavailable':entries?.length?entries.map((e,j)=><span key={j} className="block">{e.name}<span className="block text-xs">{e.time}</span></span>):<span className="text-xs opacity-75">No published shift</span>}
  </span>;
 };
 const upcoming=events?.entries.filter(e=>e.date>=now&&inside(e.date)).slice(0,3)||[];
 return <section className="my-4 space-y-3 rounded-xl bg-white p-4 shadow-sm dark:bg-slate-800">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h2 className="text-lg font-bold">My schedule & holidays</h2>
   <Link className="text-sm font-semibold text-violet-700 underline dark:text-violet-300" to="/payroll/my-schedule">My published schedule →</Link>
  </div>
  <div className="flex flex-wrap items-center justify-between gap-2">
   <strong className="text-sm">{format(week)} – {format(last)}</strong>
   <div className="flex gap-1"><button className={btn} onClick={()=>choose(moveScheduleWeek(week,-28))}>Previous</button>
    <button className={btn} onClick={()=>{choose('');pick('')}}>Today</button><button className={btn} onClick={()=>choose(moveScheduleWeek(week,28))}>Next</button></div>
  </div>
  {upcoming.length>0&&<div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
    <strong>Upcoming holidays</strong>{upcoming.map((h,i)=><p key={i}>{format(h.date)} · {h.title} · {h.kind}</p>)}
    <p className="mt-1 text-xs">Follow your published shift, including on holidays.</p>
  </div>}
  {(shifts?.failed||events?.failed)&&<p role="alert">{shifts?.failed?'Some weeks are unavailable. ':''}{events?.failed?'Holidays unavailable. ':''}<button className="underline" onClick={()=>retry(n=>n+1)}>Retry</button></p>}
  <div className="grid grid-cols-7 gap-1 lg:gap-2">
   {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=><span key={d} className="text-center text-xs font-semibold">{d}</span>)}
   {Array.from({length:28},(_,i)=>{
    const date=moveScheduleWeek(week,i),holiday=events?.entries.some(h=>h.date===date);
    const caption=new Date(date+'T12:00:00Z').toLocaleDateString('en-PH',{month:'short',day:'numeric',timeZone:'Asia/Manila'});
    return <button type="button" key={date} data-date={date} aria-label={format(date)+(holiday?' holiday':'')} aria-pressed={focus===date}
     onClick={()=>pick(date)} className={'flex min-h-14 min-w-0 flex-col items-center rounded-lg border p-1 text-xs lg:min-h-28 lg:items-start lg:p-2 lg:text-left '+(holiday?'bg-amber-400/10 border-amber-500':date===now?'bg-violet-500/10 border-violet-500':'border-slate-400/30')+(focus===date?' ring-2 ring-violet-500':'')}>
     <strong className={date===now?'text-violet-600 dark:text-violet-300':''}>{i===0||date.endsWith('-01')?caption:Number(date.slice(-2))}</strong>
     <span className="lg:hidden">{holiday&&<span className="block text-amber-600 dark:text-amber-300">★</span>}{!shifts?'…':!shifts.days[i]?'?':shifts.days[i]?.entries.length?'●':'–'}</span>
     <span className="mt-1 hidden w-full lg:block">{details(date,i)}</span>
    </button>
   })}
  </div>
  <p className="text-xs lg:hidden">★ Holiday · ● Published schedule · Tap a date for details</p>
  <div className="rounded-lg bg-violet-500/10 p-3 text-sm" aria-live="polite">
   <strong>{focus===now?'Today · ':''}{format(focus)}</strong>
   {details(focus,Array.from({length:28},(_,i)=>moveScheduleWeek(week,i)).indexOf(focus))}
  </div>
 </section>;
}
