import {Link} from 'react-router-dom';
import React, {useCallback,useEffect, useState} from 'react';
import {isUnitManager} from '../../services/unitSchedules';
import PublishedMonth,{control} from '../../components/payroll/PublishedMonth';
import {useAuth} from '../../hooks/useAuth';
import {myPublishedWeeks,useScheduleRefresh} from '../../services/myPublishedWeeks';
import {PublishedWeek,changeOffLink,personalScheduleDays, currentScheduleWeek, moveScheduleWeek, publishedScheduleForDisplay} from '../../services/personalSchedule';

export default function MySchedule() {
 const {user}=useAuth();
 const [month,setMonth]=useState(false);
 const [chosenWeek,setChosenWeek]=useState<string|null>(null);
 const [displayWeek,setDisplayWeek]=useState(currentScheduleWeek);
 const [row,setRow]=useState<Pick<PublishedWeek,'employeeId'|'activeVersion'|'before'>|null>(null);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');
 const [retry,setRetry]=useState(0);
 useScheduleRefresh(useCallback(()=>setRetry(n=>n+1),[]));
 useEffect(()=>{
  if(month)return;
  let active=true;
  setLoading(true);setError('');setRow(null);
  if(!user?.id){setLoading(false);return;}
  const week=chosenWeek??currentScheduleWeek();
  myPublishedWeeks(user.id,week,chosenWeek?1:2).then(rows=>{
   if(!active)return;
   const current=rows.find(r=>r.week===week)||null;
   const next=chosenWeek?null:rows.find(r=>r.week===moveScheduleWeek(week,7))||null;
   const result=publishedScheduleForDisplay(current,next,week);
   setDisplayWeek(result.week);setRow(result.row);
  }).catch(e=>{if(active)setError(e.message);})
    .finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;};
 },[user?.id,chosenWeek,retry,month]);
 const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 const days=personalScheduleDays(row,displayWeek);
 const showingUpcoming=chosenWeek===null&&displayWeek!==currentScheduleWeek();
 const chooseWeek=(week:string)=>{setChosenWeek(week);setDisplayWeek(week);setRetry(v=>v+1);};
 return <section className="space-y-5 p-4 sm:p-6">
  <h1 className="text-2xl font-bold">My Published Schedule</h1>
  <Link className="inline-block min-h-11 rounded-xl border px-4 py-2 font-semibold" to="/payroll/schedule-requests?new=1">Request schedule change / replacement off</Link>
  <p>{user?.name} · All shift times are Philippine time.</p>
  <div className="flex flex-wrap items-center gap-2">
   <button className={control+' aria-pressed:bg-violet-600 aria-pressed:text-white'} aria-pressed={!month} onClick={()=>setMonth(false)}>Week</button>
   <button className={control+' aria-pressed:bg-violet-600 aria-pressed:text-white'} aria-pressed={month} onClick={()=>setMonth(true)}>Month</button>
   {isUnitManager(user)&&<Link className="rounded-lg border px-4 py-3 font-semibold text-violet-700 dark:text-violet-300" to="/payroll/unit-schedules">Unit schedules · View only</Link>}
  </div>
  {month && user?.id?<PublishedMonth viewer={user.id} initialDate={displayWeek===currentScheduleWeek()?today:displayWeek}/>:<>
  <div className="flex flex-wrap items-center gap-3">
   <button className="min-h-11 rounded border px-4" onClick={()=>chooseWeek(moveScheduleWeek(displayWeek,-7))}>Previous week</button>
   <span className="font-semibold">{displayWeek} – {moveScheduleWeek(displayWeek,6)}</span>
   <button className="min-h-11 rounded border px-4" onClick={()=>chooseWeek(moveScheduleWeek(displayWeek,7))}>Next week</button>
   <button className="min-h-11 rounded border px-4" onClick={()=>{setChosenWeek(null);setRetry(v=>v+1);}}>This week / Refresh</button>
  </div>
  {!loading&&!error&&showingUpcoming&&<p role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-blue-900 dark:border-blue-800 dark:bg-blue-950 dark:text-blue-100">Showing your next published schedule for {displayWeek}–{moveScheduleWeek(displayWeek,6)}. No schedule has been published for this week ({currentScheduleWeek()}–{moveScheduleWeek(currentScheduleWeek(),6)}). Use Previous week to check it again after your manager publishes it.</p>}
  {loading?<p role="status">Loading your published schedule…</p>:error?<div role="alert"><p>{error}</p><button className="min-h-11 underline" onClick={()=>setRetry(v=>v+1)}>Retry</button></div>:!row?.activeVersion?<p>No published schedule is available for {displayWeek}–{moveScheduleWeek(displayWeek,6)}. Please contact your manager if you were expecting one.</p>:<>
   <p className="font-semibold text-emerald-700 dark:text-emerald-300">Published · Version {row.activeVersion}</p>
   <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{days.map(day=><article key={day.date} className="rounded-xl border bg-white p-4 dark:bg-slate-800">
    <h2 className="mb-3 font-semibold">{new Date(day.date+'T12:00:00').toLocaleDateString('en-PH',{weekday:'short',month:'short',day:'numeric'})}</h2>
    {day.entries.length?day.entries.map((entry,i)=><div key={i} className="mb-3"><p className="font-medium">{entry.name}</p><p>{entry.time}</p></div>):<p>No published shift for this day.</p>}
    {changeOffLink(day,today)&&<Link className="inline-flex min-h-11 items-center font-semibold text-violet-700 underline dark:text-violet-300" to={changeOffLink(day,today)!}>Change this rest day</Link>}
   </article>)}</div>
  </>}
  </>}
 </section>;
}

