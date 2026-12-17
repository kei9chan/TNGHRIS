import React, {useEffect, useRef, useState} from 'react';
import {days, dayLabel, failure, frequencies, personName, Plan, request, roomName, Settings, shift, sources, timing, today} from './model';
import {Link} from 'react-router-dom';

type Base={config:Settings;refresh:()=>void};
type Save={saved:(message:string)=>void};
type Edit={edit:(p:Plan)=>void};
const command='/connectdeliverables@TNGHRIS_BOT';

export function Connect({config,refresh}:Base){
  const [copy,setCopy]=useState('Copy command');
  const [checking,setChecking]=useState(false);
  return <details className="connect" open={!config.rooms.some(r=>r.enabled)}>
    <summary>Connect a Telegram group</summary>
    <p>{!config.linked && <>First, <Link to="/my-profile">link Telegram in My Profile</Link>. </>}
      Add <strong>@TNGHRIS_BOT</strong> to your group and allow it to send messages.
      From the linked Admin or HR Head account, send this command in the group.</p>
    <div className="line"><code>{command}</code><button type="button" onClick={async()=>{
      try{await navigator.clipboard.writeText(command);setCopy('Copied');}catch{setCopy('Select the command to copy');}
    }}>{copy}</button>
    <button type="button" onClick={()=>{setChecking(true);refresh();setTimeout(()=>setChecking(false),1500);}}>{checking?'Checking…':'Refresh groups'}</button></div>
  </details>;
}
export function PlanList({config,edit,compact=false,change,busy}:Pick<Base,'config'>&Edit&{
  compact?:boolean;change?:(p:Plan,state:string)=>void;busy?:boolean
}){
  return <div className="box flush">{config.plans.map(p=>{
    const room=config.rooms.find(r=>r.id===p.room);
    const ready=room?.enabled && p.people.length>0;
    return <div className="plan spread" key={p.id}>
      <div className="grow">
        <div className="line"><h3>{p.name}</h3><span className={'badge '+p.state}>{p.state}</span></div>
        <p>{timing(p)}</p>
        {!compact && <p className="muted">{p.people.length===0?'No assignees':p.people.length<=2?p.people.map(id=>personName(config,id)).join(', '):p.people.length+' employees'}
          {' · '}{roomName(config,p.room)}{room&&!room.enabled?' (reconnect required)':''}
          {p.state==='active' && (p.next_day?' · Next cycle '+dayLabel(p.next_day):' · No future cycles')}</p>}
      </div>
      <div className="line"><button disabled={busy} onClick={()=>edit(p)}>{ready?'Edit':'Set up'}</button>
        {!compact && <>
          {p.state==='active' && <button disabled={busy} onClick={()=>change(p,'paused')}>Pause</button>}
          {p.state!=='active' && ready && <button className="primary" disabled={busy} onClick={()=>edit({...p,state:'active'})}>Activate</button>}
          {p.state!=='inactive' && <button className="quiet" disabled={busy} onClick={()=>change(p,'inactive')}>Deactivate</button>}
          <button className="quiet danger" disabled={busy} onClick={()=>change(p,'deleted')}>Delete</button>
        </>}
      </div>
    </div>;
  })}</div>;
}
export function Schedules({config,refresh,edit,saved}:Base&Edit&Save){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function change(p:Plan,state:string){
    const pause=state==='paused';
    const verb=pause?'Pause':state==='inactive'?'Deactivate':'Delete';
    if(!window.confirm(verb+' “'+p.name+'”? '+(pause?'Reminders and new cycles stop. Open updates can still be submitted.':
      'Unanswered assignments will close. Past submissions and activity will be kept.'))) return;
    setBusy(true);setError('');
    try{await request('save',{id:p.id,revision:p.revision,state});saved('Schedule '+(state==='inactive'?'deactivated':state)+'.');}
    catch(e){setError(failure(e));}finally{setBusy(false);}
  }
  return <div className="stack">
    <div className="spread"><h2>Schedules <small>{config.plans.filter(p=>p.state==='active').length} active</small></h2>
      <span className="muted">Reminder → deadline · Manila time</span></div>
    <Connect config={config} refresh={refresh}/>
    {error && <p role="alert" className="warn">{error}</p>}
    {config.plans.length ? <PlanList config={config} edit={edit} change={change} busy={busy}/> : <p>Create your first deliverable to get started.</p>}
  </div>;
}

