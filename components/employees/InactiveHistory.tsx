import React, {useEffect, useMemo, useState} from 'react';
import type {User} from '../../types';
import {lifecycle} from '../../services/employeeLifecycle';
import {formatDateOnly} from '../../services/employeeProfile';

type Punch = {day:string; stamp:string; kind:string; source:string};
type History = {from:string; to:string; events:Punch[]};
const day = new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',day:'numeric',month:'short',year:'numeric'});
const time = new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',hour:'numeric',minute:'2-digit'});
const dateLabel = (d:string)=> day.format(new Date(d+'T12:00:00Z'));
const labels:Record<string,string> = {CLOCK_IN:'Time in',ClockIn:'Time in',CLOCK_OUT:'Time out',ClockOut:'Time out',
  START_BREAK:'Break start',BreakStart:'Break start',END_BREAK:'Break end',BreakEnd:'Break end'};
const field='block w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 dark:bg-slate-900';

function PunchHistory({employee}:{key?:string;employee:User}){
  const [from,setFrom]=useState(''),[to,setTo]=useState('');
  const [range,setRange]=useState<{from:string|null;to:string|null}>({from:null,to:null});
  const [history,setHistory]=useState<History|null>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    setHistory(null);setError('');
    lifecycle<History>('inactive_clock_history',{p_employee:employee.id,p_from:range.from,p_to:range.to})
      .then(data=>{if(active){setHistory(data);setFrom(data.from);setTo(data.to);}})
      .catch(err=>{if(active)setError(err.message||'Time records could not load.');});
    return ()=>{active=false;};
  },[employee.id,range]);
  const days=useMemo(()=>{
    const entries=new Map<string,Punch[]>();
    for(const item of history?.events||[]){
      const row=entries.get(item.day)||[];row.push(item);entries.set(item.day,row);
    }
    return [...entries];
  },[history]);
  return <section aria-label="Time records" className="min-w-0 space-y-4">
    <header><h2 className="text-lg font-bold">{employee.name}</h2>
      <p className="text-sm">{[employee.employeeId,employee.position,employee.department,employee.businessUnit].filter(Boolean).join(' · ')}</p>
      {employee.endDate&&<p className="text-sm">Employment ended {formatDateOnly(employee.endDate)}</p>}
    </header>
    <form className="flex flex-wrap items-end gap-3" onSubmit={e=>{e.preventDefault();setRange({from,to});}}>
      <label>From<input type="date" required className={field} value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label>To<input type="date" min={from} required className={field} value={to} onChange={e=>setTo(e.target.value)}/></label>
      <button className="rounded-lg bg-violet-700 px-4 py-2 font-semibold text-white">Show history</button>
      <button type="button" className="py-2 font-medium underline" onClick={()=>setRange({from:null,to:null})}>Latest 31 days</button>
    </form>
    <p className="text-sm text-slate-500">Manila time, grouped by work date. Choose up to 92 days at a time. Payroll imports are labeled separately.</p>
    {error?<p role="alert" className="text-rose-700">{error} <button className="underline" onClick={()=>setRange({...range})}>Retry</button></p>:
      !history?<p role="status">Loading punches…</p>:!days.length?<p>No punches recorded in this period.</p>:
      <div className="divide-y"><p className="pb-3 font-semibold">{days.length} work dates · {dateLabel(history.from)} – {dateLabel(history.to)}</p>
        {days.map(([workDate,events])=><div key={workDate} className="py-3">
          <h3 className="font-semibold">{dateLabel(workDate)}</h3>
          <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-2">{events.map((p,i)=>{
            const stamp=new Date(p.stamp);
            return <li key={i} className="text-sm"><span className="block">{labels[p.kind]||p.kind}</span>
              <strong>{time.format(stamp)}</strong>{day.format(stamp)!==dateLabel(workDate)&&' · '+day.format(stamp)}
              {p.source!=='HRIS'&&<span className="block text-xs">{p.source}</span>}</li>;
          })}</ul></div>)}
      </div>}
  </section>;
}

export default function InactiveHistory({users,loading,error,retry}:{key?:string;users:User[];loading:boolean;error:Error|null;retry:()=>void}){
  const [search,setSearch]=useState('');
  const [selected,setSelected]=useState('');
  const matches=useMemo(()=>{
    const words=search.toLowerCase().split(/[\s,]+/).filter(Boolean);
    return users.filter(u=>u.status==='Inactive'||/^(separated|resigned|terminated)$/i.test(u.employmentStatus||''))
      .filter(u=>words.every(w=>[u.name,u.employeeId,u.businessUnit].join(' ').toLowerCase().includes(w)));
  },[users,search]);
  const person=matches.find(u=>u.id===selected);
  if(error)return <p role="alert">Employee records could not load. <button onClick={retry} className="underline">Retry</button></p>;
  if(loading)return <p role="status">Loading inactive employees…</p>;
  return <div className="space-y-4 rounded-xl border bg-white p-4 dark:bg-slate-800">
    <p>Find a former employee by name, employee ID or business unit. Viewing time records keeps their account inactive.</p>
    <div className="grid gap-5 md:grid-cols-[minmax(14rem,1fr)_2fr]">
      <div><label className="text-sm font-semibold">Search inactive or resigned employees
        <input type="search" value={search} onChange={e=>{setSearch(e.target.value);setSelected('');}} className={field} placeholder="Name, ID or business unit"/></label>
        <div className="mt-3 max-h-60 overflow-y-auto md:max-h-[34rem]">
          {!matches.length&&<p>No matching employees in your scope.</p>}
          {matches.map(u=><button type="button" key={u.id} onClick={()=>setSelected(u.id)} aria-pressed={u.id===selected}
            className="block w-full rounded-lg p-3 text-left hover:bg-slate-100 aria-pressed:bg-violet-100 aria-pressed:text-violet-950 dark:hover:text-slate-900">
            <strong>{u.name}</strong><span className="block text-sm">{[u.employeeId,u.businessUnit].filter(Boolean).join(' · ')}</span>
            <small>{u.isDuplicate?'Duplicate account':u.employmentStatus||u.status}</small>
          </button>)}
        </div>
      </div>
      {person?<PunchHistory key={person.id} employee={person}/>:<p className="self-start rounded-xl bg-slate-50 p-5 dark:bg-slate-900">Select an employee to see time-ins, breaks and time-outs.</p>}
    </div>
  </div>;
}
