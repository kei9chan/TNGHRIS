import React, {useEffect, useState} from 'react';
import {Assignment, dayLabel, failure, percent, personName, Plan, request, roomName, Settings, shift, sources, stamp, status, timing, today} from './model';
import {Connect, PlanList} from './Schedules';

type Props={config:Settings;version:number};
type Report={rows:Assignment[];now:string};
const filters=['Assigned','Submitted','Pending','Overdue'];
const paths=[
  'M9 5H5v16h14V5h-4 M9 3h6v4H9z M9 12h6 M9 16h6',
  'M5 12l4 4L19 6',
  'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2',
  'M12 3L2 20h20L12 3zm0 6v4m0 3v.5'
];
export function Monitor({version,config,edit,refresh}:Props&{edit:(p:Plan)=>void;refresh:()=>void}){
  const [period,setPeriod]=useState('today');
  const [start,setStart]=useState(today);
  const [end,setEnd]=useState(today);
  const [person,setPerson]=useState('');
  const [term,setTerm]=useState('');
  const [filter,setFilter]=useState(0);
  const [report,setReport]=useState<Report>();
  const [error,setError]=useState('');
  const day=today();
  const from=period==='custom'?start:period==='week'?shift(day,-6):day;
  const to=period==='custom'?end:day;
  useEffect(()=>{setPerson('');setFilter(0);setReport(undefined);},[period,from,to]);
  useEffect(()=>{
    let ignore=false;
    if(!from||!to||from>to||shift(from,92)<to){setError('Select a date range of 1 to 93 days.');return;}
    request<Report>('monitor',period==='open'?{range:'open'}:{from,to}).then(r=>{
      if(!ignore){setReport(r);setError('');}
    }).catch(e=>{if(!ignore){setError(failure(e));setReport(undefined);}});
    return ()=>{ignore=true;};
  },[version,period,from,to]);
  const all=report?.rows||[];
  const time=report?Date.parse(report.now):Date.now();
  const people=new Map<string,{name:string;n:number;complete:number}>();
  for(const x of all){
    const item=people.get(x.person)||{name:x.employee,n:0,complete:0};
    item.n++;if(x.submitted_at)item.complete++;
    people.set(x.person,item);
  }
  const sorted=[...people].sort((a,b)=>(a[1].name||'').localeCompare(b[1].name||''));
  const rows=all.filter(x=>!person||x.person===person);
  const counts=filters.map((name,i)=>i?rows.filter(x=>status(x,time)===name).length:rows.length);
  const shown=rows.filter(x=>(!filter||filters[filter]===status(x,time))&&[x.name,x.employee,x.room].join(' ').toLowerCase().includes(term.trim().toLowerCase()));
  const onboarding=period==='today'&&!all.length&&config.plans.length>0&&!config.plans.some(p=>p.state==='active');
  return <div className="stack">
    <div className="spread"><h2>{period==='today'?dayLabel(day):period==='open'?'Open assignments':'Reporting days'}</h2>
      <div className="line filters">
        <select aria-label="Reporting period" value={period} onChange={e=>setPeriod(e.target.value)}>
          <option value="today">Today</option><option value="week">Last 7 days</option>
          <option value="custom">Custom dates</option><option value="open">All open updates</option>
        </select>
        <select aria-label="Employee" value={person} onChange={e=>{setPerson(e.target.value);setFilter(0);}}>
          <option value="">All employees</option>
          {sorted.map(([id,x])=><option key={id} value={id}>{x.name}</option>)}
        </select>
        <button onClick={refresh} aria-label="Refresh updates" title="Refresh updates">
          <svg width="17" height="17" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 4v6h-6M3 20v-6h6M21 10a9 9 0 0 0-17-2M3 14a9 9 0 0 0 17 2"/></svg>
        </button>
      </div>
    </div>
    {period==='custom'&& <div className="pair"><label>From<input type="date" value={start} onChange={e=>setStart(e.target.value)}/></label>
      <label>Through<input type="date" value={end} onChange={e=>setEnd(e.target.value)}/></label></div>}
    {error?<p className="warn" role="alert">{error}</p>:!report?<p role="status">Loading updates…</p>:<>
      <div className="metrics">
        {filters.map((label,i)=><button key={label} className={'metric '+label} aria-pressed={filter===i} onClick={()=>{setFilter(filter===i?0:i);setTerm('');}}>
          <span className="icon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"><path d={paths[i]}/></svg></span>
          <strong>{counts[i]}</strong><span>{label}</span>
        </button>)}
      </div>
      {period!=='open' && <section className="box compliance">
        <div className="spread"><h3>{person?people.get(person)?.name:'Team'} compliance</h3>
          <div>{counts[0]?counts[1]+' of '+counts[0]+' submitted':'No assignments'} &nbsp; <strong>{percent(counts[1],counts[0])}</strong></div></div>
        <progress aria-label="Submission rate" value={counts[1]} max={counts[0]||1}/>
        {!!sorted.length && <details><summary>Compliance by employee</summary>
          {sorted.map(([id,x])=><button className="spread rate" key={id} onClick={()=>{setPerson(person===id?'':id);setFilter(0);setTerm('');}}>
            <span>{x.name}</span><span>{x.complete} of {x.n} · {percent(x.complete,x.n)}</span></button>)}
        </details>}
      </section>}
      {onboarding ? <>
        <div className="spread"><div><h2>Set up your first reminder</h2>
          <p className="muted">Choose a schedule below, assign employees and select a Telegram group. Paused schedules stay silent.</p></div></div>
        <Connect config={config} refresh={refresh}/>
        <PlanList config={config} edit={edit} compact/>
      </>:<section className="box flush">
        <div className="spread plan"><h2>{filter?filters[filter]+' updates':'Employee updates'} <small>{shown.length}</small></h2>
          <input type="search" aria-label="Search updates" placeholder="Search tasks, employees or groups" value={term} onChange={e=>setTerm(e.target.value)}/></div>
        {shown.length>0 ? <>
          <div className="grid-row caption"><span>Deliverable / employee</span><span>Deadline</span><span>Status</span><span>Submission</span></div>
          {shown.map(x=><details className="record" key={x.cycle+x.person}>
            <summary className="grid-row"><div><h3>{x.name}</h3><span className="muted">{x.employee}</span></div>
              <div><span className="mobile">Due </span>{stamp(x.due_at)}</div>
              <div><span className={'badge '+status(x,time)}>{status(x,time)}</span>
                {x.submitted_at&&Date.parse(x.submitted_at)>Date.parse(x.due_at)&&<small> Late</small>}
                {[x.reminder,x.follow_up].includes('failed')&&<small className="danger"> Delivery failed</small>}</div>
              <div>{x.submitted_at?stamp(x.submitted_at):'Awaiting update'} <span className="chev">⌄</span></div>
            </summary>
            <div className="expanded">
              {x.submitted_at && <><p><strong>Submitted via {x.channel==='hris'?'HRIS':'Telegram'}</strong></p><p className="note">{x.note}</p></>}
              <p>Reporting day · {dayLabel(x.day)} &nbsp; / &nbsp; Group · {x.room}</p>
              <p>Reminder · {x.reminder||'No message'} &nbsp; / &nbsp; Follow-up · {x.follow_up||'No message'}
                {x.escalated_at && ' · Escalation processed '+stamp(x.escalated_at)}</p>
            </div>
          </details>)}
        </> : <p className="empty">{all.length?'No updates match the current filters.':period==='open'?'No outstanding updates.':'No assignments for these reporting days. Check Schedules or choose a different period.'}</p>}
      </section>}
    </>}
  </div>;
}

