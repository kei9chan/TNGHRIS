import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {employeeHelpRead,saveHelpRequest as rpc} from '../../services/employeeHelpRead';
import {dayLabel,moveScheduleWeek,personalScheduleDays,PublishedWeek} from '../../services/personalSchedule';
import {useAuth} from '../../hooks/useAuth';

const button='min-h-11 rounded-xl border border-slate-300 px-4 py-2 font-semibold dark:border-slate-600 disabled:opacity-50';
const primary=button+' bg-violet-600 text-white';
const input='mt-1 min-h-12 w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white p-3 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
const box='rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white';
export const kinds:Record<string,string>={move_off:'Change off · Move my rest day',work_off:'Work on my scheduled off',record_work:'Record rest-day work already completed',use_credit:'Use my replacement off'};
export const statuses:Record<string,string>={pending_manager:'Awaiting supervisor approval',returned:'Returned for clarification',authorized:'Event work authorized · confirmation needed',pending_hr:'Awaiting Jed / HR verification',completed:'Completed',scheduled:'Replacement off scheduled',taken:'Replacement off taken',rejected:'Rejected',cancelled:'Cancelled'};
export type Request={id:string;employee_id:string;employeeName:string;unitName:string;managerName:string;kind:string;work_date:string;off_date:string|null;template_id:string|null;requestedShift?:{name:string;start:string;end:string;flexible:boolean}|null;credit_id:string|null;reason:string;coverage:string;evidence:string;actual_minutes:number|null;status:string;revision:number;isOwn:boolean;isManager:boolean;isHr:boolean;original:{work:any[];off:any[]};history:{action:string;note:string;at:string;actorName:string}[]};
type Credit={id:string;employee_id:string;employeeName:string;unitName:string;source_id:string;work_date:string;target_date:string;offDate:string|null;state:string;overdue:boolean;reserved_by:string|null;used_at:string|null};
type FormData={weeks?:PublishedWeek[];actor:string;today:string;eligible:boolean;managerName:string;templates:{id:string;name:string;start:string;end:string;flexible:boolean;minutes:number}[];credits:Pick<Credit,'id'|'employee_id'|'state'|'work_date'>[]};
type Data=FormData&{requests:Request[];credits:Credit[]};
function useData<T extends FormData=Data>(formOnly=false){
 const {user}=useAuth();
 const [data,setData]=useState<T|null>(null);
 const [error,setError]=useState('');
 const [loading,setLoading]=useState(true);
 const sequence=useRef(0);
 const load=useCallback(async()=>{
  const n=++sequence.current;
  setLoading(true);setError('');
  try{
   const d=await employeeHelpRead<T>(formOnly?'get_schedule_request_form':'get_schedule_help');
   if(d.actor!==user?.id||!Array.isArray(d.templates)||!Array.isArray(d.credits)||
      (formOnly?!Array.isArray(d.weeks):!('requests' in d)||!Array.isArray(d.requests)))throw Error('Unable to verify schedule data. Please retry.');
   if(n===sequence.current)setData(d);
  }catch(e){if(n===sequence.current)setError((e as Error).message);}
  finally{if(n===sequence.current)setLoading(false);}
 },[user?.id,formOnly]);
 useEffect(()=>{
  setData(null);void load();
  const update=()=>{if(!document.hidden)void load();};
  if(!formOnly)window.addEventListener('focus',update);
  window.addEventListener('schedule-help-updated',update);
  return()=>{sequence.current++;window.removeEventListener('focus',update);window.removeEventListener('schedule-help-updated',update);};
 },[load,formOnly]);
 return {data:data?.actor===user?.id?data:null,error,loading,load};
}
export function needsAction(r:Request,today:string){return (r.isManager&&['pending_manager','authorized'].includes(r.status)&&(r.status!=='authorized'||r.work_date<=today))||(r.isHr&&r.status==='pending_hr')||((r.isManager||r.isHr)&&r.status==='scheduled'&&!!r.off_date&&r.off_date<=today);}
export function ScheduleHelpCard(){const {data,error}=useData();if(error)return <div className={box+' mb-4'}><Link className="underline" to="/payroll/schedule-requests">Open schedule requests and replacement off</Link><p role="alert" className="text-sm">Unable to load the schedule request summary.</p></div>;if(!data)return null;const pending=data.requests.filter(r=>needsAction(r,data.today)).length;const available=data.credits.filter(c=>c.employee_id===data.actor&&c.state==='Available').length;const returned=data.requests.filter(r=>r.isOwn&&r.status==='returned').length;const overdue=data.credits.filter(c=>c.overdue).length;if(!pending&&!available&&!returned&&!overdue)return null;return <section className={box+' mb-4'}><h2 className="text-xl font-bold">Schedule requests & replacement off</h2><p className="my-2">{pending} awaiting your action · {available} of your replacement days available · {returned} returned requests · {overdue} days need scheduling</p><Link className={primary+' inline-block'} to="/payroll/schedule-requests">Review schedule requests</Link></section>;}

