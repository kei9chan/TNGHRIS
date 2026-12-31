import React,{useCallback,useState} from 'react';
import {Link} from 'react-router-dom';
import {useAuth} from '../../hooks/useAuth';
import Modal from '../../components/ui/Modal';
import PublishedMonth,{control,DayDetails} from '../../components/payroll/PublishedMonth';
import {currentScheduleWeek,moveScheduleWeek} from '../../services/personalSchedule';
import {formatDay,isUnitManager,todayPH,unitDay,unitSchedule,usePublishedRead} from '../../services/unitSchedules';

export default function UnitSchedules(){
 const {user}=useAuth();
 if(!user || !isUnitManager(user))return <p role="alert">Business unit manager access required.</p>;
 return <div key={user.id}><Roster viewer={user.id}/></div>;
}

function Roster({viewer}:{viewer:string}){
 const [unit,setUnit]=useState<string|null>(null);
 const [week,setWeek]=useState(currentScheduleWeek);
 const [query,search]=useState('');
 const [selected,open]=useState<string|null>(null);
 const {data,failed,retry}=usePublishedRead(useCallback(()=>unitSchedule(viewer,week,unit),[viewer,week,unit]));
 const today=todayPH();
 const dates=Array.from({length:7},(_,i)=>moveScheduleWeek(week,i));
 const person=data?.people.find(p=>p.id===selected);
 const people=data?.people.filter(p=>[p.name,p.department,p.position].join(' ').toLowerCase().includes(query.trim().toLowerCase()))??[];
 const groups=[
  {title:'My direct reports',rows:people.filter(p=>p.direct)},
  {title:'Other employees I can schedule',rows:people.filter(p=>!p.direct && p.canEdit && p.id!==viewer)},
  {title:'Other teams · View only',rows:people.filter(p=>!p.direct && !p.canEdit && p.id!==viewer)},
  {title:'My schedule',rows:people.filter(p=>p.id===viewer)}
 ];
 return <section className="min-w-0 space-y-4 p-3 sm:p-6">
  <nav aria-label="Timekeeping sections" className="flex flex-wrap gap-2">
   <Link className="rounded-lg border px-4 py-3 font-semibold" to="/payroll/timekeeping">Schedule Builder</Link>
   <span aria-current="page" className="rounded-lg bg-violet-600 px-4 py-3 font-semibold text-white">Unit schedules</span>
  </nav>
  <header className="space-y-2">
   <h1 className="text-2xl font-bold">Unit schedules · View only</h1>
   <p className="text-sm">Published shifts and approved availability in Philippine time. Only employees marked “Editable in Builder” can be scheduled by you. Locations appear when assigned.</p>
   <div className="flex flex-wrap items-center gap-2">
    {data && (data.units.length>1?<select aria-label="Business unit" value={data.unit} className="min-h-11 max-w-full rounded-lg border bg-transparent px-2 font-semibold dark:bg-slate-900"
     onChange={e=>{setUnit(e.target.value);search('');open(null);}}>
     {data.units.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
    </select>:<strong>{data.units[0].name}</strong>)}
    <input type="search" aria-label="Search unit schedules" placeholder="Name, department or position" value={query} onChange={e=>search(e.target.value)}
     className="min-h-11 w-full rounded-lg border bg-transparent px-3 sm:w-80"/>
   </div>
  </header>
  <div className="flex flex-wrap items-center justify-between gap-2">
   <strong>{formatDay(week)} – {formatDay(dates[6],{month:'short',day:'numeric',year:'numeric'})}</strong>
   <div className="flex gap-1">
    <button className={control} aria-label="Previous week" onClick={()=>setWeek(moveScheduleWeek(week,-7))}>‹ Prev</button>
    <button className={control} onClick={()=>setWeek(currentScheduleWeek())}>This week</button>
    <button className={control} aria-label="Next week" onClick={()=>setWeek(moveScheduleWeek(week,7))}>Next ›</button>
   </div>
  </div>
  {failed?<div role="alert">Unit schedules unavailable. Check your access or connection. <button className={control} onClick={retry}>Retry</button>
   {unit && <button className={control} onClick={()=>setUnit(null)}>My unit</button>}</div>:
   !data?<p role="status">Loading unit schedules…</p>:!people.length?<p>No employees found for this week.</p>:
   groups.map(group=>group.rows.length>0 && <section key={group.title} className="space-y-3">
    <h2 className="rounded-lg bg-slate-100 p-3 font-bold dark:bg-slate-700">{group.title} ({group.rows.length})</h2>
    {group.rows.map(p=><article key={p.id} className="rounded-xl border bg-white p-3 dark:bg-slate-800">
     <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0 break-words"><h3 className="font-bold">{p.name}</h3><p className="text-sm">{[p.department,p.position].filter(Boolean).join(' · ')}</p></div>
      <div className="flex flex-wrap items-center gap-2">
       <span className={'rounded px-2 py-1 text-xs font-bold '+(p.canEdit?'bg-violet-100 text-violet-900':'bg-slate-100 text-slate-800')}>{p.canEdit?'Editable in Builder':'View only'}</span>
       <button className={control} aria-label={'Month view for '+p.name} onClick={()=>open(p.id)}>Month view</button>
      </div>
     </header>
     <div className="grid gap-1 lg:grid-cols-7">
      {dates.map(date=><div key={date} className={'grid grid-cols-[6rem_1fr] gap-1 rounded-lg p-2 text-sm lg:block '+(date===today?'bg-violet-50 ring-1 ring-violet-400 dark:bg-violet-950':'')}>
       <strong className="block text-xs">{formatDay(date)}</strong>
       <div className="min-w-0 break-words"><DayDetails day={unitDay(p,date)}/></div>
      </div>)}
     </div>
    </article>)}
   </section>)}
  {person && data && <Modal isOpen viewportFit size="3xl" title={person.name+' · View only'} onClose={()=>open(null)}>
   <PublishedMonth viewer={viewer} target={{unit:data.unit,employee:person.id}} initialDate={dates.includes(today)?today:week}/>
  </Modal>}
 </section>;
}
