import React,{useEffect,useState} from 'react';
import {useLocation} from 'react-router-dom';
import {supabase} from '../../services/supabaseClient';
import {type Person,type Notice,type Timer,changeUnit,countReplies,labels,safeCSV,fmt,local,instant} from './logic';

const field='border rounded-lg p-2 min-w-0 max-w-full bg-white dark:bg-slate-800 dark:border-slate-600';
const button='px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold disabled:opacity-50';
const light='px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold hover:bg-indigo-50 dark:hover:bg-slate-800';
const stack='space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 p-4';
const empty:Notice={kind:'meeting',title:'',body:'',venue:'',starts_at:'',reason_required:true,paid:false};
async function rpc(op:string,args:object={}){
 const {data,error}=await supabase.rpc('announcement_rsvp',{op,args});
 if(error)throw new Error(error.message);
 return data;
}
function Summary({n}:{n:Notice}){
 return <div className={stack}>
  <h3 className="font-bold text-xl">{n.title}</h3>
  {n.kind==='meeting'&&<p>{fmt(n.starts_at)} Manila · {n.venue} {n.paid&&' · Paid meeting time'}</p>}
  <p className="whitespace-pre-wrap break-words">{n.body}</p>
 </div>
}
function Reply({notice:n,decline,onReply}:{notice:Notice;decline:boolean;onReply:(choice:string,note?:string)=>void}){
 const [unable,setUnable]=useState(decline&&!n.response),[reason,setReason]=useState(n.reason||'');
 const live=n.state==='sent'&&(!n.starts_at||Date.parse(n.starts_at)>Date.now());
 return <article className={stack}>
  <Summary n={n}/>
  {n.response&&<p role="status" className="font-medium">{labels[n.response]} · {fmt(n.answered_at)} Manila</p>}
  {!live?<p>Responses closed</p>:n.kind!=='meeting'?
   !n.response&&<button className={button} onClick={()=>onReply(n.kind==='info'?'read':'ack')}>{n.kind==='info'?'Mark read':'I acknowledge'}</button>:
   unable?<div className="space-y-2">
    <label>Private reason {n.reason_required?'(required)':'(optional)'}
     <textarea className={field+' w-full block'} maxLength={600} value={reason} onChange={e=>setReason(e.target.value)}/>
    </label>
    <p className="text-sm">Submitting acknowledges the notice. Your request is subject to review by the organizer.</p>
    <button className={button} disabled={n.reason_required&&!reason.trim()} onClick={()=>{onReply('unable',reason);setUnable(false)}}>Submit privately</button>
    <button className={light} onClick={()=>setUnable(false)}>Back</button>
   </div>:<div className="flex gap-2 flex-wrap">
    {n.response!=='attending'&&<button className={button} onClick={()=>onReply('attending')}>I’ll attend</button>}
    <button className={light} onClick={()=>setUnable(true)}>{n.response==='unable'?'Edit reason':'Unable to attend'}</button>
    <p className="text-sm w-full">Either submitted response confirms receipt.</p>
   </div>}
 </article>
}
type Home={manager:boolean;mine:Notice[];inbox:Notice[]};
export default function MeetingNotices(){
 const query=new URLSearchParams(useLocation().search),requested=query.get('rsvp');
 const [home,H]=useState<Home>(),[detail,D]=useState<Notice>(),[draft,E]=useState<Notice>();
 const [people,P]=useState<Person[]>([]),[ids,I]=useState<string[]>([]),[busy,B]=useState(false);
 const [message,M]=useState(''),[search,S]=useState(''),[filter,F]=useState(''),[unit,U]=useState(''),[channel,C]=useState('');
 const [sendAt,A]=useState(''),[timers,T]=useState<Timer[]>([]),[permit,V]=useState(false);
 const reset=()=>{E(undefined);D(undefined);S('');F('');U('');C('');A('');T([]);V(false);I([]);P([])};
 async function run(action:()=>Promise<void>){
  if(busy)return;B(true);M('');
  try{await action()}catch(e:any){M(e.message||'Unable to load RSVP data.');}finally{B(false)}
 }
 async function open(id:string){
  const n=await rpc('detail',{id});reset();D(n);
 }
 useEffect(()=>{
  let stopped=false;reset();H(undefined);
  rpc('home').then(async(data:Home)=>{
    if(stopped)return;
    H(data);
    if(requested&&data.mine.some(n=>n.id===requested)&&(query.has('manage')||!data.inbox.some(n=>n.id===requested))){
     const n=await rpc('detail',{id:requested});if(!stopped)D(n);
    }
  }).catch(()=>{if(!stopped)M('Meeting notices are temporarily unavailable. Refresh to retry.')});
  return ()=>{stopped=true};
 },[requested,query.get('manage'),query.get('reply')]);
 useEffect(()=>{
  if(!detail?.id||detail.state!=='sent')return;
  const id=detail.id;
  const timer=window.setInterval(()=>{if(!document.hidden&&!busy)rpc('detail',{id}).then(fresh=>D(old=>old?.id===id&&old.state==='sent'?fresh:old)).catch(()=>M('Refresh to see the latest responses.'))},30000);
  return ()=>window.clearInterval(timer);
 },[detail?.id,detail?.state,busy]);
 async function edit(n?:Notice,copy=false){
  const roster:Person[]=await rpc('roster');reset();P(roster);
  E(n?{...n,id:copy?undefined:n.id,revision:copy?undefined:n.revision,starts_at:copy?'':local(n.starts_at)}:empty);
  I(n?.members?.filter(m=>!m.changed&&roster.some(u=>u.id===m.person)).map(m=>m.person)||[]);
  if(n?.members?.some(m=>m.changed))M('Changed accounts removed from selection. Review the current list.');
 }
 async function update(op:string,args:object={}){
  const data=await rpc(op,{id:detail?.id,revision:detail?.revision,...args});
  H(await rpc('home'));await open(data.id);
  M(op==='save'?'Private draft saved. Nothing sent or scheduled.':op==='remind'?data.count+' reminder(s) queued. Recently reminded employees are skipped for 15 minutes.':'Updated.');
 }
 const matches=(name:string)=>String(name).toLowerCase().includes(search.trim().toLowerCase());
 const userSearch=<input type="search" className={field} aria-label="Search employees" placeholder="Search employees" value={search} onChange={e=>S(e.target.value)}/>;
 const n=detail,rows=n?.members||[],total=countReplies(rows);
 const selected=people.filter(p=>ids.includes(p.id));
 const filtered=rows.filter(r=>matches(r.name)&&(!filter||(r.response||'pending')===filter)&&(!unit||unit===r.unit_name)&&(!channel||channel===r.channel));
 const manager=home?.manager;
 const drafts=home?.mine.filter(item=>item.state==='draft')||[];
 const released=home?.mine.filter(item=>item.state!=='draft')||[];
 const noticeRow=(item:Notice)=><button key={item.id} type="button" className="flex flex-wrap justify-between w-full text-left border-t py-3 gap-2" onClick={()=>run(()=>open(item.id!))}>
  <b>{item.title}</b><span>{item.total} recipients · {item.release_locked?'Locked draft':item.state}{item.send_at?' · '+fmt(item.send_at):''} ›</span>
 </button>;
 if(!manager&&!home?.inbox.length&&!message&&!requested)return null;
 return <fieldset disabled={busy} className="min-w-0 space-y-4 text-slate-800 dark:text-slate-100">
  <div className="flex flex-wrap gap-2 items-center">
   <h2 className="font-bold text-xl mr-auto">Announcements &amp; RSVP</h2>
   {draft||n?<button className={light} onClick={()=>{reset();M('')}}>Back to list</button>:manager&&<button className={button} onClick={()=>run(()=>edit())}>New announcement or meeting</button>}
  </div>
  {message&&<p role="alert" className="sticky top-16 z-10 bg-indigo-50 text-indigo-950 rounded-lg p-3">{message}</p>}
  {!draft&&!n&&<>
   {manager&&<section id="my-drafts" className={stack+" bg-indigo-50/50 dark:bg-slate-800"}>
    <h3 className="font-semibold text-lg">My drafts ({drafts.length})</h3>
    <p className="text-sm">Only you can see your drafts. Saving a draft does not send or schedule it.</p>
    {drafts.map(noticeRow)}
   </section>}
   {manager&&released.length>0&&<section className={stack}>
    <h3 className="font-semibold">Scheduled and sent</h3>
    {released.map(noticeRow)}
   </section>}
   {home?.inbox.slice().sort((a,b)=>Number(b.id===requested)-Number(a.id===requested)).map(item=>
    <Reply key={item.id+String(item.answered_at)} notice={item} decline={item.id===requested&&query.get('reply')==='unable'}
     onReply={(choice,reason)=>run(async()=>{await rpc('answer',{id:item.id,choice,reason});H(await rpc('home'));M('Response recorded.')})}/>)}
  </>}
  {draft&&<div className={stack}>
   <div className="grid sm:grid-cols-2 gap-3">
    <select aria-label="Response type" className={field} value={draft.kind} onChange={e=>E({...draft,kind:e.target.value})}>
     <option value="meeting">Meeting RSVP</option><option value="ack">Acknowledgment</option><option value="info">Information only</option>
    </select>
    <input aria-label="Title" placeholder="Title" maxLength={150} className={field} value={draft.title} onChange={e=>E({...draft,title:e.target.value})}/>
    {draft.kind==='meeting'&&<>
     <label>Meeting time (Manila) <input className={field} type="datetime-local" value={draft.starts_at} onChange={e=>E({...draft,starts_at:e.target.value})}/></label>
     <input aria-label="Venue" placeholder="Venue" maxLength={200} className={field} value={draft.venue||''} onChange={e=>E({...draft,venue:e.target.value})}/>
     <label><input type="checkbox" checked={draft.paid} onChange={e=>E({...draft,paid:e.target.checked})}/> Paid meeting time</label>
     <label><input type="checkbox" checked={draft.reason_required} onChange={e=>E({...draft,reason_required:e.target.checked})}/> Require a reason if unable to attend</label>
    </>}
   </div>
   <textarea aria-label="Announcement text" rows={5} className={field+' w-full'} placeholder="Message for employees" maxLength={1800} value={draft.body} onChange={e=>E({...draft,body:e.target.value})}/>
   <h3 className="font-semibold">Business units · includes scheduled rest days</h3>
   <div className="flex flex-wrap gap-3"><button className={light} onClick={()=>I(people.map(u=>u.id))}>Select all</button><button className={light} onClick={()=>I([])}>Clear</button>
    {[...new Set(people.map(u=>u.unit))].map(unit=>{
      const group=people.filter(u=>u.unit===unit).map(u=>u.id),count=group.filter(id=>ids.includes(id)).length;
      return <label key={unit} className={light}><input type="checkbox" checked={count===group.length} onChange={e=>I(changeUnit(ids,group,e.target.checked))}/> {unit} ({count}/{group.length})</label>
    })}
   </div>
   <p>{ids.length} selected · {selected.filter(u=>u.channel!=='Linked').length} HRIS only · Everyone receives an HRIS notice upon release.</p>
   {userSearch}
   <div className="max-h-80 overflow-auto">{people.filter(u=>matches(u.name)).map(u=><label key={u.id} className="flex gap-2 border-t py-2 items-center flex-wrap">
    <input type="checkbox" checked={ids.includes(u.id)} onChange={e=>I(changeUnit(ids,[u.id],e.target.checked))}/>
    <b>{u.name}</b> {u.unit} · {u.role} {u.shared&&' · Verify shared employee number'}<span className="ml-auto">{u.channel}</span>
   </label>)}</div>
   <button className={button} disabled={!ids.length||!draft.title.trim()||!draft.body.trim()||(draft.kind==='meeting'&&(!draft.starts_at||!draft.venue?.trim()))}
    onClick={()=>run(()=>update('save',{id:draft.id,revision:draft.revision,title:draft.title,body:draft.body,kind:draft.kind,venue:draft.venue,paid:draft.paid,
    starts_at:instant(draft.starts_at),reason_required:draft.reason_required,ids}))}>Save private draft &amp; review</button>
  </div>}
  {n&&<>
   <Summary n={n}/>
   <div className="flex gap-2 flex-wrap items-center">
    <b className="capitalize mr-auto">{n.state} · {rows.length} recipients · {rows.filter(r=>r.channel!=='Linked').length} HRIS only</b>
    <button className={light} onClick={()=>run(()=>open(n.id!))}>Refresh</button>
    {n.state==='draft'&&<button className={light} onClick={()=>run(()=>edit(n))}>Edit recipients or notice</button>}
    {!n.release_locked&&<button className={light} onClick={()=>run(()=>edit(n,true))}>Duplicate as draft</button>}
    <button className={light} onClick={()=>{
     const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([safeCSV(filtered)],{type:'text/csv;charset=utf-8'}));
     a.download='notice-recipients.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    }}>Export filtered list</button>
   </div>
   {n.sent_at!==undefined&&n.state!=='draft'&&n.state!=='scheduled'&&<div className="flex flex-wrap gap-2">
    <button className={light} onClick={()=>F('')}>{total.answered} / {rows.length} {n.kind==='info'?'read':'acknowledged'}</button>
    {n.kind==='meeting'&&<><button className={light} onClick={()=>F('attending')}>{total.attending} attending</button>
    <button className={light} onClick={()=>F('unable')}>{total.unable} unable</button></>}
    <button className={light} onClick={()=>F('pending')}>{total.pending} pending</button>
    {n.state==='sent'&&<>
     {total.pending>0&&(!n.starts_at||Date.parse(n.starts_at)>Date.now())&&<button className={button} onClick={()=>{
      if(window.confirm('Remind all '+total.pending+' pending recipients across all filters?'))run(()=>update('remind',{confirm:'REMIND'}))
     }}>Remind all pending</button>}
     <button className={light} onClick={()=>{if(window.confirm('Close responses and cancel remaining reminders?'))run(()=>update('close'))}}>Close responses</button>
    </>}
   </div>}
   <div className="flex flex-wrap gap-2">
    {userSearch}
    <select aria-label="Filter business unit" className={field} value={unit} onChange={e=>U(e.target.value)}><option value="">All units</option>{[...new Set(rows.map(r=>r.unit_name))].map(v=><option key={v}>{v}</option>)}</select>
    <select aria-label="Filter channels" className={field} value={channel} onChange={e=>C(e.target.value)}><option value="">All channels</option>{[...new Set(rows.map(r=>r.channel))].map(v=><option key={v}>{v}</option>)}</select>
    {filter&&<button className={light} onClick={()=>F('')}>{labels[filter]} ×</button>}
   </div>
   <div className="max-h-96 overflow-auto rounded-lg border">
    <table className="w-full text-sm text-left"><thead><tr>{['Employee','Unit','Telegram','Response','Actions'].map(h=><th className="p-3" key={h}>{h}</th>)}</tr></thead>
     <tbody>{filtered.map(r=><tr className="border-t" key={r.person}>
      <td className="p-3 font-semibold">{r.name} {r.changed&&' · Roster changed'}</td>
      <td className="p-3">{r.unit_name}</td><td className="p-3">{r.delivery||r.channel}</td>
      <td className="p-3">{['draft','scheduled'].includes(n.state!)?'Unsent':labels[r.response||'pending']}
       {r.answered_at&&<p>{fmt(r.answered_at)}</p>}
       {r.reason&&<details><summary>Private reason</summary><p className="whitespace-pre-wrap break-words max-w-xs">{r.reason}</p></details>}</td>
      <td className="p-3">{n.state==='sent'&&!r.response&&(!n.starts_at||Date.parse(n.starts_at)>Date.now())&&<button className={light} onClick={()=>{
       if(window.confirm('Remind '+r.name+' only?'))run(()=>update('remind',{person:r.person,confirm:'REMIND'}))
      }}>Remind ({r.reminders})</button>}
      {n.kind==='meeting'&&['sent','closed'].includes(n.state!)&&Date.parse(n.starts_at)<=Date.now()&&
       <select className={field} aria-label={'Check-in for '+r.name} value={r.present==null?'':String(r.present)}
        onChange={e=>{const value=e.target.value;run(()=>update('attendance',{person:r.person,present:value===''?null:value==='true'}))}}>
        <option value="">Unmarked</option><option value="true">Present</option><option value="false">Absent</option>
       </select>}</td>
     </tr>)}</tbody>
    </table>
   </div>
   {n.state==='draft'&&n.release_locked&&<div className={stack}>
    <h3 className="font-semibold">Private draft · Release locked</h3>
    <p>Nothing sent or scheduled. You can edit the message and recipients while locked. Unlocking alone does not send or schedule anything.</p>
    <button className={light} onClick={()=>{
     if(window.prompt('Type UNLOCK to enable release controls. The notice will remain a draft.')==='UNLOCK')
       run(()=>update('unlock',{confirm:'UNLOCK'}))
    }}>Unlock release controls</button>
   </div>}
   {n.state==='draft'&&!n.release_locked&&<div className={stack}>
    <button className={light} onClick={()=>run(()=>update('lock'))}>Lock draft</button>
    <h3 className="font-semibold">Release options · Manila time</h3>
    <p>Nothing is scheduled. Review the full list, rest-day arrangements and pay before release. People without Telegram alerts still receive the HRIS notice.</p>
    <label>Schedule for later (optional) <input className={field} type="datetime-local" value={sendAt} onChange={e=>{A(e.target.value);V(false)}}/></label>
    {timers.map((t,i)=><div key={i} className="flex gap-2 flex-wrap">
     <select aria-label="Reminder audience" className={field} value={t.audience} onChange={e=>T(timers.map((v,j)=>i===j?{...v,audience:e.target.value}:v))}>
      <option value="pending">Pending only</option>{n.kind==='meeting'&&<option value="confirmed">Confirmed only</option>}<option value="report">Report to me</option>
     </select>
     <input aria-label="Reminder time" className={field} type="datetime-local" value={t.due} onChange={e=>T(timers.map((v,j)=>i===j?{...v,due:e.target.value}:v))}/>
     <button className={light} onClick={()=>T(timers.filter((_,j)=>j!==i))}>Remove</button>
    </div>)}
    {timers.length<4&&<button className={light} onClick={()=>T([...timers,{audience:'pending',due:''}])}>Add optional reminder</button>}
    <label className="block"><input type="checkbox" checked={permit} onChange={e=>V(e.target.checked)}/> I reviewed all {rows.length} recipients and authorize release.</label>
    <button className={button} disabled={!permit||rows.some(r=>r.changed)||timers.some(t=>!t.due)} onClick={()=>{
     if(window.confirm((sendAt?'Schedule for '+fmt(instant(sendAt)!)+' Manila':'Send now')+' to all '+rows.length+' recipients with '+timers.length+' follow-ups?'))
      run(()=>update(sendAt?'schedule':'publish',{confirm:'RELEASE',send_at:instant(sendAt),timers:timers.map(t=>({...t,due:instant(t.due)}))}))
    }}>{sendAt?'Schedule release':'Send now'}</button>
   </div>}
   {n.state==='scheduled'&&<p>Scheduled for {fmt(n.send_at)} Manila <button className={light} onClick={()=>run(()=>update('unschedule'))}>Return to draft</button></p>}
   {n.timers?.map(t=><p key={t.due+t.audience}>Scheduled · {t.audience} · {fmt(t.due)} Manila</p>)}
   <details><summary>Activity history</summary>{n.history?.map((e,i)=><p key={i}>{fmt(e.at_time)} · {rows.find(r=>r.person===e.person)?.name} · {e.action}</p>)}</details>
  </>}
 </fieldset>
}
