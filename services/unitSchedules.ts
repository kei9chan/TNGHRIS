import {useCallback,useEffect,useState} from 'react';
import {Role} from '../types';
import {employeeHelpRead} from './employeeHelpRead';
import {myPublishedWeeks,useScheduleRefresh} from './myPublishedWeeks';
import {moveScheduleWeek,personalScheduleDays} from './personalSchedule';

export function isUnitManager(user?:{role:Role;roles?:Role[]}|null){
 return !!user && [user.role,...(user.roles||[])].includes(Role.BusinessUnitManager);
}

type Entry=ReturnType<typeof personalScheduleDays>[number]['entries'][number] & {area?:string};
export type Day={date:string;entries:Entry[];events:string[]};
type Shift={date:string;kind:string;area?:string;start:string;end:string;endDayOffset:number;flexible:boolean;paidMinutes:number;compensatory:boolean};
type Availability={from:string;to:string;label:string;start?:string;end?:string};
type Person={id:string;name:string;department:string;position:string;direct:boolean;canEdit:boolean;entries:Shift[];events:Availability[]};
type Roster={viewer:string;unit:string;units:{id:string;name:string}[];people:Person[]};

export const todayPH=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
export const firstOfMonth=(date:string)=>date.slice(0,7)+'-01';
export const nextMonth=(first:string)=>firstOfMonth(moveScheduleWeek(first,31));
export const monday=(date:string)=>moveScheduleWeek(date,-((new Date(date+'T12:00Z').getUTCDay()+6)%7));
export const formatDay=(date:string,options:Intl.DateTimeFormatOptions={weekday:'short',month:'short',day:'numeric'})=>
 new Date(date+'T12:00Z').toLocaleDateString('en-PH',{...options,timeZone:'Asia/Manila'});

export async function unitSchedule(viewer:string,start:string,unit:string|null,employee:string|null=null){
 const data=await employeeHelpRead<Roster>('get_unit_published_schedule',{p_start:start,p_unit:unit,p_employee:employee});
 if(data.viewer!==viewer || !data.unit || (unit && unit!==data.unit) || !data.units.some(u=>u.id===data.unit)
   || !Array.isArray(data.people) || (employee && (data.people.length!==1 || data.people[0].id!==employee))){
  throw Error('Schedule unavailable');
 }
 return data;
}

export function unitDay(person:Person,date:string):Day{
 const entries=person.entries.filter(e=>e.date===date).map(e=>({
  kind:e.kind,area:e.area,compensatory:e.compensatory,
  name:e.kind==='rest'?(e.compensatory?'Compensatory off':'Rest day'):e.kind==='work'?'Work':'No shift',
  time:e.kind!=='work'?'':e.flexible?'Flexible shift'+(e.paidMinutes?' · '+e.paidMinutes/60+' h':''):
   e.start && e.end ? e.start+' – '+e.end+(e.endDayOffset?' (+'+e.endDayOffset+' day)':''):'Time unavailable'
 }));
 const events=person.events.filter(e=>e.from<=date && e.to>=date).map(e=>
  e.label+(e.start && e.end?' '+e.start+' – '+e.end:''));
 return {date,entries,events};
}

export type Target={unit:string;employee:string};
export async function publishedMonth(viewer:string,first:string,target?:Target){
 const after=nextMonth(first);
 const dates=Array.from({length:31},(_,i)=>moveScheduleWeek(first,i)).filter(d=>d<after);
 if(target){
  const {people}=await unitSchedule(viewer,first,target.unit,target.employee);
  return dates.map(d=>unitDay(people[0],d));
 }
 const start=monday(first);
 const weeks=Math.ceil((dates.length+(new Date(first+'T12:00Z').getUTCDay()+6)%7)/7);
 const rows=await myPublishedWeeks(viewer,start,weeks);
 return Array.from({length:weeks},(_,i)=>{
  const week=moveScheduleWeek(start,i*7);
  return personalScheduleDays(rows.find(r=>r.week===week)??null,week);
 }).flat().filter(day=>day.date>=first && day.date<after).map(day=>({...day,events:[]}));
}

// Scope every response to its original viewer and selection, including during refresh.
export function usePublishedRead<T>(load:()=>Promise<T>){
 const [result,setResult]=useState<{load:typeof load;data?:T;failed?:boolean}>();
 const [attempt,setAttempt]=useState(0);
 const retry=useCallback(()=>setAttempt(n=>n+1),[]);
 useScheduleRefresh(retry);
 useEffect(()=>{
  let active=true;
  load().then(data=>{if(active)setResult({load,data});})
   .catch(()=>{if(active)setResult({load,failed:true});});
  return ()=>{active=false;};
 },[load,attempt]);
 return {...(result?.load===load?result:{}),retry:()=>{setResult(undefined);retry();}};
}
