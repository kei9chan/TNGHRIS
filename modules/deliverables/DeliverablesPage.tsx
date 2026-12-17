import React, {useEffect, useState} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {useAuth} from '../../hooks/useAuth';
import {failure, Mine, newPlan, Personal, Plan, request, Settings, stamp, status} from './model';
import {Editor, Schedules} from './Schedules';
import {Activity, Monitor} from './Monitor';
import './style.css';

export default function Page(){
  const {user}=useAuth();
  return user?.id ? <Workspace key={user.id}/> : null;
}

const tabs=[['monitor','Monitor'],['schedules','Schedules'],['mine','My updates'],['activity','Activity']];
function Workspace(_props:{key?:string}){
  const [params,navigate]=useSearchParams();
  const cycle=params.get('cycle')||'';
  const [mine,setMine]=useState<Mine>();
  const [config,setConfig]=useState<Settings>();
  const [editor,setEditor]=useState<Plan>();
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [version,setVersion]=useState(0);
  const reload=()=>setVersion(n=>n+1);
  const wanted=params.get('view')||'monitor';
  const tab=mine?.manager && !cycle && tabs.some(([id])=>id===wanted) ? wanted : 'mine';
  useEffect(()=>{
    const refresh=()=>{if(!document.hidden) reload();};
    const timer=window.setInterval(refresh,60000);
    window.addEventListener('focus',refresh);
    return ()=>{window.removeEventListener('focus',refresh);window.clearInterval(timer);};
  },[]);
  useEffect(()=>{
    let ignore=false;
    (async()=>{
      const data=await request<Mine>('mine',/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(cycle)?{cycle}:{});
      if(ignore)return;
      setMine(data);
      if(!data.manager){setConfig(undefined);setEditor(undefined);}
      else {
        const settings=await request<Settings>('settings');
        if(ignore)return;
        setConfig(settings);
      }
      setError('');
    })().catch(e=>{if(!ignore){setError(failure(e));}});
    return ()=>{ignore=true;};
  },[cycle,version]);
  useEffect(()=>{if(notice){const timer=setTimeout(()=>setNotice(''),6500);return ()=>clearTimeout(timer);}},[notice]);
  const saved=(message:string)=>{
    setEditor(undefined);setNotice(message);navigate({view:'schedules'});reload();
  };
  if (!mine) return <section className="dv">{error?<div role="alert" className="warn">{error} <button onClick={reload}>Try again</button></div>:<p role="status">Loading deliverables…</p>}</section>;
  const count=mine.rows.filter(r=>!r.submitted_at).length;
  return <div className="dv">
    <header className="spread hero">
      <div><div className="overline">HRIS &nbsp; / &nbsp; Manila time</div>
        <h1>{mine.manager?'Deliverables':'My deliverables'}</h1>
        <p>{mine.manager?'Track employee updates and schedule Telegram reminders.':'Submit an update for each assignment, even when there are no pending items.'}</p>
      </div>
      {mine.manager && config && <button className="primary" onClick={()=>setEditor(newPlan(config.head))}>＋ New deliverable</button>}
    </header>
    {mine.manager && <nav className="tabs" aria-label="Deliverables">
      {tabs.map(([id,label])=><button key={id} aria-current={tab===id?'page':undefined} onClick={()=>navigate({view:id})}>
        {label}{id==='mine'&&count>0&&<b>{count}</b>}{id==='schedules'&&config&&<b>{config.plans.length}</b>}
      </button>)}
    </nav>}
    {error && <p role="alert" className="warn">Refresh failed. {error} <button onClick={reload}>Try again</button></p>}
    {notice && <p role="status" className="good">{notice}</p>}
    {tab==='mine'? <PersonalUpdates data={mine} cycle={cycle} saved={msg=>{setNotice(msg);reload();}}/>:
      !config ? <p role="status">Loading schedules…</p> :
      tab==='activity'? <Activity version={version} config={config}/> :
      tab==='schedules'? <Schedules config={config} edit={setEditor} saved={saved} refresh={reload}/> :
      <Monitor version={version} config={config} edit={setEditor} refresh={reload}/>}
    {mine.manager && config && editor && <Editor initial={editor} config={config} refresh={reload} saved={saved} close={()=>setEditor(undefined)}/>}
  </div>;
}

