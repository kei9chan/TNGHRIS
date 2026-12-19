import {supabase} from '../../services/supabaseClient';
import type {Period, Unit} from './overviewModel';
import {validCutoff, type Readiness} from './workspace';

export const checks = {
  profile:'Employee information', schedule:'Published schedules', attendance:'Attendance records',
  leave:'Leave and overtime', pay:'Approved pay packages', dates:'Effective dates',
  benefits:'Benefit and tax classifications', loans:'Loans and deductions'
};
export type Category=keyof typeof checks;
type Day={id:string;name:string;date:string;schedule:string|null;ready:boolean;issues:string[]};
type Package={id:string;packageId:string|null;from:string;to:string;future:string|null;errors:string[]|null};
type Debt={id:string;record:string;status:string;authority:string|null;excess:boolean};
export type Snapshot={scope:string;from:string;to:string;payday:string;summary:Readiness;sent:boolean;
  days:Day[];packages:Package[]|null;conflicts:{employeeId:string;code:string}[]|null;loans:Debt[]|null};
export type Target={path:string;state?:{scope:string;from:string;to:string;employee:string;day:string;issue?:number;debt?:string}};
export type Task={id:string;name:string;category:Category;reason:string;owner:string;action:string;
  blocking:boolean;dates:string[];record?:string;issue?:number;settings?:boolean};
type Check={category:Category;label:string;count:number;detail:string;clear:boolean;restricted:boolean};
const owners:Record<Category,string>={profile:'HR',schedule:'Scheduling manager',attendance:'HR timekeeping',
  leave:'HR / manager',pay:'HR compensation',dates:'HR compensation',benefits:'HR / Finance',loans:'HR / Finance'};
const actions:Record<Category,string>={profile:'Open profile',schedule:'Open schedule',attendance:'Review day',
  leave:'Review day',pay:'Review package',dates:'Review package',benefits:'Review package',loans:'Review deduction'};

export function classify(reason:string):Category{
  if(/employment start|employee profile|hire date|inactive employee|employee information|employee classification|payroll group/i.test(reason))return 'profile';
  if(/salary source|pay package|base pay/i.test(reason))return 'pay';
  if(/missing (or unpublished )?schedule|unpublished schedule|schedule publication|overlapping scheduled segments/i.test(reason))return 'schedule';
  if(/\bot\b|overtime|leave|offset|rest.day work/i.test(reason))return 'leave';
  return 'attendance';
}
const strings=(a:unknown):a is string[]=>Array.isArray(a)&&a.every(s=>typeof s==='string'&&s.trim());
const whole=(n:unknown)=>Number.isSafeInteger(n)&&Number(n)>=0;
const nextDay=(iso:string)=>new Date(Date.parse(iso)+86400000).toISOString().slice(0,10);
function requireCheck(ok:unknown):asserts ok {if(!ok)throw Error('Incomplete payroll checks');}