const missingReviewers='Ask HR to confirm your direct supervisor and HR reviewer before you submit a request.';
function NewRequest({initial,onClose,onSaved}:{initial:Request|null;onClose:()=>void;onSaved:(id:string)=>Promise<void>}){
 const {data,loading,error,load}=useData<FormData>(true);
 const [params]=useSearchParams();
 const kind=params.get('kind')||'move_off';
 if(params.has('edit')&&!initial)return <section className={box}><p>Reopen the returned request to edit the latest version.</p><button className={button} onClick={onClose}>Schedule requests</button></section>;
 return <section className="min-w-0 space-y-3 p-3 text-slate-900 dark:text-white">
  <button className={button} onClick={onClose}>← Schedule requests</button>
  {loading&&<p role="status">Loading your published dates and shifts…</p>}
  {error&&<p role="alert">{error} <button className={button} onClick={()=>void load()}>Retry</button></p>}
  {data&&(data.eligible?
   <RequestForm data={data} initial={initial} initialKind={Object.hasOwn(kinds,kind)?kind:'move_off'}
    initialCredit={params.get('credit')||''} initialDate={params.get('date')||''} onClose={onClose} onSaved={onSaved}/>:
   <p role="alert" className={box}>{missingReviewers}</p>)}
  <Link className="inline-flex min-h-11 items-center underline" to="/payroll/my-schedule">My published schedule</Link>
 </section>;
}

