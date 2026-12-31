import React, {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {supabase} from '../../services/supabaseClient';
import ScheduleTaskCard, {ScheduleTaskData} from '../../components/payroll/ScheduleTaskCard';
import {useAuth} from '../../hooks/useAuth';

type Task=ScheduleTaskData;
const box='mb-5 rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white';
const input='min-h-11 rounded-lg border border-slate-300 bg-white p-2 text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white';
const button='inline-flex min-h-11 items-center justify-center rounded-lg bg-violet-600 px-4 py-2 font-semibold text-white disabled:opacity-50';
const date=(s:string)=>new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric',year:'numeric'}).format(new Date(s.length===10?s+'T00:00:00+08:00':s));
const deadline=(s:string)=>new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',weekday:'long',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(s));
const scheduleLink=(t:Task)=>`/payroll/timekeeping?week=${t.week}&manager=${t.managerId}`;
async function call(name:string,args:Record<string,unknown>={}){const {data,error}=await supabase.rpc(name,args);if(error)throw new Error(error.message);return data;}

export function ScheduleTask({week,manager,refresh=0,details=false,onReviewPublish,reviewDisabled=false}:{week?:string;manager?:string;refresh?:number;details?:boolean;onReviewPublish?:()=>void;reviewDisabled?:boolean}){
 const {user}=useAuth();
 const key=JSON.stringify([user?.id,week,manager]);
 const [result,setResult]=useState<{key:string;task:Task|null;error:string}|null>(null),[retry,setRetry]=useState(0);
 useEffect(()=>{let active=true,sequence=0;
  const load=async()=>{const request=++sequence;try{const task=await call('get_schedule_compliance',{p_week:week||null,p_manager:manager||null});if(active&&request===sequence)setResult({key,task,error:''});}catch(e){if(active&&request===sequence)setResult({key,task:null,error:(e as Error).message});}};
  if(user?.id){void load();window.addEventListener('focus',load);}
  return()=>{active=false;window.removeEventListener('focus',load);};
 },[key,refresh,retry]);
 if(!user)return null;
 const current=result?.key===key?result:null;
 if(current?.error)return <div className={box} role="alert">Schedule task could not be checked: {current.error} <button className="min-h-11 underline" onClick={()=>setRetry(v=>v+1)}>Retry</button></div>;
 if(!current?.task)return <p role="status">Checking this week’s schedule progress…</p>;
 return <ScheduleTaskCard task={current.task} details={details} onRefresh={()=>setRetry(v=>v+1)} onReviewPublish={onReviewPublish} reviewDisabled={reviewDisabled}/>;
}

export default function CompliancePage(){
 const [deliveries,setDeliveries]=useState<any[]>([]),[notice,setNotice]=useState('');
 const [week,setWeek]=useState(''),[data,setData]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
 const [bu,setBu]=useState(''),[manager,setManager]=useState(''),[status,setStatus]=useState('');
 const [days,setDays]=useState(2),[time,setTime]=useState('23:59'),[reason,setReason]=useState('');
 const [employee,setEmployee]=useState(''),[from,setFrom]=useState(''),[until,setUntil]=useState(''),[exempt,setExempt]=useState(true),[exemptionReason,setExemptionReason]=useState('');
 useEffect(()=>{let active=true;setError('');void call('get_schedule_compliance_report',{p_week:week||null}).then(x=>{if(active){setData(x);setDays(x.settings.days_before);setTime(x.settings.deadline_time.slice(0,5));}}).catch(e=>{if(active){setData(null);setError(e.message);}});return()=>{active=false;};},[week,revision]);
 useEffect(()=>{let active=true;void call('get_schedule_compliance_deliveries').then(x=>{if(active)setDeliveries(x);}).catch(()=>{});return()=>{active=false;};},[revision]);
 async function save(name:string,args:Record<string,unknown>){setBusy(true);setError('');setNotice('');try{await call(name,args);setNotice(name==='request_schedule_compliance_reminder'?'Reminder queued for the next daily email run.':'Saved successfully.');setRevision(x=>x+1);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 const rows:Task[]=data?.rows||[];
 const units=[...new Set(rows.flatMap(r=>r.employees.map(e=>e.businessUnit)).filter(Boolean))].sort();
 const people=[...new Map(rows.flatMap(r=>r.employees).map(e=>[e.id,e])).values()];
 const filtered=rows.filter(r=>(!manager||r.managerId===manager)&&(!bu||r.employees.some(e=>e.businessUnit===bu))&&(!status||(status==='Exempt'?r.exempt>0:r.status===status)));
 return <main><h1 className="mb-4 text-2xl font-bold">Schedule Compliance</h1><SuspensionStatusReport />{error&&<p className={`${box} text-red-700 dark:text-red-300`} role="alert">{error}</p>}
 {notice&&<p role="status" className={box}>{notice}</p>}
 {!data?<p>{error?'Access could not be loaded.':'Loading authorized schedule compliance…'}</p>:<>
 <details className={box}><summary>Email delivery history</summary><p className="my-2 text-sm">Daily at 8 AM Philippine time. Sent means accepted by the email provider. Up to five retries use the same delivery key.</p>{deliveries.map((d,i)=><p className="py-2" key={i}>{d.recipient} · {d.week} · {d.event} · {d.status} · {d.attempts} attempts {d.error&&`· ${d.error}`}</p>)}</details>
 <section className={box}><div className="flex flex-wrap gap-5">{[['Required',rows.filter(r=>r.required>0).length],['Completed',rows.filter(r=>r.status==='Completed').length],['In progress',rows.filter(r=>r.completed>0&&r.remaining>0).length],['Overdue',rows.filter(r=>r.status==='Overdue').length],['No scheduling required',rows.filter(r=>!r.required).length],['Employees missing schedules',rows.reduce((n,r)=>n+r.remaining,0)]].map(([label,n])=><p key={label}><strong className="block text-2xl">{n}</strong>{label}</p>)}</div>
 <details className="mt-4"><summary>Completion by business unit</summary>{units.map(unit=>{const es=people.filter(e=>e.businessUnit===unit&&!e.exempt);return <p key={unit}>{unit}: {es.filter(e=>e.complete).length} of {es.length} · {es.length?Math.round(100*es.filter(e=>e.complete).length/es.length):0}%</p>;})}</details></section>
 <section className={box}><div className="flex flex-wrap gap-3"><label>Schedule week <input className={input} type="date" value={week} onChange={e=>setWeek(e.target.value)}/></label><select aria-label="Business unit" className={input} value={bu} onChange={e=>setBu(e.target.value)}><option value="">All business units</option>{units.map(u=><option key={u}>{u}</option>)}</select><select aria-label="Manager" className={input} value={manager} onChange={e=>setManager(e.target.value)}><option value="">All managers</option>{rows.map(r=><option key={r.managerId} value={r.managerId}>{r.managerName}</option>)}</select><select aria-label="Status" className={input} value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option>{['Not Started','In Progress','Completed','Due Today','Due Tomorrow','Overdue','Exempt','No Scheduling Required'].map(s=><option key={s}>{s}</option>)}</select></div></section>
 {filtered.map(r=><section className={box} key={r.managerId}><div className="flex flex-wrap justify-between gap-3"><h2 className="text-lg font-bold">{r.managerName} · {r.status}</h2><span>{r.completed}/{r.required} · {r.percentage}%</span></div><p>{date(r.week)} · Deadline {deadline(r.deadline)} Philippine time</p><p>{[...new Set(r.employees.filter(e=>!e.exempt).map(e=>e.businessUnit))].join(' · ')}</p><div className="my-3 flex gap-3"><Link className={button} to={scheduleLink(r)}>Open Schedule Manager</Link><button className={button} disabled={busy||!r.remaining} onClick={()=>save('request_schedule_compliance_reminder',{p_manager:r.managerId,p_week:r.week})}>Send Reminder</button></div><details><summary>Employees and missing dates · {r.exempt} excluded</summary>{r.employees.filter(e=>!e.exempt).map(e=><p className="mt-2" key={e.id}><strong>{e.name}</strong> · {e.businessUnit} · {e.frozen?'HR review required':e.submission==='Pending'?'Submitted for review':e.complete?'Saved':e.missingDates.join(', ')} · {e.publication}</p>)}{!r.employees.some(e=>!e.exempt)&&<p className="mt-2 text-sm">No employees require schedules for this week.</p>}</details></section>)}
 <section className={box}><h2 className="text-lg font-bold">HR scheduling controls</h2><p className="mb-3">Deadline changes apply to newly opened periods. Existing deadlines and payroll rules stay unchanged.</p><div className="flex flex-wrap gap-3"><label>Days before Monday <input className={input} type="number" min={1} max={7} value={days} onChange={e=>setDays(Number(e.target.value))}/></label><label>Philippine time <input className={input} type="time" value={time} onChange={e=>setTime(e.target.value)}/></label><input className={input} aria-label="Deadline change reason" placeholder="Change reason" value={reason} onChange={e=>setReason(e.target.value)}/><button className={button} disabled={busy||reason.trim().length<3} onClick={()=>save('save_schedule_compliance_setting',{p_days:days,p_time:time,p_reason:reason})}>Save deadline</button></div><p className="mt-2 text-sm">Last changed: {date(data.settings.changed_at)} · {data.settings.changed_by||'Default configuration'}</p>
 <h3 className="mt-6 font-bold">Scheduling exemption</h3><div className="mt-3 flex flex-wrap gap-3"><select className={input} aria-label="Employee" value={employee} onChange={e=>setEmployee(e.target.value)}><option value="">Select employee</option>{people.map(e=><option key={e.id} value={e.id}>{e.name} · {e.businessUnit}</option>)}</select><label>Effective date <input className={input} type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>Expiry (optional) <input className={input} type="date" value={until} onChange={e=>setUntil(e.target.value)}/></label><select className={input} aria-label="Exemption action" value={String(exempt)} onChange={e=>setExempt(e.target.value==='true')}><option value="true">Grant exemption</option><option value="false">Remove exemption</option></select><input className={input} aria-label="Exemption reason" placeholder="Required reason" value={exemptionReason} onChange={e=>setExemptionReason(e.target.value)}/><button className={button} disabled={busy||!employee||!from||exemptionReason.trim().length<3} onClick={()=>save('save_schedule_exemption',{p_employee:employee,p_from:from,p_to:until||null,p_exempt:exempt,p_reason:exemptionReason})}>Record HR decision</button></div>
 <details className="mt-4"><summary>Exemption audit history</summary>{data.exemptions.map((e:any)=><p className="mt-2" key={e.id}>{people.find(p=>p.id===e.employee_id)?.name||e.employee_id} · {e.exempt?'Granted':'Removed'} · {e.effective_from} to {e.effective_to||'No expiry'} · {e.reason} · {date(e.approved_at)}</p>)}</details></section>
 </> }</main>;
}
import SuspensionStatusReport from '../../components/payroll/SuspensionStatusReport';