export function buildChecklist(x:Snapshot,u:Unit,p:Period){
  requireCheck(u.pilot && u.canView && u.views.includes('HR') && x.scope===u.id && x.from===p.from && x.to===p.to && x.payday===p.releaseDate);
  const r=x.summary, people=new Map<string,string>(), seen=new Set<string>(), items=new Map<string,Task>();
  requireCheck([r.employees,r.totalDays,r.blockedDays,r.publishedDays,r.submittedVersions].every(whole)
    && r.publishedDays<=r.totalDays && Array.isArray(x.days) && r.totalDays===x.days.length
    && typeof r.payVisible==='boolean' && typeof r.canFinalize==='boolean' && typeof x.sent==='boolean'
    && x.sent===(r.submittedVersions>0));
  function add(id:string,category:Category,reason:string,date:string,extra:Partial<Task>={}){
    requireCheck(people.has(id));
    const key=JSON.stringify([id,category,reason,extra.record,extra.blocking,extra.issue]);
    const item=items.get(key);
    if(item){if(!item.dates.includes(date))item.dates.push(date);return;}
    items.set(key,{id,name:people.get(id)!,category,reason,dates:[date],owner:owners[category],
      action:actions[category],blocking:false,...extra});
  }
  let blocked=0;
  for(const d of x.days){
    requireCheck(typeof d.id==='string' && d.id && typeof d.name==='string' && d.name.trim() &&
      validCutoff(d.date,d.date) && d.date>=p.from && d.date<=p.to && strings(d.issues)
      && d.ready===(d.issues.length===0) && !seen.has(d.id+'/'+d.date));
    seen.add(d.id+'/'+d.date);people.set(d.id,d.name);
    if(!d.ready)blocked++;
    d.issues.forEach((reason,issue)=>{
      const category=classify(reason);
      const settings=/approved time rules missing|holiday calendar/i.test(reason);
      add(d.id,category,reason,d.date,{issue,blocking:true,...(settings?{settings,action:'Open settings',owner:'HR administrator'}:{})});
    });
    if(['missing','unpublished'].includes(d.schedule||'') && !d.issues.some(i=>classify(i)==='schedule'))
      add(d.id,'schedule','Confirm the published schedule',d.date);
  }
  requireCheck(blocked===r.blockedDays && people.size===r.employees && (!x.sent || !blocked));
  const coverage=new Map<string,string>();
  let unclassified=0;
  if(r.payVisible){
    requireCheck(whole(r.reviewedPayEmployees)&&r.reviewedPayEmployees!<=r.employees&&Array.isArray(x.packages)&&Array.isArray(x.conflicts));
    for(const pkg of x.packages){
      requireCheck(people.has(pkg.id)&&validCutoff(pkg.from,pkg.to)&&pkg.from===(coverage.get(pkg.id)||p.from)&&pkg.to<=p.to);
      coverage.set(pkg.id,nextDay(pkg.to));
      const range=pkg.from===pkg.to?pkg.from:pkg.from+' – '+pkg.to;
      if(pkg.packageId===null){
        unclassified++;
        requireCheck(!pkg.future || (validCutoff(pkg.future,pkg.future)&&pkg.future>pkg.to));
        add(pkg.id,'dates',pkg.future?'Approved coverage starts '+pkg.future:'No approved coverage for these dates',range);
      }else{
        requireCheck(pkg.packageId && strings(pkg.errors));
        for(const error of pkg.errors)add(pkg.id,'benefits',error,range);
      }
    }
    for(const id of people.keys())requireCheck(coverage.get(id)===nextDay(p.to));
    for(const c of x.conflicts){
      requireCheck(c.code==='pan_daily_rate');
      add(c.employeeId,'pay','Check the PAN daily rate and pay frequency',p.from+' – '+p.to);
    }
  }
  requireCheck(x.loans===null || Array.isArray(x.loans));
  for(const d of x.loans||[]){
    requireCheck(people.has(d.id)&&d.record&&typeof d.status==='string'&&typeof d.excess==='boolean');
    if(d.excess || !['Active','Approved'].includes(d.status) || (d.authority && d.authority!=='Approved for Payroll')){
      const reason=d.excess?'Scheduled deduction exceeds the balance':
        d.authority && d.authority!=='Approved for Payroll'?d.authority:d.status;
      add(d.id,'loans',reason,p.releaseDate,{record:d.record,owner:reason.includes('Finance')?'Finance':owners.loans});
    }
  }
  const tasks=[...items.values()].sort((a,b)=>Number(b.blocking)-Number(a.blocking)||a.name.localeCompare(b.name)||a.dates[0].localeCompare(b.dates[0]));
  const list:Check[]=(Object.keys(checks) as Category[]).map(category=>{
    const count=tasks.filter(t=>t.category===category).length;
    const restricted=category==='loans'?x.loans===null:['pay','benefits','dates'].includes(category)&&!r.payVisible;
    const gap=category==='schedule'&&r.publishedDays<r.totalDays?'Check unpublished days':
      category==='pay' && r.reviewedPayEmployees!==r.employees?'Check base pay':
      category==='benefits'&&unclassified?'Coverage incomplete':'';
    const detail=restricted?'Access required':!r.totalDays?'No records':count?count+' to review':gap||
      (category==='loans'?x.loans!.length+' scheduled for payday':'No issues flagged');
    return {category,label:checks[category],count,detail,restricted,clear:!!r.totalDays&&!count&&!restricted&&!gap};
  });
  return {r,sent:x.sent,tasks,list,finalizer:u.canFinalize===true&&r.canFinalize,affected:new Set(tasks.map(t=>t.id)).size};
}
export async function loadChecklist(u:Unit,p:Period,signal:AbortSignal){
  requireCheck(u.pilot && u.canView && u.views.includes('HR') && validCutoff(p.from,p.to));
  const {data,error}=await supabase.rpc('get_payroll_hr_overview',{
    p_scope:u.id,p_from:p.from,p_to:p.to,p_payday:p.releaseDate
  }).abortSignal(signal);
  requireCheck(!signal.aborted&&!error&&data);
  return buildChecklist(data,u,p);
}

export function destination(task:Task,date:string,u:Unit,p:Period):Target{
  requireCheck(task.dates.includes(date));
  const id=encodeURIComponent(task.id);
  const state={scope:u.id,from:p.from,to:p.to,employee:task.id,day:date};
  switch(task.category){
    case 'profile':return {path:'/employees/view/'+id};
    case 'schedule':return {path:'/payroll/timekeeping?source=payroll&businessUnit='+encodeURIComponent(u.name)+'&employee='+id+'&week='+date};
    case 'benefits':case 'dates':case 'pay':return {path:'/payroll/pay-packages?view=builder&employee='+id};
    case 'loans':return {path:'/payroll/loans',state:{...state,debt:task.record}};
    default:return task.settings?{path:'/payroll/attendance-readiness#attendance-references'}:
      {path:'/payroll/attendance-readiness',state:{...state,issue:task.issue}};
  }
}