function PersonalUpdates({data,cycle,saved}:{data:Mine;cycle:string;saved:(msg:string)=>void}){
  const target=cycle && data.rows.find(x=>x.cycle===cycle);
  const rest=data.rows.filter(x=>x.cycle!==cycle);
  const open=rest.filter(x=>!x.submitted_at);
  return <div className="stack">
    {cycle && !target && <p className="warn">This assignment is unavailable for your account. Check that you signed in with the correct HRIS account.</p>}
    {target && <Answer key={cycle} row={target} saved={saved}/>}
    {data.escalations.length>0 && <section className="box stack"><h2>Escalated to you</h2>
      {data.escalations.map(x=><div className="entry" key={x.cycle}><strong>{x.name}</strong>
        <p className="muted">Due {stamp(x.due_at)}</p><p>Waiting for {x.waiting.join(', ')}</p></div>)}
    </section>}
    {open.length>0 ? <h2>{target?'Other updates due':'Updates due'} · {open.length}</h2> :
      !target && <div className="box"><h2>You’re all caught up</h2><p className="muted">New assignments will appear here.</p></div>}
    {open.map(x=><Answer key={x.cycle} row={x} saved={saved}/>)}
    <h2>Submission history <small>Last 90 days</small></h2>
    {rest.some(x=>x.submitted_at) ? rest.filter(x=>x.submitted_at).map(x=><Answer key={x.cycle} row={x} saved={saved}/>) : <p className="muted">No other submissions yet.</p>}
  </div>;
}

function Answer({row,saved}:{key?:string;row:Personal;saved:(msg:string)=>void}){
  const [text,setText]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [done,setDone]=useState(false);
  const send=async(clear:boolean)=>{
    if(busy||done)return;
    if(clear&&!window.confirm('Submit “No pending items” for '+row.name+'?'))return;
    setBusy(true);setError('');
    try{
      const result=await request<{at:string;duplicate:boolean}>('submit',{cycle:row.cycle,note:text.trim(),clear});
      setDone(true);saved((result.duplicate?'Already submitted':'Update submitted')+' · '+stamp(result.at));
    }catch(e){setError(failure(e));}finally{setBusy(false);}
  };
  return <article className="box stack">
    <div className="spread"><div><h3>{row.name}</h3><p className="muted">Due {stamp(row.due_at)}</p></div>
      <span className={'badge '+status(row)}>{status(row)}</span></div>
    {row.submitted_at ? <><p className="note">{row.note}</p>
      <p className="muted">{stamp(row.submitted_at)} via {row.channel==='hris'?'HRIS':'Telegram'}{Date.parse(row.submitted_at)>Date.parse(row.due_at)?' · Late':''}</p></>
      : done ? <p role="status">Update recorded.</p> : <>
      <p className="note">{row.instructions}</p>
      {row.source!=='manual' && <p className="hint">{row.pending_count==null?'Count unavailable':row.pending_count+' pending approval'+(row.pending_count===1?'':'s')} · <Link to="/approvals">Check approvals →</Link></p>}
      <label>Your update<textarea rows={3} maxLength={3000} placeholder="Share progress, blockers or the next step…" value={text} onChange={e=>setText(e.target.value)}/></label>
      {error && <p role="alert" className="warn">{error}</p>}
      <div className="line"><button className="primary" disabled={busy||!text.trim()} onClick={()=>send(false)}>Submit update</button>
        {!text.trim() && !(row.pending_count>0) && <button disabled={busy} onClick={()=>send(true)}>No pending items</button>}
      </div>
    </>}
  </article>;
}