export default function ScheduleHelpPage(){
 const [params,setParams]=useSearchParams();
 const [editing,setEditing]=useState<Request|null>(null);
 const [notice,setNotice]=useState('');
 const {user}=useAuth();
 const close=()=>{setEditing(null);setParams({});};
 if(params.has('new'))return <div key={user?.id+params.toString()}><NewRequest initial={editing?.employee_id===user?.id&&params.get('edit')===editing?.id?editing:null}
  onClose={close} onSaved={async id=>{
   setEditing(null);setNotice('Submitted for supervisor approval. Your published schedule stays unchanged while pending.');
   setParams({request:id},{replace:true});
   window.dispatchEvent(new Event('attendance-updated'));
  }}/></div>;
 return <div key={user?.id}><RequestList notice={notice} clearNotice={()=>setNotice('')} edit={r=>{setEditing(r);setParams({new:'1',kind:r.kind,edit:r.id});}}/></div>;
}
function RequestList({notice,clearNotice,edit}:{notice:string;clearNotice:()=>void;edit:(r:Request)=>void}){
 const {data,error,loading,load}=useData();
 const [params,setParams]=useSearchParams();
 const [tab,setTab]=useState('requests');
 const [filter,setFilter]=useState(params.has('own')?'own':'all');
 const [search,setSearch]=useState('');
 const changed=async()=>{clearNotice();window.dispatchEvent(new Event('schedule-help-updated'));window.dispatchEvent(new Event('attendance-updated'));};
 const rows=(data?.requests||[]).filter(r=>(!params.get('request')||r.id===params.get('request'))&&(!search||[r.employeeName,r.unitName,r.reason].join(' ').toLowerCase().includes(search.toLowerCase()))&&(filter==='all'||filter==='own'&&r.isOwn||filter==='action'&&needsAction(r,data!.today)||filter===r.status));
 return <div className="space-y-5 p-4 text-slate-900 dark:text-white sm:p-6"><header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-3xl font-bold">Schedule and attendance help</h1><p className="mt-2 text-slate-600 dark:text-slate-300">Request changes to approved schedules and track replacement days off.</p></div><Link className={button} to="/payroll/attendance-requests">Attendance requests</Link></header>
 {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error} <button className="underline" onClick={()=>void load()}>Retry</button></p>}{notice&&<p role="status" className="rounded-xl bg-emerald-50 p-4 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">{notice}</p>}{loading&&<p role="status">Loading schedule requests…</p>}
 {data&&<><div className="grid gap-3 sm:grid-cols-3">{[['Awaiting your action',data.requests.filter(r=>needsAction(r,data.today)).length],['My available replacement days',data.credits.filter(c=>c.employee_id===data.actor&&c.state==='Available').length],['Need scheduling',data.credits.filter(c=>c.overdue).length]].map(([label,value])=><div className={box} key={label}><p>{label}</p><strong className="mt-2 block text-3xl">{value}</strong></div>)}</div>
 <div className="flex flex-wrap gap-3">{[['requests','Requests & approvals'],['credits','Replacement-off register']].map(([v,label])=><button className={tab===v?primary:button} key={v} onClick={()=>{clearNotice();setTab(v);setFilter('all');setParams({});}}>{label}</button>)}<Link className={button} to="/payroll/my-schedule">My published schedule</Link></div>
 {data.eligible?<Link className={primary+' inline-flex items-center'} to="?new=1">Request schedule change / replacement off</Link>:<p className={box}>{missingReviewers}</p>}
 {tab==='requests'?<><div className="flex flex-wrap gap-3"><label className="min-w-0 flex-1">Search name, unit or reason<input className={input} value={search} onChange={e=>setSearch(e.target.value)}/></label><label className="min-w-0 max-w-full">Show<select className={input} value={filter} onChange={e=>{clearNotice();setFilter(e.target.value);setParams({});}}><option value="all">All authorized requests</option><option value="own">My requests</option><option value="action">Awaiting my action</option>{Object.entries(statuses).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>{params.has('request')&&<button className={button} onClick={()=>{clearNotice();setParams({});}}>Show all requests</button>}</div>
 {!rows.length&&<p className={box}>No matching requests.</p>}{rows.map(r=><div key={r.id+':'+r.revision}><RequestCard request={r} today={data.today} onChanged={changed} onEdit={()=>edit(r)}/></div>)}</>:<section className={box}><h2 className="text-xl font-bold">Replacement-off register</h2><p className="my-2 text-sm text-slate-600 dark:text-slate-300">One verified full-day credit per worked rest day. Aim to schedule it within 14 days of the event; credits do not expire automatically. Only records you are authorized to see appear here.</p><div className="flex flex-wrap gap-3"><label className="min-w-0 flex-1">Search employee or unit<input className={input} value={search} onChange={e=>setSearch(e.target.value)}/></label><label>Status<select className={input} value={filter} onChange={e=>setFilter(e.target.value)}>{['all','Available','Pending approval','Scheduled','Taken','overdue'].map(v=><option key={v} value={v}>{v==='all'?'All credits':v==='overdue'?'Needs scheduling':v}</option>)}</select></label></div><div className="mt-4 overflow-x-auto"><table className="w-full text-left"><thead><tr>{['Employee / unit','Worked rest day','Replacement date','Status',''].map((v,i)=><th className="p-3" key={i}>{v}</th>)}</tr></thead><tbody>{data.credits.filter(c=>(!search||(c.employeeName+' '+c.unitName).toLowerCase().includes(search.toLowerCase()))&&(filter==='all'||filter===c.state||filter==='overdue'&&c.overdue)).map(c=><tr className="border-t dark:border-slate-700" key={c.id}><td className="p-3">{c.employeeName}<span className="block text-sm text-slate-500 dark:text-slate-400">{c.unitName}</span></td><td className="p-3">{c.work_date}<span className="block text-sm">1 day</span></td><td className="p-3">{c.offDate||'Not scheduled'}</td><td className="p-3">{c.state}{c.overdue&&<span className="block font-semibold text-amber-700 dark:text-amber-300">Needs scheduling</span>}</td><td className="p-3">{c.employee_id===data.actor&&c.state==='Available'?<button className={button} onClick={()=>{setParams({new:'1',kind:'use_credit',credit:c.id});}}>Choose off date</button>:<button className={button} onClick={()=>{setTab('requests');setFilter('all');setParams({request:c.reserved_by||c.source_id});}}>View request</button>}</td></tr>)}</tbody></table></div>{!data.credits.length&&<p className="mt-3">No verified replacement-off credits yet.</p>}</section>}
 </>}</div>;
}