export function Editor({initial,config,refresh,saved,close}:Base&Save&{initial:Plan;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [p,set]=useState<Plan>({...initial,starts:!initial.people.length&&!initial.room&&initial.starts<today()?today():initial.starts,remind:initial.remind.slice(0,5),due:initial.due.slice(0,5)});
  const patch=(data:Partial<Plan>)=>set(cur=>({...cur,...data}));
  const [search,setSearch]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [showEscalation,enableEscalation]=useState(!!p.escalate_to);
  useEffect(()=>{
    const el=dialog.current; el.showModal();
    return ()=>el.close();
  },[]);
  const filtered=config.employees.filter(e=>[e.name,e.code,e.unit].join(' ').toLowerCase().includes(search.toLowerCase().trim()));
  const toggle=(id:string)=>patch({people:p.people.includes(id)?p.people.filter(x=>x!==id):p.people.concat(id)});
  const ready=p.people.length>0 && config.rooms.some(r=>r.id===p.room&&r.enabled);
  async function save(event:React.FormEvent){
    event.preventDefault();
    if(busy)return;
    if(p.name.trim().length<2||!p.instructions.trim())return setError('Enter a name and instructions.');
    if(p.state==='active'&&!ready)return setError('Select an employee and a connected group, or save as paused.');
    if(p.frequency==='selected'&&!p.weekdays.length)return setError('Choose at least one day.');
    if(!p.due_days&&p.due<=p.remind)return setError('Choose a deadline after the reminder.');
    if(p.state==='inactive' && initial.state!=='inactive' && !window.confirm('Deactivate and close unanswered assignments? Submission history will remain.'))return;
    setBusy(true);setError('');
    try{
      await request('save',p);
      saved(p.state==='active'?'Active · '+p.name+' · '+timing(p):'Saved as '+p.state+'. No reminders will be sent.');
    }catch(e){setError(failure(e));setBusy(false);}
  }
  return <dialog ref={dialog} aria-labelledby="dv-title" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <form onSubmit={save}>
      <div className="spread bar"><div><div className="overline">Deliverables &nbsp; / &nbsp; Manila time</div>
        <h2 id="dv-title">{p.id?'Edit schedule':'New deliverable'}</h2></div>
        <button type="button" className="close" aria-label="Close editor" disabled={busy} onClick={close}>×</button></div>
      <div className="form-body stack">
        <label>Deliverable name<input required minLength={2} maxLength={100} value={p.name} placeholder="e.g. Hiring update for Operations" onChange={e=>patch({name:e.target.value})}/></label>
        <label>Instructions<textarea required rows={2} maxLength={2000} placeholder="What should each employee report?" value={p.instructions} onChange={e=>patch({instructions:e.target.value})}/></label>
        <label>Show pending approvals<select value={p.source} onChange={e=>patch({source:e.target.value as Plan['source']})}>
          {Object.entries(sources).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <section className="stack group">
          <h3>Assigned employees · {p.people.length}</h3>
          {p.people.length>0 && <div className="line">{p.people.map(id=><button key={id} type="button" className="chip" onClick={()=>toggle(id)}>{personName(config,id)} ×</button>)}</div>}
          <input type="search" aria-label="Find employees" placeholder="Find by name, employee ID or business unit" value={search} onChange={e=>setSearch(e.target.value)}/>
          <div className="people">{filtered.map(x=><label className="choose" key={x.id}>
            <input type="checkbox" disabled={!p.people.includes(x.id)&&p.people.length>=50} checked={p.people.includes(x.id)} onChange={()=>toggle(x.id)}/>
            <span>{x.name} <small>{[x.code,x.unit].filter(Boolean).join(' · ')}</small></span>
            <small>{x.linked?'Telegram linked':'HRIS only'}</small>
          </label>)}{!filtered.length && <p>No matching employees</p>}</div>
          <p className="muted">Each employee submits separately. Telegram can mention linked accounts.</p>
          <label>Telegram group<select value={p.room||''} onChange={e=>patch({room:e.target.value||null})}>
            <option value="">Select a connected group</option>
            {config.rooms.map(r=><option key={r.id} value={r.id} disabled={!r.enabled}>{r.title}{!r.enabled?' · Reconnect':''}</option>)}
          </select></label>
          <Connect config={config} refresh={refresh}/>
          <p className="muted">The group sees the task name, assignees, deadline and any approval count. Instructions and submitted updates stay private.</p>
        </section>
        <section className="stack group">
          <h3>When should it repeat?</h3>
          <div className="options">{Object.entries(frequencies).map(([key,value])=><button key={key} type="button" aria-pressed={p.frequency===key}
            onClick={()=>patch({frequency:key as Plan['frequency']})}>{value}</button>)}</div>
          {p.frequency==='selected' && <div className="line">{days.map((d,i)=><button type="button" key={d} aria-pressed={p.weekdays.includes(i+1)}
            onClick={()=>patch({weekdays:p.weekdays.includes(i+1)?p.weekdays.filter(x=>x!==i+1):[...p.weekdays,i+1].sort()})}>{d}</button>)}</div>}
          <div className="pair">
            <label>{p.frequency==='once'?'Reminder date':'Start date'}<input type="date" required value={p.starts} onChange={e=>patch({starts:e.target.value})}/></label>
            <label>Reminder time<input type="time" required value={p.remind} onChange={e=>patch({remind:e.target.value})}/></label>
            <label>Deadline date<input type="date" required min={p.starts} max={shift(p.starts,31)} value={shift(p.starts,p.due_days)}
              onChange={e=>{if(p.starts && e.target.value)patch({due_days:(Date.parse(e.target.value)-Date.parse(p.starts))/86400000});}}/></label>
            <label>Deadline time<input type="time" required value={p.due} onChange={e=>patch({due:e.target.value})}/></label>
          </div>
          <p className="hint">{timing(p)}{p.frequency==='monthly' && ' · Short months use their last day.'}
            {p.frequency!=='once' && ' Each deadline falls '+(p.due_days?p.due_days+' day'+(p.due_days===1?'':'s')+' after the reminder.':'on the reminder day.')}
            {p.starts<today()&&p.frequency!=='once' && ' Past deadlines are skipped.'}</p>
          <label className="choose"><input type="checkbox" checked={p.follow_minutes!==null} onChange={e=>patch({follow_minutes:e.target.checked?15:null})}/>Follow up in the group with employees still due</label>
          {p.follow_minutes!==null && <label>Minutes after deadline<input type="number" min={0} max={10080} required value={p.follow_minutes} onChange={e=>patch({follow_minutes:Number(e.target.value)})}/></label>}
          <label className="choose"><input type="checkbox" checked={showEscalation} onChange={e=>{enableEscalation(e.target.checked);patch({escalate_to:e.target.checked?config.head:null});}}/>Notify someone in HRIS if updates are overdue</label>
          {showEscalation && <div className="pair"><label>Escalation recipient<select required value={p.escalate_to||''} onChange={e=>patch({escalate_to:e.target.value||null})}>
            <option value="">Select a recipient</option>
            {config.employees.map(x=><option key={x.id} value={x.id}>{x.name}{x.id===config.head?' · HR Head':''}</option>)}
          </select></label><label>Minutes after deadline<input type="number" required min={0} max={10080} value={p.escalate_minutes} onChange={e=>patch({escalate_minutes:Number(e.target.value)})}/></label></div>}
        </section>
        {p.id && <p className="muted">Edits apply to new cycles. Pausing stops reminders and keeps open assignments. Deactivating closes unanswered assignments.</p>}
      </div>
      <div className="bar bottom">
        {error && <div role="alert" className="warn">{error}</div>}
        <div className="spread">
          <select aria-label="Schedule status" value={p.state} onChange={e=>patch({state:e.target.value as Plan['state']})}>
            <option value="active">Active</option><option value="paused">Paused</option><option value="inactive">Inactive</option>
          </select>
          <button type="submit" className="primary" disabled={busy}>{busy?'Saving…':p.state==='active'?'Save & activate':p.state==='paused'?'Save paused':'Save inactive'}</button>
        </div>
      </div>
    </form>
  </dialog>;
}
