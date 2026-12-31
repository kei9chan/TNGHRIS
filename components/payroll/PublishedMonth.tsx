import React,{useCallback,useState} from 'react';
import {Link} from 'react-router-dom';
import {changeOffLink,dayLabel,moveScheduleWeek} from '../../services/personalSchedule';
import {Day,Target,firstOfMonth,formatDay,nextMonth,publishedMonth,todayPH,usePublishedRead} from '../../services/unitSchedules';

export const control='min-h-11 rounded-lg border px-3 text-sm font-semibold hover:bg-violet-50 dark:hover:bg-slate-700';
export function DayDetails({day}:{day:Day}){
 return <>
  {day.events.map((event,i)=><p key={i} className="mb-1 rounded bg-amber-100 px-1 font-semibold text-amber-950">{event}</p>)}
  {day.entries.length?day.entries.map((entry,i)=><div key={i} className={entry.kind==='rest'?'rounded bg-emerald-100 px-1 font-bold text-emerald-900':''}>
   {entry.kind==='work' && entry.time?entry.time:entry.name}
   {entry.area && <p className="font-medium">{entry.area}</p>}
  </div>):<span className="opacity-75">Unpublished</span>}
 </>;
}

export default function PublishedMonth({viewer,initialDate,target}:{viewer:string;initialDate:string;target?:Target}){
 const [selected,select]=useState(initialDate);
 const first=firstOfMonth(selected);
 const today=todayPH();
 const unit=target?.unit, employee=target?.employee;
 const {data,failed,retry}=usePublishedRead(useCallback(()=>
  publishedMonth(viewer,first,unit && employee?{unit,employee}:undefined),[viewer,first,unit,employee]));
 const chosen=data?.find(d=>d.date===selected);
 const change=!target && chosen && changeOffLink(chosen,today);
 return <section className="space-y-3">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h2 className="text-lg font-bold">{formatDay(first,{month:'long',year:'numeric'})}</h2>
   <div className="flex gap-1">
    <button className={control} aria-label="Previous month" onClick={()=>select(firstOfMonth(moveScheduleWeek(first,-1)))}>‹ Prev</button>
    <button className={control} onClick={()=>select(today)}>Today</button>
    <button className={control} aria-label="Next month" onClick={()=>select(nextMonth(first))}>Next ›</button>
   </div>
  </div>
  {failed?<div role="alert">Month unavailable. Check your access or connection. <button className={control} onClick={retry}>Retry</button></div>
   :!data?<p role="status">Loading month…</p>:<>
    <div className="grid grid-cols-7 gap-1 text-center">
     {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=><span className="text-xs font-semibold" key={d}>{d}</span>)}
     {data.map((day,i)=>{
      const label=dayLabel(day);
      const rest=label==='Rest day'||label==='Compensatory off';
      const start=day.entries.find(e=>e.kind==='work')?.time.slice(0,5);
      const tag=rest?(label==='Rest day'?'REST':'OFF'):label==='Work'?(start?.includes(':')?start:'Work'):label==='No shift'?'None':'–';
      return <button key={day.date} style={i===0?{gridColumnStart:1+(new Date(first+'T12:00Z').getUTCDay()+6)%7}:undefined}
       aria-label={[formatDay(day.date),label,...day.events].join(', ')} aria-current={today===day.date?'date':undefined}
       aria-pressed={day.date===selected} onClick={()=>select(day.date)}
       className={'min-h-16 rounded-lg border py-1 text-xs font-semibold '+(rest?'border-emerald-400 bg-emerald-100 text-emerald-950 ':'')+(day.date===selected?'ring-2 ring-violet-500':'')}>
       <span className={'block text-sm '+(day.date===today?'underline underline-offset-2':'')}>{Number(day.date.slice(-2))}</span>
       <span className="block text-[10px] sm:text-xs">{tag}</span>
       {!!day.events.length && <span className="block rounded bg-amber-100 text-[10px] text-amber-950">{day.events[0].split(' ')[0].replace('Official','OB').replace('Half-day','½')}</span>}
      </button>;
     })}
    </div>
    <p className="text-xs">Tap a date for details. Times show shift starts in Philippine time. REST = rest day · OFF = compensatory off · None = no shift · – = unpublished.</p>
    {chosen && <div aria-live="polite" className="space-y-1 rounded-xl border p-3 text-sm">
     <h3 className="font-bold">{formatDay(selected)}</h3>
     <DayDetails day={chosen}/>
     {change && <Link className="inline-flex min-h-11 items-center font-semibold underline" to={change}>Change this rest day</Link>}
    </div>}
   </>}
 </section>;
}
