import React,{useEffect,useState} from 'react';
import {supabase} from '../../services/supabaseClient';
import {getScheduleWeek,SchedulePublication} from '../../services/schedulePublicationService';
import {useHolidayPlans} from './HolidayPlanning';

type Slot={day_key:string;dept:string;label:string;shift:string;state:string;slots:string;target:string};
type Employee={id:string;name:string;position?:string;department?:string;departmentId?:string;status:string;dateHired?:Date;endDate?:Date};
type Props={
 unit:string;department:string;partial:boolean;week:string;people:Employee[];blocked:boolean;
 badges:Map<string,string[]>;statuses:{employee_id:string;work_date:string;tag:string|null}[];
 leaves:{employeeId:string;startDate:Date;endDate:Date;startTime?:string;endTime?:string}[];
 targets:{date:string;role:string;area:string;name:string;minimum:number}[];
};
const plus=(day:string,n:number)=>new Date(Date.parse(day)+86400000*n).toISOString().slice(0,10);
export function minute(raw:string){
 const m=/^(\d{1,2})(?::(\d\d)(?::00)?)?\s*(am|pm)?$/i.exec(raw.trim());
 if(!m)return NaN;
 const h=+m[1],mm=Number(m[2]||0);
 if(mm>59||h>23||(m[3]&&(!h||h>12)))return NaN;
 return (m[3]?h%12+(/pm/i.test(m[3])?12:0):h)*60+mm;
}
export function covers(raw:string,t:number){
 const pair=(raw||'').split(/\s*(?:[-–—]|to)\s*/i);
 const [a,b]=pair.map(minute);
 if(pair.length!==2||!Number.isFinite(a+b)||a===b||
 /[ap]m/i.test(pair[0])!==/[ap]m/i.test(pair[1])||
 (a>b&&a<720&&!/[ap]m/i.test(raw)))return null;
 return a<=t&&t<(b<a?1440+b:b);
}
export function report(p:Props,rows:SchedulePublication[],slots:Slot[],day:string,time:string){
 const t=minute(time),date=new Date(day+'T00:00:00'),prev=plus(day,-1);
 const groups=new Map<string,{name:string;staff:string[];approved:number;pending:number;targets:number[]}>();
 function group(id:string,label:string){
  if(!groups.has(id))groups.set(id,{name:label||'Unassigned',staff:[],approved:0,pending:0,targets:[]});
  return groups.get(id)!;
 }
 const active:{person:Employee;area?:string}[]=[],review:string[]=[],away:string[]=[];
 for(const e of p.people){
  if(e.status!=='Active'||e.dateHired&&date<e.dateHired||e.endDate&&date>e.endDate)continue;
  const g=group(e.departmentId||'',e.department||'');
  const tag=p.statuses.find(s=>s.employee_id===e.id&&s.work_date===day)?.tag;
  const labels=p.badges.get(e.id+'|'+day)||[];
  const leave=p.leaves.some(l=>l.employeeId===e.id&&date>=l.startDate&&date<=l.endDate&&
    (!l.startTime||!l.endTime||covers(l.startTime+'-'+l.endTime,t)!==false));
  if(leave||tag&&tag!=='skeletal'||labels.some(l=>/^(WFH|Official business|Work from home)/i.test(l)&&covers(l.split(' · ').pop()!,t)!==false)){
   away.push(e.name+' · '+(leave?'Leave / offset':tag||'Off-site'));continue;
  }
  const shifts=rows.filter(r=>r.employeeId===e.id&&r.activeVersion).flatMap(r=>r.before||[])
    .filter(s=>s.kind==='work'&&!/^holidays?$/i.test((s.name||'').trim())&&(s.date===day||s.date===prev));
  const shift=shifts.find(s=>!s.flexible&&covers(s.start+'-'+s.end,t+(s.date===prev?1440:0))&&
    !(s.date===prev&&p.statuses.some(x=>x.employee_id===e.id&&x.work_date===prev&&x.tag&&x.tag!=='skeletal')));
  const ot=labels.filter(l=>/^OT\b/i.test(l)).map(l=>covers(l.split(' · ').pop()!,t));
  if(shift||ot.includes(true)){
   g.staff.push(e.name);active.push({person:e,area:(shift as any)?.areaId});
  }else if(ot.includes(null)||shifts.some(s=>s.date===day&&(s.flexible||covers(s.start+'-'+s.end,t)===null)))review.push(e.name+' · check hours');
 }
 for(const s of slots){
  if((p.department!=='all'&&p.department!==s.dept)||![day,prev].includes(s.day_key))continue;
  const hit=covers(s.shift,t+(s.day_key===prev?1440:0));
  if(hit===false)continue;
  if(!hit||!s.dept||!s.slots||!Number.isInteger(+s.slots)||+s.slots<0){review.push((s.label||'On-call')+' · '+(s.shift||'check shift'));continue;}
  if(p.partial&&!groups.has(s.dept))continue;
  const g=group(s.dept,s.label);
  if(s.state==='Pending')g.pending+=+s.slots;
  if(s.state==='Approved'){
   g.approved+=+s.slots;
   if(+s.target>0)g.targets.push(+s.target);
  }
 }
 return {groups:[...groups.values()],active,review,away};
}
const button='rounded-lg border border-slate-400/50 p-2 text-sm';
export function StaffingCoverage(p:Props){
 const plans=useHolidayPlans();
 const [open,toggle]=useState(false),[day,pick]=useState(p.week),[time,set]=useState('12:00'),[attempt,retry]=useState(0);
 const [data,save]=useState<{rows:SchedulePublication[];slots:Slot[]}|null>(null),[failed,fail]=useState(false);
 const ids=p.people.map(e=>e.id).sort().join(',');
 useEffect(()=>{
  if(!open||!ids||p.unit==='all'||!p.unit)return;
  let live=true;
  save(null);fail(false);
  async function load(){
   const rows:SchedulePublication[]=[];
   const list=ids.split(',');
   for(const start of [p.week,plus(p.week,-7)])for(let i=0;i<list.length;i+=100){
    if(!live)return;
    rows.push(...await getScheduleWeek(list.slice(i,i+100),start));
   }
   const {data,error}=await supabase.rpc('staffing_slots_for_week',{p_unit:p.unit,p_week:p.week});
   if(error||!Array.isArray(data)||data.length>=1000)throw Error();
   if(live)save({rows,slots:data});
  }
  load().catch(()=>{if(live)fail(true)});
  return ()=>{live=false};
 },[open,ids,p.unit,p.week,attempt]);
 const result=data&&time&&!p.blocked?report(p,data.rows,data.slots,day,time):null;
 return <section className="my-3 rounded-xl border border-slate-400/40 p-3 text-sm">
 <button type="button" aria-expanded={open} onClick={()=>toggle(!open)} className="font-bold">{open?'▾':'▸'} Staffing coverage</button>
 {open&&(!ids||!p.unit||p.unit==='all'?<p>Select one business unit with visible employees.</p>:<>
 <div className="my-3 flex flex-wrap items-center gap-2">
 {Array.from({length:7},(_,i)=>plus(p.week,i)).map(d=><button type="button" key={d} aria-pressed={day===d} className={button+(day===d?' bg-violet-700 text-white':'')} onClick={()=>pick(d)}>{d.slice(5)} {plans.some(h=>h.date===d&&h.unit===p.unit)&&' · HOLIDAY'}</button>)}
 <label>Coverage at <input className={button+' bg-transparent'} type="time" value={time} onChange={e=>set(e.target.value)}/></label>
 <button type="button" className={button} onClick={()=>retry(a=>a+1)}>Refresh coverage</button></div>
 <p>Published shifts and timed OT in this view. Approved on-call slots are planned, not attendance. Pending slots are excluded. Only requests you can access appear.</p>
 {p.partial&&<p>Filtered roster · On-call slots cover the department. Combined totals and gaps hidden.</p>}
 {failed?<p role="alert">Coverage unavailable. Refresh to retry.</p>:!result?<p>{p.blocked?'Check schedule and request data first.':time?'Checking shifts…':'Select a time.'}</p>:<>
 {plans.filter(h=>h.date===day&&h.unit===p.unit&&h.required!==null).map(h=><p key={h.event} className="my-2 rounded bg-amber-100 p-2 text-amber-950">{h.title} · Holiday duty plan for the day · {h.people.filter(x=>x.ready&&h.selected.includes(x.employee)).length} / {h.required??'target unset'} selected and ready</p>)}
 <strong className="block my-2">{result.active.length} scheduled on site at {time}</strong>
 <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{result.groups.map((g,i)=>{
 const total=g.staff.length+g.approved,target=g.targets.length===1?g.targets[0]:null;
 return <div className="rounded-lg border border-slate-400/40 p-3" key={i}><b>{g.name} · {g.staff.length} scheduled</b>
 <p>{g.approved} approved on-call · {g.pending} pending</p>
 {!p.partial&&<strong className={target&&target>total?'text-orange-600 dark:text-orange-300':''}>{total} planned · {target?target+' required · '+Math.max(0,target-total)+' short':g.targets.length?'Check overlapping targets':'Target unset'}</strong>}
 {!!g.staff.length&&<details><summary>View staff</summary>{g.staff.join(', ')}</details>}</div>})}</div>
 {!p.partial&&p.department==='all'&&p.targets.filter(x=>x.date===day).map((x,i)=><p key={i}>{x.name} · {x.role} · {result.active.filter(a=>a.area===x.area&&a.person.position===x.role).length} assigned at {time} / {x.minimum} daily minimum</p>)}
 {!!result.review.length&&<p role="alert">Incomplete coverage · Verify {result.review.join(', ')}</p>}
 {!!result.away.length&&<details><summary>{result.away.length} unavailable or off-site</summary>{result.away.join(', ')}</details>}
 </>}</>)}</section>
}