export function RequestForm({data,initial,initialKind,initialCredit,initialDate='',onClose,onSaved}:{data:FormData;initialDate?:string;initial:Request|null;initialKind:string;initialCredit:string;onClose:()=>void;onSaved:(id:string)=>Promise<void>}){
 const [kind,setKind]=useState(initial?.kind||initialKind);const [date,setDate]=useState(initial?.work_date||initialDate);const [off,setOff]=useState(initial?.off_date||'');const [template,setTemplate]=useState(initial?.template_id||'');const [credit,setCredit]=useState(initial?.credit_id||initialCredit);const [reason,setReason]=useState(initial?.reason||'');const [coverage,setCoverage]=useState(initial?.coverage||'');const [evidence,setEvidence]=useState(initial?.evidence||'');const [hours,setHours]=useState(initial?.actual_minutes?String(initial.actual_minutes/60):'');const [busy,setBusy]=useState(false);const guard=useRef(false);const [error,setError]=useState('');
 const last=moveScheduleWeek(data.today,56);
 const days=(data.weeks||[]).flatMap(w=>personalScheduleDays(w,w.week)).filter(d=>d.date<=last);
 const rest=days.filter(d=>d.date>=data.today&&dayLabel(d)==='Rest day');
 const work=days.filter(d=>d.date>data.today&&dayLabel(d)==='Work');
 const credits=data.credits.filter(c=>c.employee_id===data.actor&&c.state==='Available');
 const options=(list:typeof days)=>list.map(d=><option key={d.date} value={d.date}>
  {new Date(d.date+'T04:00:00Z').toLocaleDateString('en-PH',{weekday:'short',month:'short',day:'numeric',year:'numeric',timeZone:'Asia/Manila'})}
  {' · '+d.entries.map(e=>e.name).join(', ')}
 </option>);
 const event=kind==='move_off'||kind==='work_off';
 const replacing=kind==='move_off'||kind==='use_credit';
 const prettyDate=(value:string)=>new Date(value+'T04:00:00Z').toLocaleDateString('en-PH',{timeZone:'Asia/Manila',weekday:'short',month:'short',day:'numeric'});
 const blocked=event&&!rest.length?'No published rest days in the next eight weeks. Ask your supervisor to check your schedule.':
  event&&!data.templates.length?'Ask your supervisor to make a working shift available for your unit.':
  replacing&&!work.length?'No future published workdays are available. Ask your supervisor to publish your next schedule.':
  kind==='use_credit'&&!credits.length?'You have no verified replacement days available. To swap two published dates, choose Change off.':'';
 const save=async(e:React.FormEvent)=>{e.preventDefault();if(guard.current)return;guard.current=true;setBusy(true);setError('');try{const c=credits.find(c=>c.id===credit);
 if(blocked)throw Error(blocked);
 if(event&&(!rest.some(d=>d.date===date)||!data.templates.some(t=>t.id===template)))throw Error('Select a published rest day and an available shift.');
 if(replacing&&!work.some(d=>d.date===off))throw Error('Choose a published workday for your new off.');
 if(kind==='use_credit'&&!c)throw Error('Select an available replacement day.');
 const id=await rpc('submit_schedule_help',{p_kind:kind,p_work_date:kind==='use_credit'?c?.work_date:date,p_off_date:['move_off','use_credit'].includes(kind)?off||null:null,p_template:['move_off','work_off'].includes(kind)?template||null:null,p_credit:kind==='use_credit'?credit||null:null,p_reason:reason,p_coverage:replacing?coverage:'',p_evidence:kind==='record_work'?evidence:'',p_minutes:kind==='record_work'?Math.round(Number(hours)*60):null,p_id:initial?.id||null});await onSaved(id);}catch(e){setError((e as Error).message);}finally{guard.current=false;setBusy(false);}};
 return <form className={box+' space-y-4'} onSubmit={save}><h1 className="text-xl font-bold">{initial?'Revise returned request':'New schedule request'}</h1><p>Supervisor: {data.managerName}. Your schedule stays the same until approval.</p><fieldset disabled={busy} className="min-w-0 space-y-4"><label className="block">What do you need?<select className={input} value={kind} onChange={e=>{setKind(e.target.value);setDate('');setError('');}}>{Object.entries(kinds).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
 {blocked&&<p role="status" className="rounded-lg bg-amber-50 p-3 text-amber-950">{blocked}</p>}
 {kind==='use_credit'?<label className="block">Available replacement day<select required className={input} value={credit} onChange={e=>setCredit(e.target.value)}><option value="">Select a verified credit</option>{credits.map(c=><option key={c.id} value={c.id}>1 day · Worked {c.work_date}</option>)}</select></label>:
 kind==='record_work'?<label className="block">Rest day already worked<input type="date" required className={input} value={date} max={data.today} onChange={e=>setDate(e.target.value)}/></label>:
 <label className="block">Current rest day you will work<select required className={input} value={date} onChange={e=>setDate(e.target.value)}><option value="">Choose a published rest day</option>{options(rest)}</select></label>}
 {['move_off','work_off'].includes(kind)&&<label className="block">Shift you will work<select required className={input} value={template} onChange={e=>setTemplate(e.target.value)}><option value="">Select working shift</option>{data.templates.map(t=><option key={t.id} value={t.id}>{t.name} · {t.flexible?'Flexible':t.start?.slice(0,5)+'–'+t.end?.slice(0,5)}</option>)}</select></label>}
 {['move_off','use_credit'].includes(kind)&&<><label className="block">New rest day<select required className={input} value={off} onChange={e=>setOff(e.target.value)}><option value="">Choose a published workday</option>{options(work)}</select></label><label className="block">Who will cover your work?<textarea required minLength={3} maxLength={1000} className={input} value={coverage} onChange={e=>setCoverage(e.target.value)}/></label></>}
 <label className="block">Reason for your request<textarea required minLength={3} maxLength={1000} className={input} value={reason} onChange={e=>setReason(e.target.value)}/></label>
 {kind==='record_work'&&<><label className="block">Actual hours worked, excluding unpaid breaks<input required type="number" min="0.02" max="23" step="any" className={input} value={hours} onChange={e=>setHours(e.target.value)}/></label><label className="block">Work evidence / confirmation reference<textarea required minLength={3} maxLength={2000} placeholder="Event record, attendance reference, supervisor confirmation or supporting link" className={input} value={evidence} onChange={e=>setEvidence(e.target.value)}/></label></>}
 {kind==='move_off'&&rest.some(d=>d.date===date)&&work.some(d=>d.date===off)&&<p className="rounded-xl bg-emerald-50 p-3 text-emerald-950" aria-live="polite">After approval, you’ll work on {prettyDate(date)} and rest on {prettyDate(off)}.</p>}
 <p className="text-sm text-slate-600 dark:text-slate-300">{kind==='move_off'?'Both dates are reviewed together. This moves your off and does not create an additional credit.':kind==='use_credit'?'Your credit is reserved during review. Compensatory off is separate from annual leave.':'Your supervisor confirms the work. HR then verifies a full qualifying day and eligibility before awarding a replacement day. Partial days require HR assessment.'}</p>
 {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}<div className="flex flex-wrap gap-3"><button disabled={!!blocked} className={primary}>{busy?'Submitting…':'Submit for supervisor approval'}</button><button type="button" className={button} onClick={onClose}>Cancel</button></div></fieldset></form>;
}

export function RequestCard({request:r,today,onChanged,onEdit}:{request:Request;today:string;onChanged:()=>Promise<void>;onEdit:()=>void}){
 const [note,setNote]=useState('');const [hours,setHours]=useState(r.actual_minutes?String(r.actual_minutes/60):'');const [evidence,setEvidence]=useState(r.evidence||'');const [eligible,setEligible]=useState(false);const [busy,setBusy]=useState(false);const guard=useRef(false);const [error,setError]=useState('');
 const act=async(action:string)=>{if(guard.current)return;guard.current=true;setBusy(true);setError('');try{await rpc('review_schedule_help',{p_id:r.id,p_revision:r.revision,p_action:action,p_note:note,p_minutes:hours?Math.round(Number(hours)*60):null,p_evidence:evidence,p_eligible:eligible});await onChanged();}catch(e){setError((e as Error).message);}finally{guard.current=false;setBusy(false);}};
 const actions:string[][]=[];
 if(r.isManager&&r.status==='pending_manager')actions.push(['approve','Approve request'],['return','Return for clarification'],['reject','Reject']);
 if(r.isOwn&&['pending_manager','returned'].includes(r.status))actions.push(['withdraw','Withdraw request']);
 if(r.isManager&&r.status==='authorized'){if(r.work_date<=today)actions.push(['confirm_work','Confirm actual work']);actions.push(['cancel_event','Cancel event entitlement']);}
 if(r.isHr&&r.status==='pending_hr')actions.push(['verify_credit','Verify and grant 1 replacement day'],['reject','Decline credit / record HR treatment']);
 if((r.isManager||r.isHr)&&r.status==='scheduled'){if(r.off_date&&r.off_date<=today)actions.push(['taken','Confirm off was taken']);if(r.isHr||r.off_date&&r.off_date>=today)actions.push(['cancel_off','Confirm unused / release credit']);}
 return <article className={box+' space-y-4'}><div className="flex flex-wrap justify-between gap-2"><div><h2 className="text-xl font-bold">{r.employeeName}</h2><p className="text-sm text-slate-500 dark:text-slate-400">{r.unitName} · {kinds[r.kind]}</p></div><strong className="text-violet-700 dark:text-violet-300">{statuses[r.status]}</strong></div><dl className="grid gap-3 sm:grid-cols-2">{[[r.kind==='move_off'?'Work on (original rest day)':'Event / worked rest day',r.work_date],[r.kind==='move_off'?'New rest day':'Replacement off',r.off_date||'To be scheduled after verification'],...(r.requestedShift?[["Requested working shift",r.requestedShift.name+' · '+(r.requestedShift.flexible?'Flexible':r.requestedShift.start?.slice(0,5)+'–'+r.requestedShift.end?.slice(0,5))]]:[]),['Reason',r.reason],['Coverage',r.coverage||'—'],['Supervisor',r.managerName],...(r.kind==='work_off'||r.kind==='record_work'?[['Actual work',r.actual_minutes?r.actual_minutes/60+' hours':'Awaiting confirmation']]:[])].map(([l,v])=><div key={l}><dt className="text-sm text-slate-500 dark:text-slate-400">{l}</dt><dd className="whitespace-pre-wrap break-words">{v}</dd></div>)}</dl>{r.evidence&&<p className="whitespace-pre-wrap break-words">Work evidence: {r.evidence}</p>}
 <details><summary className="cursor-pointer font-semibold">Original approved schedule & decision history</summary><div className="mt-3 space-y-3"><p>Event date: {(r.original.work||[]).map(x=>x.name+(x.kind==='work'?' '+x.start?.slice(0,5)+'–'+x.end?.slice(0,5):'')).join('; ')||'No snapshot'}</p>{r.off_date&&<p>Replacement date originally: {(r.original.off||[]).map(x=>x.name).join('; ')}</p>}{r.history.map((h,i)=><p className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800" key={i}><strong>{h.actorName} · {h.action.replaceAll('_',' ')}</strong><span className="block">{new Date(h.at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})} · {h.note}</span></p>)}</div></details>
 {r.isOwn&&r.status==='returned'&&<button className={primary} onClick={onEdit}>Revise and resubmit</button>}
 {!!actions.length&&<fieldset disabled={busy} className="space-y-3 border-t pt-4 dark:border-slate-700"><label className="block">Decision / confirmation note (at least 3 characters)<textarea className={input} maxLength={1000} value={note} onChange={e=>setNote(e.target.value)} placeholder="Record your decision and any evidence checked"/></label>
 {r.isManager&&r.status==='authorized'&&<><label className="block">Actual hours worked, excluding unpaid breaks<input className={input} type="number" step="any" min="0.02" max="23" value={hours} onChange={e=>setHours(e.target.value)}/></label><label className="block">Work evidence / confirmation reference<textarea className={input} value={evidence} maxLength={2000} onChange={e=>setEvidence(e.target.value)}/></label><p className="text-sm">Cancelling the entitlement does not rewrite a published event shift. Submit a schedule revision if the shift also needs changing.</p></>}
 {r.isHr&&r.status==='pending_hr'&&<label className="flex gap-3 rounded-xl border p-4"><input type="checkbox" checked={eligible} onChange={e=>setEligible(e.target.checked)}/><span>I verified a full qualifying day of work and this manager’s exemption / contractual eligibility for one paid replacement day. This does not replace any legally required premium pay.</span></label>}
 {r.status==='scheduled'&&<p className="text-sm">Confirm taken only after checking the off was actually used. Releasing a past unused day requires HR confirmation; historical attendance remains unchanged.</p>}
 <div className="flex flex-wrap gap-3">{actions.map(([action,label])=><button key={action} className={action==='approve'||action==='verify_credit'?primary:button} disabled={busy||note.trim().length<3||(action==='verify_credit'&&!eligible)} onClick={()=>void act(action)}>{busy?'Saving…':label}</button>)}</div></fieldset>}{error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}</article>;
}
