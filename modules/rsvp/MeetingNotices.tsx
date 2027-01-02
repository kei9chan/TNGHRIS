import React,{useEffect,useState} from 'react';
import {cleanOps,presentation} from './format';
import {useLocation} from 'react-router-dom';
import {supabase} from '../../services/supabaseClient';
import {type Person,type Employer,employerCounts,reviewedEmployers,type Notice,type Timer,changeUnit,countReplies,labels,safeCSV,fmt,local,instant} from './logic';

const field='border rounded-lg p-2 min-w-0 max-w-full bg-white dark:bg-slate-800 dark:border-slate-600';
const button='px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold disabled:opacity-50';
const light='px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold hover:bg-indigo-50 dark:hover:bg-slate-800';
const stack='space-y-3 rounded-xl border border-slate-200 dark:border-slate-700 p-4';
const empty:Notice={category:'Company meeting',kind:'meeting',title:'',body:'',venue:'',starts_at:'',reason_required:true,paid:false};
async function rpc(op:string,args:object={}){
 const {data,error}=await supabase.rpc('announcement_rsvp',{op,args});
 if(error)throw new Error(error.message);
 return data;
}
function Summary({n,preview=false}:{n:Notice;preview?:boolean}){
 const {parts}=presentation({...n,rsvp_deadline:preview?instant(n.rsvp_deadline||''):n.rsvp_deadline,message:n.body||(preview?'Your message will appear here.':''),starts_at:preview?instant(n.starts_at):n.starts_at});
 return <div className={preview?'rounded-2xl rounded-bl-sm bg-white text-slate-800 p-4 shadow-sm':stack}>
  <div className="whitespace-pre-wrap break-words leading-relaxed">{parts.map(({insert,attributes:a},i)=>
   <span key={i} className={i===0?'text-lg font-bold leading-snug':undefined}
    style={{fontWeight:a?.bold?700:undefined,fontStyle:a?.italic?'italic':undefined,textDecoration:a?.underline?'underline':undefined}}>{insert}</span>
  )}</div>
 </div>
}

function MessageEditor({draft,patch}:{draft:Notice;patch:(value:Partial<Notice>)=>void}){
 const mount=React.useRef<HTMLDivElement>(null);
 const [ready,setReady]=useState(false);
 useEffect(()=>{
  const Quill=(window as any).Quill,host=mount.current;
  if(!Quill||!host)return;
  const editor=document.createElement('div');
  host.replaceChildren(editor);
  const q=new Quill(editor,{theme:'snow',placeholder:'Write a message for employees…',
   formats:['bold','italic','underline','list'],
   modules:{toolbar:[['bold','italic','underline'],[{list:'bullet'},{list:'ordered'}],['clean']]}});
  q.root.setAttribute('aria-label','Announcement text');
  q.root.setAttribute('role','textbox');
  q.root.setAttribute('aria-multiline','true');
  const names=['Bold','Italic','Underline','Bullet list','Numbered list','Clear formatting'];
  host.querySelectorAll('button').forEach((el,i)=>{el.title=names[i];el.setAttribute('aria-label',names[i])});
  q.setContents(cleanOps(draft.body,draft.formatting),'silent');
  q.history.clear();
  const change=()=>patch({body:q.getText().slice(0,-1),formatting:q.getContents().ops});
  q.on('text-change',change);setReady(true);
  return ()=>{q.off('text-change',change);host.replaceChildren()};
 },[]);
 return <section className="space-y-2">
  <div className="flex justify-between items-center"><b>Message</b>
   <span className={draft.body.length>1800?'text-red-500':'text-sm opacity-75'}>{draft.body.length} / 1,800</span></div>
  <style>{'.notice-editor .ql-toolbar.ql-snow{border-radius:12px 12px 0 0}.notice-editor .ql-container.ql-snow{border-radius:0 0 12px 12px;font:inherit;height:auto}.notice-editor .ql-editor{min-height:155px;max-height:420px;line-height:1.6}.notice-editor strong,.notice-editor b{font-weight:700}.notice-editor em{font-style:italic}.notice-editor u{text-decoration:underline}.notice-editor .ql-toolbar button{margin-right:5px}.dark .notice-editor .ql-toolbar.ql-snow,.dark .notice-editor .ql-container.ql-snow{border-color:#475569}.dark .notice-editor .ql-editor::before{color:#94a3b8}'}</style>
  <div className="notice-editor rounded-xl bg-white dark:bg-slate-800" ref={mount}/>
  {!ready&&<textarea aria-label="Announcement text" className={field+' w-full'} rows={5} value={draft.body}
   onChange={e=>patch({body:e.target.value,formatting:null})}/>}
 </section>
}