type EventRow={id:number;action:string;at:string;name:string;actor:string;day:string;detail:{
  before?:Plan;after?:Plan;assigned?:number;channel?:string;late?:boolean;noItems?:boolean;
  room?:string;scheduled?:string;attempt?:number;recipient?:string;outstanding?:number;
}};
function Snapshot({p,config}:{p:Plan;config:Settings}){
  return <div className="snapshot">
    <strong>{p.name} · {p.state}</strong><p className="note">{p.instructions}</p>
    <p>{sources[p.source]} · {timing(p)} · From {dayLabel(p.starts)}</p>
    <p>{p.people.map(id=>personName(config,id)).join(', ')||'Unassigned'} · {p.room?roomName(config,p.room):'No group'}</p>
    <p>{p.follow_minutes==null?'No follow-up':'Follow up after '+p.follow_minutes+' min'} · {p.escalate_to?'Escalate to '+personName(config,p.escalate_to)+' after '+p.escalate_minutes+' min':'No escalation'}</p>
  </div>;
}
export function Activity({config,version}:Props){
  const [plan,choose]=useState('');
  const [events,setEvents]=useState<EventRow[]>([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [more,setMore]=useState(false);
  const [before,setBefore]=useState<number>();
  const refreshVersion=before?0:version;
  useEffect(()=>{
    let ignore=false;
    setBusy(true);
    request<EventRow[]>('activity',{plan,before}).then(items=>{
      if(ignore)return;
      setEvents(prev=>before?[...prev.filter(x=>x.id>=before),...items]:items);
      setMore(items.length===75);setError('');
    }).catch(e=>{if(!ignore)setError(failure(e));}).finally(()=>{if(!ignore)setBusy(false);});
    return ()=>{ignore=true;};
  },[plan,before,refreshVersion]);
  return <div className="stack">
    <div className="spread"><h2>Activity history</h2>
      <select aria-label="Filter activity" value={plan} onChange={e=>{choose(e.target.value);setEvents([]);setBefore(undefined);}}>
        <option value="">All deliverables</option>
        {config.plans.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </div>
    {error && <p role="alert" className="warn">{error}</p>}
    <section className="box flush">{events.map(x=>{
      const d=x.detail;
      return <div key={x.id} className="plan">
        <div className="spread"><h3>{x.name||'Schedule service'}</h3><span className="muted">{stamp(x.at)}</span></div>
        <p><span className={x.action.includes('failed')?'danger':'action'}>{x.action.replaceAll('_',' ')}</span> · {x.actor||'HRIS'}
          {x.day && ' · For '+dayLabel(x.day)}
          {d.assigned!=null && ' · '+d.assigned+' assigned'}
          {d.channel && ' · '+d.channel.toUpperCase()+(d.late?' · Late':'')+(d.noItems?' · No pending items':'')}
          {d.scheduled && ' · '+d.room+' · Scheduled '+stamp(d.scheduled)+' · Attempt '+d.attempt}
          {d.recipient && ' · '+personName(config,d.recipient)+(d.outstanding?' · '+d.outstanding+' outstanding':'')}
        </p>
        {d.after && <details><summary>Schedule details</summary>
          {d.before && <><small>Before</small><Snapshot p={d.before} config={config}/><small>After</small></>}
          <Snapshot p={d.after} config={config}/></details>}
      </div>;
    })}{!busy && !events.length && <p className="empty">No activity yet.</p>}</section>
    {busy?<p role="status">Loading activity…</p>:more&&<button onClick={()=>setBefore(events.at(-1)?.id)}>Load older activity</button>}
  </div>;
}
