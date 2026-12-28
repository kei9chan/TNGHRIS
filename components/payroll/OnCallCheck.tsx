import React,{useState} from 'react';
import {supabase} from '../../services/supabaseClient';
import {loadBuilder} from '../../services/scheduleBuilderService';
import {getScheduleWeek} from '../../services/schedulePublicationService';
import {groupTime} from './ApprovedTime';
import {report,minute} from './StaffingCoverage';
import type {ManpowerCoverageDay} from '../../types';

type Line={date:string;dept:string;name:string;shift:string;need:number;reported:number;ask:number};
type Props={unit:string;days:ManpowerCoverageDay[];exclude?:string};
const add=(d:string,n:number)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
const clock=(n:number)=>new Date(n*60000).toISOString().slice(11,16);
export function span4(raw:string){
 const parts=raw.trim().split(/\s*(?:[-–—]|to)\s*/i);
 const [a,b]=parts.map(minute);
 if(parts.length!==2||!Number.isFinite(a+b)||a===b||/[ap]m/i.test(parts[0])!==/[ap]m/i.test(parts[1])||
 (!/[ap]m/i.test(raw)&&(parts.some(v=>!v.includes(':'))||(a>b&&a<720))))return null;
 return [a,b<a?b+1440:b];
}
export function compareLine(line:Line,others:Line[],slots:any[],scheduled:(day:string,time:string)=>number|null){
 const range=span4(line.shift);
 if(!range||!line.dept)return ['Check the department and shift time before relying on coverage.'];
 const [start,end]=range;
 const points=new Set([start,Math.floor((start+end)/2),end-1]);
 const notes=new Set<string>();
 const relevant=slots.filter(s=>s.dept===line.dept&&[line.date,add(line.date,-1),add(line.date,1)].includes(s.day_key));
 for(const s of [...relevant,...others.filter(x=>x!==line&&x.dept===line.dept).map(x=>({day_key:x.date,shift:x.shift,state:'Here',slots:x.ask}))]){
  const span=span4(s.shift||'');
  if(!span||!Number.isInteger(+s.slots)||+s.slots<=0){notes.add('Check entries with unclear times or headcounts.');continue}
  const delta=(Date.parse(s.day_key)-Date.parse(line.date))/60000;
  const lo=Math.max(start,span[0]+delta),hi=Math.min(end,span[1]+delta);
  if(lo>=hi)continue;
  if(s.state==='Here')notes.add('Another line in this request overlaps. Check for duplicate staffing.');
  else{
   points.add(lo);points.add(hi-1);
   if(lo>start)points.add(lo-1);
   if(hi<end)points.add(hi);
  }
 }
 const checks=[...points].sort((a,b)=>a-b).map(n=>{
  const day=add(line.date,Math.floor(n/1440)),time=clock(n);
  const staff=scheduled(day,time);
  let approved=0,pending=0;
  for(const s of relevant){
   const span=span4(s.shift||''),m=n+(Date.parse(line.date)-Date.parse(s.day_key))/60000;
   if(!span||m<span[0]||m>=span[1]||!Number.isInteger(+s.slots)||+s.slots<=0)continue;
   if(s.state==='Approved')approved+=+s.slots;
   if(s.state==='Pending')pending+=+s.slots;
  }
  if(pending)notes.add('Another pending request overlaps. Check for duplication.');
  if(approved)notes.add('Approved slots overlap. Check whether they are included in the reported count.');
  if(staff===null)notes.add('Published coverage incomplete or unavailable. Verify the roster manually.');
  else if(staff!==line.reported)notes.add('Published staffing differs from the reported headcount.');
  const balance=staff===null?null:staff+approved+line.ask-line.need;
  return (n>=1440?'Next day ':'')+time+' · '+(staff??'Unknown')+' scheduled · '+approved+' approved · '+pending+' pending'+
   (balance===null?'':' · '+(balance<0?-balance+' short':balance>0?balance+' above target':'at target')+' if approved');
 });
 return [...notes,...checks];
}
async function inspect(unit:string,exclude:string|undefined,lines:Line[],date:string,all:Line[]){
 const week=add(date,-((new Date(date).getUTCDay()+6)%7));
 const scope=`business_unit:${unit}` as const;
 const {data:slots,error}=await supabase.rpc('other_on_call_slots',{p_unit:unit,p_week:date,p_exclude:exclude||null});
 if(error||!Array.isArray(slots)||slots.length>=1000)throw Error();
 const cache=new Map<string,(dept:string,d:string,t:string)=>number|null>();
 for(const w of [week,...(date===add(week,6)&&lines.some(x=>(span4(x.shift)?.[1]||0)>1440)?[add(week,7)]:[])]){
  try{
   const builder=await loadBuilder(scope,w);
   const people=builder.people.filter((e:any)=>e.business_unit_id===unit&&e.status==='Active'&&lines.some(l=>l.dept===e.department_id))
    .map((e:any)=>({id:e.id,departmentId:e.department_id,status:e.status,name:'',dateHired:e.date_hired?new Date(e.date_hired+'T00:00'):undefined,endDate:e.end_date?new Date(e.end_date+'T00:00'):undefined}));
   if(!people.length)continue;
   const {data,error}=await supabase.rpc('builder_approved_time',{p_scope:scope,p_week:w});
   if(error||!Array.isArray(data))continue;
   const props={...groupTime(data,w),people,statuses:builder.statuses,department:'all',targets:[],week:w,blocked:false,unit,partial:false};
   const rows:Awaited<ReturnType<typeof getScheduleWeek>>=[];
   for(const start of [w,...(date===w||add(date,1)===w?[add(w,-7)]:[])])
    for(let i=0;i<people.length;i+=100)rows.push(...await getScheduleWeek(people.slice(i,i+100).map((e:any)=>e.id),start));
   cache.set(w,(dept,d,t)=>{
    const subset=people.filter((e:any)=>e.departmentId===dept);
    if(!subset.length||subset.some((e:any)=>!rows.some(r=>r.employeeId===e.id&&r.activeVersion&&r.before?.some(x=>x.date===d))))return null;
    const r=report({...props,people:subset},rows,[],d,t);
    return r.review.length?null:r.active.length;
   });
  }catch{ /* The roster may be outside the reviewer's permissions. */ }
 }
 return lines.map(l=>compareLine(l,all,slots,(d,t)=>cache.get(d>add(week,6)?add(week,7):week)?.(l.dept,d,t)??null));
}
function DayCheck({lines,unit,exclude,all}:{all:Line[];lines:Line[];unit:string;exclude?:string}){
 const [state,set]=useState<string[][]|'busy'|'failed'|null>(null);
 const date=lines[0].date;
 async function run(){set('busy');try{set(await inspect(unit,exclude,lines,date,all))}catch{set('failed')}}
 return <div className="my-2">
 <button type="button" disabled={state==='busy'} onClick={run} className="rounded-lg border border-indigo-400 px-3 py-2 font-semibold">{state==='busy'?'Checking':state?'Recheck':'Check coverage'} · {date}</button>
 <div aria-live="polite">{state==='failed'?<p>Check unavailable. Verify manually or retry.</p>:Array.isArray(state)&&state.map((list,i)=><div key={i} className="mt-2 rounded-lg border border-slate-400/40 p-2">
 <b>{lines[i].name} · {lines[i].shift} · {lines[i].need} required · {lines[i].reported} reported · +{lines[i].ask} requested</b>
 {list.map((s,j)=><p key={j} className={/^(Next day )?\d\d:/.test(s)?'py-1':'my-1 rounded bg-amber-100 p-1 text-amber-950'}>{s}</p>)}</div>)}</div></div>
}
export function OnCallCheck({days,unit,exclude}:Props){
 const lines=days.filter(d=>d.coverageRequired&&d.date).flatMap(d=>d.items.filter(i=>Number(i.onCallNeeded)>0).map(i=>({
 date:d.date,dept:i.departmentId||'',name:i.departmentName||'Department',shift:i.shiftTime||'',need:Number(i.requiredFte),reported:Number(i.reportingFte),ask:Number(i.onCallNeeded)
 })));
 if(!unit||!lines.length)return null;
 return <section className="my-3 rounded-xl border border-indigo-400/50 p-3 text-sm">
 <h3 className="font-bold">On-call staffing check</h3>
 <p>Advisory only. Samples visible published schedules at shift start, midpoint, last minute and on-call changes. Estimates include other approved slots and this line. Pending slots are excluded. Recheck before deciding.</p>
 {[...new Set(lines.map(l=>l.date))].map(date=><DayCheck all={lines} key={JSON.stringify([unit,exclude,lines,date])} unit={unit} exclude={exclude} lines={lines.filter(l=>l.date===date)}/>)}
 </section>
}