const categories=['Company meeting','General announcement','Training','HR memo','Policy update','Schedule change','Holiday advisory','Event','Payroll','Benefits','Deadline','Safety alert','Recognition'];
function EmployerPreview({notice,people,preview=false}:{notice:Notice;people:Employer[];preview?:boolean}){
 const [choice,choose]=useState('');
 const names=employerCounts(people);
 const employer=names.find(([name])=>name===choice)?.[0]||names[0]?.[0];
 const unresolved=people.filter(row=>!row.employer).length;
 const review=people.filter(row=>row.employer_source==='review').length;
 return <div className="space-y-2">
  {preview&&<div className="font-bold">HR Notices <span className="font-normal text-xs opacity-75">bot</span></div>}
  {!people.length&&preview&&<p className="text-sm">Select recipients to preview their employer.</p>}
  {names.length>0&&<div className="space-y-1">
   <div className="text-xs font-semibold uppercase tracking-wide">Preview by employer</div>
   <div className="flex flex-wrap gap-2">{names.map(([name,count])=>
    <button type="button" key={name} aria-pressed={name===employer} onClick={()=>choose(name)}
     className={'rounded-lg px-3 py-2 text-xs font-semibold text-left '+(name===employer?'bg-teal-700 text-white':'bg-white text-teal-800 border border-teal-200')}>{name} · {count}</button>)}</div>
   <div className="text-xs opacity-80">Each recipient sees only their employer.</div>
  </div>}
  {!!review&&(preview||notice.state==='draft')&&<p className="text-sm font-medium rounded-lg bg-amber-50 text-amber-950 p-2">{review} need employer review. These names come from business unit records without current approved payroll.</p>}
  {!!unresolved&&['draft',undefined].includes(notice.state)&&<p role="alert">{unresolved} missing or conflicting employer records. Resolve them before release.</p>}
  <Summary n={{...notice,employer}} preview={preview}/>
 </div>
}

