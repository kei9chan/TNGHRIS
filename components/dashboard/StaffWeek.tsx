import React,{useCallback,useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {employeeHelpRead} from '../../services/employeeHelpRead';
import {myPublishedWeeks,useScheduleRefresh} from '../../services/myPublishedWeeks';
import {dayLabel,changeOffLink,currentScheduleWeek,moveScheduleWeek,personalScheduleDays} from '../../services/personalSchedule';

type Holiday={date:string;title:string;kind:string;scope:string};
const format=(s:string)=>new Date(s+'T12:00:00Z').toLocaleDateString('en-PH',{timeZone:'Asia/Manila',weekday:'short',month:'short',day:'numeric',year:'numeric'});
const btn='min-h-10 rounded-lg border border-slate-400/50 px-3 text-sm font-semibold';
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function StaffWeek({viewer,showUnit}:{viewer:string;showUnit?:boolean}){
 const [selected,choose]=useState(''),[refresh,retry]=useState(0);
 const week=selected||currentScheduleWeek(),now=today(),key=viewer+week+now;
 const [schedule,setSchedule]=useState<{key:string;days:(ReturnType<typeof personalScheduleDays>[number]|null)[];failed:boolean}>();
 const [calendar,setCalendar]=useState<{key:string;entries:Holiday[];failed:boolean}>();
 useEffect(()=>{
  let active=true;
  void myPublishedWeeks(viewer,week,4).then(rows=>{
   const days=[0,7,14,21].flatMap(offset=>{
    const start=moveScheduleWeek(week,offset);
    return personalScheduleDays(rows.find(r=>r.week===start)||null,start);
   });
   if(active)setSchedule({key,days,failed:false});
  }).catch(()=>{if(active)setSchedule({key,days:Array(28).fill(null),failed:true})});
  async function dates(){
   try{
    const data=await employeeHelpRead<Holiday[]>('staff_calendar_dates',{p_start:week});
    if(!Array.isArray(data))throw Error();
    if(active)setCalendar({key,entries:data,failed:false});
   }catch{if(active)setCalendar({key,entries:[],failed:true});}
  }
  void dates();return()=>{active=false};
 },[key,refresh]);
 useScheduleRefresh(useCallback(()=>retry(n=>n+1),[]));
 const shifts=schedule?.key===key?schedule:null,events=calendar?.key===key?calendar:null;
 const [picked,pick]=useState('');
 const last=moveScheduleWeek(week,27);
 const inside=(s:string)=>s>=week&&s<=last;
 const focus=inside(picked)?picked:inside(now)?now:week;
 const selectedDay=shifts?.days.find(d=>d?.date===focus);
 const change=selectedDay&&changeOffLink(selectedDay,now);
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
   {showUnit&&<Link className="rounded-lg border px-4 py-3 font-semibold text-violet-700 dark:text-violet-300" to="/payroll/unit-schedules">Unit schedules · View only</Link>}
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
  {(shifts?.failed||events?.failed)&&<p role="alert">{shifts?.failed?'Schedule unavailable. ':''}{events?.failed?'Holidays unavailable. ':''}<button className="underline" onClick={()=>retry(n=>n+1)}>Retry</button></p>}
  <div className="grid grid-cols-7 gap-1 lg:gap-2">
   {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=><span key={d} className="text-center text-xs font-semibold">{d}</span>)}
   {Array.from({length:28},(_,i)=>{
    const date=moveScheduleWeek(week,i),holiday=events?.entries.some(h=>h.date===date);
    const caption=new Date(date+'T12:00:00Z').toLocaleDateString('en-PH',{month:'short',day:'numeric',timeZone:'Asia/Manila'});
    const label=dayLabel(shifts?.days[i]);
    const rest=label==='Rest day'||label==='Compensatory off';
    return <button type="button" key={date} data-date={date} aria-label={format(date)+', '+label+(holiday?' holiday':'')} aria-pressed={focus===date}
     onClick={()=>pick(date)} className={'flex min-h-14 min-w-0 flex-col items-center rounded-lg border px-0.5 py-1 text-xs lg:min-h-28 lg:items-start lg:p-2 lg:text-left '+(rest?'bg-emerald-50 text-emerald-900 border-emerald-400 dark:bg-emerald-950 dark:text-emerald-100':holiday?'bg-amber-400/10 border-amber-500':date===now?'bg-violet-500/10 border-violet-500':'border-slate-400/30')+(focus===date?' ring-2 ring-violet-500':'')}>
     <strong className={date===now?'text-violet-600 dark:text-violet-300':''}>{i===0||date.endsWith('-01')?caption:Number(date.slice(-2))}</strong>
     <span aria-hidden="true" className="mt-1 flex flex-col items-center text-[10px] font-bold leading-tight lg:hidden">
      {holiday&&<span className="text-xs text-amber-700 dark:text-amber-300">★</span>}
      {rest?<><svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 18v2m18-2v2M3 12h18v6H3zM5 12V6h14v6M8 12V9h8v3"/></svg>
       {label==='Rest day'?'REST':'OFF'}</>:label==='Work'?'Work':label==='Loading'?'…':label==='Unavailable'?'?':label==='No shift'?'None':'–'}
     </span>
     <span className="mt-1 hidden w-full lg:block">{details(date,i)}</span>
    </button>
   })}
  </div>
  <p className="text-xs lg:hidden">REST = Rest day · OFF = Compensatory off · ★ Holiday · None = No shift · – Unpublished. Tap a date for details.</p>
  <div className="rounded-lg bg-violet-500/10 p-3 text-sm" aria-live="polite">
   <strong>{focus===now?'Today · ':''}{format(focus)}</strong>
   {details(focus,Array.from({length:28},(_,i)=>moveScheduleWeek(week,i)).indexOf(focus))}
   {change&&<Link className="mt-2 inline-flex min-h-11 items-center rounded-lg bg-violet-700 px-4 font-semibold text-white" to={change}>Change this rest day</Link>}
  </div>
 </section>;
}