function Composer({draft:d,patch,mine,selected}:{draft:Notice;patch:(value:Partial<Notice>)=>void;mine:Notice[];selected:Person[]}){
 const options=[...new Set([...categories,...mine.map(n=>n.category).filter((v):v is string=>!!v)])];
 const [custom,setCustom]=useState(d.category!==undefined&&d.category!==null&&!options.includes(d.category));
 const input=field+' w-full block mt-1.5 font-normal text-base';
 const label='block text-sm font-semibold min-w-0';
 return <div className="grid lg:grid-cols-3 gap-6">
  <div className="lg:col-span-2 min-w-0 space-y-5">
   <div className="grid sm:grid-cols-2 gap-4">
    <label className={label}>Announcement type
     <select className={input} value={custom?'':d.category||'General announcement'} onChange={e=>{
       setCustom(!e.target.value);patch({category:e.target.value});
     }}>
      {options.map(o=><option key={o}>{o}</option>)}<option value="">＋ Custom type…</option>
     </select>
    </label>
    {custom&&<label className={label}>Custom type
     <input className={input} maxLength={60} placeholder="e.g. Store briefing" value={d.category||''} onChange={e=>patch({category:e.target.value})}/>
    </label>}
    <label className={label+(custom?' sm:col-span-2':'')}>Title
     <input className={input} maxLength={150} placeholder="Give your announcement a title" value={d.title} onChange={e=>patch({title:e.target.value})}/>
    </label>
   </div>
   <div role="group" aria-label="Employee response">
    <h3 className="font-semibold mb-2 text-sm">Employee response</h3>
    <div className="grid sm:grid-cols-3 gap-2">
     {[['meeting','RSVP','Attend or decline'],['ack','Acknowledge','Confirm receipt'],['info','Read only','No reply required']].map(([kind,title,hint])=>
      <button type="button" key={kind} aria-pressed={d.kind===kind} onClick={()=>patch({kind})}
       className={'rounded-xl border p-3 text-left text-sm '+(d.kind===kind?'border-indigo-500 bg-indigo-50 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200':'border-slate-300 dark:border-slate-600 hover:border-indigo-400')}>
       <b>{d.kind===kind?'✓ ':''}{title}</b><span className="block text-xs mt-1 opacity-80">{hint}</span>
      </button>)}
    </div>
   </div>
   {d.kind==='meeting'&&<div className="grid sm:grid-cols-2 gap-4">
    <label className={label}>Date &amp; time · Manila<input className={input} type="datetime-local" value={d.starts_at} onChange={e=>patch({starts_at:e.target.value})}/></label>
    <label className={label}>RSVP deadline · Manila
     <input required className={input} type="datetime-local" max={d.starts_at||undefined} value={d.rsvp_deadline||''} onChange={e=>patch({rsvp_deadline:e.target.value})}/>
     {d.rsvp_deadline&&d.starts_at&&d.rsvp_deadline>=d.starts_at&&<span role="alert">Choose a deadline before the meeting.</span>}
    </label>
    <label className={label}>Venue<input className={input} placeholder="Location or meeting link" maxLength={200} value={d.venue||''} onChange={e=>patch({venue:e.target.value})}/></label>
    <label className="text-sm"><input type="checkbox" checked={d.paid} onChange={e=>patch({paid:e.target.checked})}/> Paid meeting time</label>
    <label className="text-sm"><input type="checkbox" checked={d.reason_required} onChange={e=>patch({reason_required:e.target.checked})}/> Require a reason to decline</label>
   </div>}
   <MessageEditor draft={d} patch={patch}/>
  </div>
  <aside className="rounded-2xl p-4 bg-sky-100 dark:bg-slate-800 min-w-0 space-y-2 self-start text-sm">
   <div className="flex justify-between gap-2 text-xs font-bold uppercase tracking-wider pb-2"><span>Telegram preview</span><span className="opacity-70">Draft</span></div>
   <EmployerPreview notice={d} people={selected} preview/>
   <div className="space-y-1 text-white text-center font-semibold" aria-hidden="true">
    {d.kind!=='info'&&<div className="rounded-lg bg-emerald-700 py-2">{d.kind==='meeting'?'I’ll attend':'I acknowledge'}</div>}
    {d.kind==='meeting'&&<div className="rounded-lg bg-sky-700 py-2">Unable to attend ↗</div>}
    <div className="rounded-lg bg-slate-600 py-2">Open in HRIS ↗</div>
   </div>
   {d.kind==='meeting'&&<p className="pt-2 text-xs leading-5">Declining opens a private HRIS form. {d.reason_required?'A reason is required.':'A reason is optional.'}</p>}
  </aside>
 </div>
}
function Reply({notice:n,decline,onReply}:{notice:Notice;decline:boolean;onReply:(choice:string,note?:string)=>void}){
 const [unable,setUnable]=useState(decline&&!n.response),[reason,setReason]=useState(n.reason||'');
 const live=n.state==='sent'&&(!n.starts_at||Date.parse(n.rsvp_deadline||n.starts_at)>Date.now());
 return <article className={stack}>
  {n.response?<details open={decline||undefined}>
   <summary className="flex cursor-pointer gap-3 flex-wrap items-center justify-between">
    <span><b className="block">{n.title}</b><span className="text-sm">{n.employer} {n.starts_at&&' · '+fmt(n.starts_at)}</span></span>
    <span role="status" className={'rounded-xl text-sm font-semibold px-3 py-2 '+(n.response==='unable'?tones.unable:tones.attending)}>{labels[n.response]} · {fmt(n.answered_at)} Manila ▾</span>
   </summary>
   <Summary n={n}/>
  </details>:<Summary n={n}/>} 
  {!live?<p>Responses closed</p>:n.kind!=='meeting'?
   !n.response&&<button className={button} onClick={()=>onReply(n.kind==='info'?'read':'ack')}>{n.kind==='info'?'Mark read':'I acknowledge'}</button>:
   unable?<div className="space-y-2">
    <h4 className="font-bold text-lg">Unable to attend</h4>
    {n.employer&&<div className="font-semibold text-sm">Private response for {n.employer}</div>}
    <label>Private reason {n.reason_required?'(required)':'(optional)'}
     <textarea className={field+' w-full block'} maxLength={600} value={reason} onChange={e=>setReason(e.target.value)}/>
    </label>
    <p className="text-sm">Submitting acknowledges the notice. Your request is subject to review by the organizer.</p>
    <button className={button} disabled={n.reason_required&&!reason.trim()} onClick={()=>{onReply('unable',reason);setUnable(false)}}>{n.employer?'Submit private response':'Submit privately'}</button>
    <button className={light} onClick={()=>setUnable(false)}>Back</button>
   </div>:<div className="flex gap-2 flex-wrap">
    {n.response!=='attending'&&<button className={button} onClick={()=>onReply('attending')}>I’ll attend</button>}
    <button className={light} onClick={()=>setUnable(true)}>{n.response==='unable'?'Edit reason':'Unable to attend'}</button>
    <p className="text-sm w-full">Either submitted response confirms receipt.</p>
   </div>}
 </article>
}
const tones={
 attending:'bg-emerald-50 text-emerald-900 border-emerald-200',
 unable:'bg-rose-50 text-rose-900 border-rose-200',
 pending:'bg-amber-50 text-amber-950 border-amber-200',
};
function ResponseCard({item,manage}:{item:Notice;manage?:(status:string)=>void}){
 const rows=item.members||[],count=countReplies(rows),meeting=item.kind==='meeting';
 const rate=rows.length?Math.round(100*count.answered/rows.length):0;
 const companies=employerCounts(rows).map(([company])=>company);
 const cutoff=item.rsvp_deadline?fmt(item.rsvp_deadline):item.body?.match(/^RSVP deadline:\s*([^\n]+)/i)?.[1];
 const ended=item.state==='closed'||!!(item.rsvp_deadline||item.starts_at)&&Date.parse(item.rsvp_deadline||item.starts_at)<=Date.now();
 const scheduled=item.state==='scheduled';
 const groups=[
  {key:'attending' as const,label:meeting?'Attending':item.kind==='info'?'Read':'Acknowledged',color:'#059669'},
  ...(meeting?[{key:'unable' as const,label:'Unable to attend',color:'#e11d48'}]:[]),
  {key:'pending' as const,label:ended?'No response':'Pending',color:'#f59e0b'}
 ].map(g=>({...g,people:rows.filter(m=>!meeting&&g.key==='attending'?!!m.response:(m.response||'pending')===g.key)}));
 return <article className="rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-sm overflow-hidden">
  <div className="flex flex-wrap items-start justify-between gap-3 p-4 sm:p-5 bg-slate-50">
   <div className="space-y-1 min-w-0">
    <div className="text-xs font-bold uppercase tracking-wide text-indigo-700 break-words">{companies.join(' · ')||item.category}</div>
    <h3 className="text-lg font-bold leading-tight break-words">{item.title}</h3>
    <div className="text-sm text-slate-600">{item.starts_at?fmt(item.starts_at)+' Manila':item.send_at?'Scheduled '+fmt(item.send_at):item.sent_at?'Sent '+fmt(item.sent_at):''}{item.venue?' · '+item.venue:''}</div>
    {cutoff&&<p className="text-sm font-semibold text-indigo-800">RSVP by {cutoff}{item.rsvp_deadline?' Manila':''}</p>}
   </div>
   <div className="text-sm">
    <b className="block text-xl tabular-nums">{rows.length} {rows.length===1?'recipient':'recipients'}</b>
    {scheduled?'Scheduled':ended?'Responses closed':meeting?'RSVP open':'Sent'}
   </div>
  </div>
  {!scheduled&&<div className="p-4 sm:p-5 space-y-3">
   <div className="flex justify-between text-sm font-semibold"><span>{count.answered} of {rows.length} {item.kind==='info'?'read':'responded'}</span><span>{rate}%</span></div>
   <div aria-hidden="true" className="flex h-2 overflow-hidden rounded-full bg-slate-100">{groups.map(g=><div key={g.key} style={{backgroundColor:g.color,width:(100*g.people.length/(rows.length||1))+'%'}}/>)}</div>
   <div className={'grid gap-3 items-start '+(meeting?'sm:grid-cols-3':'sm:grid-cols-2')}>
    {groups.map(({key,label,people})=><section key={key} className={'border rounded-xl p-3 '+tones[key]}>
     <div className="flex items-center gap-2"><b className="text-2xl tabular-nums">{people.length}</b><b className="text-sm">{label}</b></div>
     <ul className="mt-1 text-sm break-words">{people.slice(0,3).map(m=><li key={m.person}>{m.name}</li>)}</ul>
     {people.length>3&&<details className="text-sm mt-1"><summary className="cursor-pointer font-semibold">Show {people.length-3} more</summary>
      <ul className="max-h-56 overflow-auto break-words">{people.slice(3).map(m=><li key={m.person}>{m.name}</li>)}</ul></details>}
     {!!people.length&&manage&&<button type="button" className="text-xs font-semibold underline underline-offset-2 mt-2" onClick={()=>manage(!meeting&&key==='attending'?item.kind==='info'?'read':'ack':key)}>View {label.toLowerCase()} →</button>}
    </section>)}
   </div>
  </div>}
  {manage&&<div className="px-4 py-3 border-t text-right"><button type="button" className="text-sm font-bold text-indigo-700" onClick={()=>manage('')}>Manage {meeting?'meeting':'notice'} →</button></div>}
 </article>
}

// Only the author's own notices get this view. Never show reasons in the overview.
function Overview({item,manage}:{item:Notice;manage:(status:string)=>void}){
 const [data,setData]=useState<Notice>(),[error,setError]=useState(false);
 useEffect(()=>{
  let disposed=false,running=false;
  async function reload(){
   if(disposed||running)return;
   running=true;
   try{
    const fresh:Notice=await rpc('detail',{id:item.id});
    if(!disposed){setData(fresh);setError(false)}
   }catch{if(!disposed)setError(true)}finally{running=false}
  }
  void reload();
  const timer=window.setInterval(()=>{if(!document.hidden&&item.state!=='closed')void reload()},60000);
  return ()=>{disposed=true;window.clearInterval(timer)};
 },[item.id,item.revision,item.state]);
 return <>
  {error&&<p role="alert">Responses may be out of date. Open the notice to refresh.</p>}
  {data?<ResponseCard item={data} manage={manage}/>:<button type="button" className={light} onClick={()=>manage('')}>{item.title} · {error?'Open notice':'Loading responses…'}</button>}
 </>;
}

type Home={manager:boolean;mine:Notice[];inbox:Notice[]};
export default function MeetingNotices(){
 const query=new URLSearchParams(useLocation().search),requested=query.get('rsvp');
 const [home,H]=useState<Home>(),[detail,D]=useState<Notice>(),[draft,E]=useState<Notice>();
 const [people,P]=useState<Person[]>([]),[ids,I]=useState<string[]>([]),[busy,B]=useState(false);
 const [message,M]=useState(''),[search,S]=useState(''),[filter,F]=useState(''),[unit,U]=useState(''),[channel,C]=useState('');
 const [sendAt,A]=useState(''),[timers,T]=useState<Timer[]>([]),[permit,V]=useState(false);
 const [reviewed,review]=useState(false);
 const reset=()=>{review(false);E(undefined);D(undefined);S('');F('');U('');C('');A('');T([]);V(false);I([]);P([])};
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
  E(n?{...n,category:n.category||(n.kind==='meeting'?'Company meeting':'General announcement'),id:copy?undefined:n.id,revision:copy?undefined:n.revision,rsvp_deadline:copy?'':local(n.rsvp_deadline),starts_at:copy?'':local(n.starts_at)}:empty);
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
 const flagged=rows.filter(r=>r.employer_source==='review');
 const selected=people.filter(p=>ids.includes(p.id));
 const filtered=rows.filter(r=>matches(r.name)&&(!filter||(r.response||'pending')===filter)&&(!unit||unit===r.unit_name)&&(!channel||channel===r.channel));
 const manager=home?.manager;
 const drafts=home?.mine.filter(item=>item.state==='draft')||[];
 const released=home?.mine.filter(item=>item.state!=='draft')||[];
 const samples=released.filter(i=>/^test only\b/i.test(i.title));
 const active=released.filter(i=>!samples.includes(i)&&i.state!=='closed').sort((a,b)=>(b.total||0)-(a.total||0));
 const archive=released.filter(i=>!samples.includes(i)&&i.state==='closed');
 const noticeRow=(item:Notice)=><button key={item.id} type="button" className="flex flex-wrap justify-between w-full text-left border-t py-3 gap-2" onClick={()=>run(()=>open(item.id!))}>
  <b>{item.title}</b><span>{item.total} {item.total===1?'recipient':'recipients'} · {item.release_locked?'Locked draft':item.state}{item.send_at?' · '+fmt(item.send_at):''} ›</span>
 </button>;
 if(!manager&&!home?.inbox.length&&!message&&!requested)return null;
 return <fieldset disabled={busy} className="min-w-0 space-y-4 text-slate-800 dark:text-slate-100">
  <div className="flex flex-wrap gap-2 items-center">
   <h2 className="font-bold text-xl mr-auto">Announcements &amp; RSVP</h2>
   {draft||n?<button className={light} onClick={()=>{reset();M('')}}>Back to list</button>:manager&&<button className={button} onClick={()=>run(()=>edit())}>New announcement or meeting</button>}
  </div>
  {message&&<p role="alert" className="sticky top-16 z-10 bg-indigo-50 text-indigo-950 rounded-lg p-3">{message}</p>}
  {!draft&&!n&&<>
   {manager&&<>
    {drafts.length>0&&<section id="my-drafts" className={stack}>
     <h3 className="font-semibold">Private drafts ({drafts.length})</h3>{drafts.map(noticeRow)}
    </section>}
    {active.length>0&&<section className="space-y-4">
     <h3 className="font-semibold text-lg">Scheduled and sent · {active.length}</h3>
     {active.slice(0,6).map(item=><Overview key={item.id} item={item} manage={status=>run(async()=>{await open(item.id!);F(status)})}/>)}
     {active.slice(6).map(noticeRow)}
    </section>}
    {archive.length>0&&<details className={stack}><summary className="cursor-pointer font-semibold">Closed ({archive.length})</summary>{archive.map(noticeRow)}</details>}
    {samples.length>0&&<details className={stack}><summary className="cursor-pointer font-semibold">Test notices ({samples.length})</summary>{samples.map(noticeRow)}</details>}
    {!!home?.inbox.length&&<h3 className="text-lg font-bold">My invitations</h3>}
   </>}
   {home?.inbox.filter(item=>item.id===requested||!samples.some(s=>s.id===item.id)).sort((a,b)=>Number(b.id===requested)-Number(a.id===requested)).map(item=>
    <Reply key={item.id+String(item.answered_at)} notice={item} decline={item.id===requested&&query.get('reply')==='unable'}
     onReply={(choice,reason)=>run(async()=>{await rpc('answer',{id:item.id,choice,reason});H(await rpc('home'));M('Response recorded.')})}/>)}
  </>}
  {draft&&<div className={stack}>
   <Composer selected={selected} draft={draft} mine={home?.mine||[]} patch={value=>E(prev=>prev?{...prev,...value}:prev)}/>
   <div className="border-t dark:border-slate-700 pt-5">
    <h3 className="font-bold text-lg">Recipients</h3>
    <p className="text-sm opacity-80">Select one or more business units, then adjust individual names. Employees on rest days are included.</p>
   </div>
   <div className="flex flex-wrap gap-3"><button className={light} onClick={()=>I(people.map(u=>u.id))}>Select all</button><button className={light} onClick={()=>I([])}>Clear</button>
    {[...new Set(people.map(u=>u.unit))].map(unit=>{
      const group=people.filter(u=>u.unit===unit).map(u=>u.id),count=group.filter(id=>ids.includes(id)).length;
      return <label key={unit} className={light+' cursor-pointer '+(count?'bg-indigo-50 dark:bg-indigo-950 border-indigo-500':'dark:border-slate-600')}><input type="checkbox" checked={count===group.length} onChange={e=>I(changeUnit(ids,group,e.target.checked))}/> {unit} ({count}/{group.length})</label>
    })}
   </div>
   <p>{ids.length} selected · {selected.filter(u=>u.channel!=='Linked').length} HRIS only · Everyone receives an HRIS notice upon release.</p>
   {userSearch}
   <div className="max-h-80 overflow-auto">{people.filter(u=>matches(u.name)).map(u=><label key={u.id} className="flex gap-2 border-t py-2 items-center flex-wrap">
    <input type="checkbox" checked={ids.includes(u.id)} onChange={e=>I(changeUnit(ids,[u.id],e.target.checked))}/>
    <b>{u.name}</b> {u.unit} · {u.role}
    <span className="text-sm font-medium">{u.employer||'Resolve employer'} {u.employer_source==='review'&&' · Review'}</span> {u.shared&&' · Verify shared employee number'}<span className="ml-auto">{u.channel}</span>
   </label>)}</div>
   <button className={button} disabled={!ids.length||!draft.category?.trim()||draft.body.length>1800||!draft.title.trim()||!draft.body.trim()||(draft.kind==='meeting'&&(!draft.starts_at||!draft.rsvp_deadline||draft.rsvp_deadline>=draft.starts_at||!draft.venue?.trim()))}
    onClick={()=>run(()=>update('save',{id:draft.id,revision:draft.revision,category:draft.category?.trim(),formatting:draft.formatting??null,title:draft.title,body:draft.body,kind:draft.kind,venue:draft.venue,paid:draft.paid,
    rsvp_deadline:draft.kind==='meeting'?instant(draft.rsvp_deadline||''):null,starts_at:instant(draft.starts_at),reason_required:draft.reason_required,ids}))}>Save private draft &amp; review</button>
  </div>}
  {n&&<>
   {n.state==='draft'?<EmployerPreview notice={n} people={rows}/>:<>
    <ResponseCard item={n}/>
    <details className={stack}><summary className="cursor-pointer font-semibold">View original notice</summary><EmployerPreview notice={n} people={rows}/></details>
   </>}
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
     {total.pending>0&&(!n.starts_at||Date.parse(n.rsvp_deadline||n.starts_at)>Date.now())&&<button className={button} onClick={()=>{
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
    <table className="w-full text-sm text-left"><thead><tr>{['Employee','Unit','Employer','Telegram','Response','Actions'].map(h=><th className="p-3" key={h}>{h}</th>)}</tr></thead>
     <tbody>{filtered.map(r=><tr className="border-t" key={r.person}>
      <td className="p-3 font-semibold">{r.name} {r.changed&&' · Roster changed'}</td>
      <td className="p-3">{r.unit_name}</td>
      <td className="p-3">{r.employer||(n.state==='draft'?'Resolve employer':'—')}{r.employer_source==='review'&&n.state==='draft'&&<b className="block text-xs">Review</b>}</td><td className="p-3">{r.delivery||r.channel}</td>
      <td className="p-3">{['draft','scheduled'].includes(n.state!)?'Unsent':<span className={'inline-block rounded-full font-semibold px-2 py-1 text-xs '+(!r.response?tones.pending:r.response==='unable'?tones.unable:tones.attending)}>{labels[r.response||'pending']}</span>}
       {r.answered_at&&<p>{fmt(r.answered_at)}</p>}
       {r.reason&&<details><summary>Private reason</summary><p className="whitespace-pre-wrap break-words max-w-xs">{r.reason}</p></details>}</td>
      <td className="p-3">{n.state==='sent'&&!r.response&&(!n.starts_at||Date.parse(n.rsvp_deadline||n.starts_at)>Date.now())&&<button className={light} onClick={()=>{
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
    {n.kind==='meeting'&&!n.rsvp_deadline&&<p role="alert">Edit this draft to set its RSVP deadline before release.</p>}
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
    {!!flagged.length&&<div className="space-y-2 rounded-xl bg-amber-50 text-amber-950 p-3">
     <b>Confirm employer before release</b>
     {flagged.map(r=><div key={r.person}>{r.name} · {r.unit_name} → <b>{r.employer}</b></div>)}
     <label className="block"><input type="checkbox" checked={reviewed} onChange={e=>{review(e.target.checked);V(false)}}/> I verified these employers against employee records.</label>
    </div>}
    <label className="block"><input type="checkbox" checked={permit} onChange={e=>V(e.target.checked)}/> I reviewed all {rows.length} recipients and authorize release.</label>
    <button className={button} disabled={!permit||(n.kind==='meeting'&&!n.rsvp_deadline)||(flagged.length>0&&!reviewed)||rows.some(r=>r.changed||!r.employer)||timers.some(t=>!t.due)} onClick={()=>{
     if(window.confirm((sendAt?'Schedule for '+fmt(instant(sendAt)!)+' Manila':'Send now')+' to all '+rows.length+' recipients with '+timers.length+' follow-ups?'))
      run(()=>update(sendAt?'schedule':'publish',{confirm:'RELEASE',reviewed,employers:reviewedEmployers(rows),send_at:instant(sendAt),timers:timers.map(t=>({...t,due:instant(t.due)}))}))
    }}>{sendAt?'Schedule release':'Send now'}</button>
   </div>}
   {n.state==='scheduled'&&<p>Scheduled for {fmt(n.send_at)} Manila <button className={light} onClick={()=>run(()=>update('unschedule'))}>Return to draft</button></p>}
   {n.timers?.map(t=><p key={t.due+t.audience}>Scheduled · {t.audience} · {fmt(t.due)} Manila</p>)}
   <details><summary>Activity history</summary>{n.history?.map((e,i)=><p key={i}>{fmt(e.at_time)} · {rows.find(r=>r.person===e.person)?.name} · {e.action}</p>)}</details>
  </>}
 </fieldset>
}
