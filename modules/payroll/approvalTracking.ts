import {PAYROLL_OVERVIEW_UNITS} from '../../constants';
import {supabase} from '../../services/supabaseClient';
import {sameCutoff,type Ticket} from './overviewModel';
import {validCutoff,type Selection} from './workspace';
import type {Approval} from './approvals';

export type Review = Omit<Ticket,'from'|'to'|'scopeId'|'kind'> & {
  active:boolean; submittedAt:string; submittedBy:string|null; actions:Approval['actions'];
  payDate:string; employees:number; gross:string; deductions:string; net:string;
};
export type Tracking = Selection & {
  name:string; mode:string; checkedAt:string; coverage:number[];
  reviewers:{count:number;names:string[]}; run:Review|null;
};
export function chooseVersion(rows:Ticket[],mode?:string,wanted?:string){
  const regular=rows.filter(r=>r.kind==='regular');
  if(wanted)return regular.find(r=>r.id===wanted);
  return regular.find(r=>r.mode===mode && r.current && !r.returned && !r.paid && r.step<6)
    || regular.find(r=>r.mode===mode) || regular[0];
}
export function checkTracking(s:Selection,ticket:Ticket|undefined,data:Tracking){
  const r=data?.run;
  const count=(v:number)=>Number.isInteger(v)&&v>=0;
  if(!data || !PAYROLL_OVERVIEW_UNITS.includes(data.name) || s.scope!==data.scope ||
    data.from!==s.from || data.to!==s.to || !Number.isFinite(Date.parse(data.checkedAt)) ||
    !Array.isArray(data.coverage) || data.coverage.length!==4 || !data.coverage.every(count) ||
    !count(data.reviewers.count) || !Array.isArray(data.reviewers.names) ||
    !data.reviewers.names.every(name=>typeof name==='string') || data.reviewers.names.length>data.reviewers.count ||
    (!ticket && r!==null)) throw Error('Tracker unavailable');
  if(ticket){
    if(ticket.kind!=='regular' || !sameCutoff(ticket,s) || !r || r.id!==ticket.id ||
      r.mode!==ticket.mode || r.version!==ticket.version || r.step!==ticket.step || r.stage!==ticket.stage ||
      r.current!==ticket.current || r.returned!==ticket.returned || r.paid!==ticket.paid || r.canAct!==ticket.canAct ||
      !count(r.step) || r.step>6 || !count(r.employees) || !Number.isFinite(Date.parse(r.submittedAt)) ||
      (r.active && (!r.current || r.returned || r.paid || r.step===6 || r.mode!==data.mode || !['shadow','live'].includes(r.mode))) ||
      !Array.isArray(r.actions) || r.actions.length!==r.step+Number(r.returned) ||
      r.actions.some((a,i)=>a.step!==i || a.action!==(i<r.step?'approve':'return') || !Number.isFinite(Date.parse(a.at))))
      throw Error('Refresh the saved version');
  }
  return data;
}

export async function readTracking(s:Selection,ticket:Ticket|undefined,signal:AbortSignal){
  if(!s.scope || !validCutoff(s.from,s.to) || signal.aborted ||
    (ticket && (ticket.kind!=='regular'||!sameCutoff(ticket,s))))throw Error('Invalid selection');
  const {data,error}=await supabase.rpc('get_payroll_review_tracker',{
    p_scope:s.scope,p_from:s.from,p_to:s.to,p_run_id:ticket?.id??null
  }).abortSignal(signal);
  if(signal.aborted || error)throw Error('Tracker unavailable');
  return checkTracking(s,ticket,data);
}
export function warnings({coverage,run,reviewers}:Tracking){
  if(run && !run.active)return [];
  const step=run?.step??0;
  const missing:string[]=[];
  if(step<=1 && !coverage[0])missing.push('HR reviewer');
  if(step<=2 && !coverage[1])missing.push('HR Manager');
  if(step<=3 && !coverage[2])missing.push('Finance reviewer');
  if(step<=4 && coverage[3]<2)missing.push(coverage[3]?'second board member':'two board members');
  if(run && reviewers.count===0 && !run.canAct)missing.push('available reviewer for this step');
  if(run && step===4 && coverage[3]>=2 && reviewers.count<2)missing.push('second eligible board member');
  return missing;
}
export const waitingSince=(r:Review)=>r.active ? r.actions.at(-1)?.at||r.submittedAt : null;
export function elapsed(start:string,now:number){
  const minutes=Math.max(0,Math.floor((now-Date.parse(start))/60000));
  if(minutes<1)return 'less than a minute';
  if(minutes<60)return minutes+'m';
  return minutes<1440 ? Math.floor(minutes/60)+'h '+minutes%60+'m'
    : Math.floor(minutes/1440)+'d '+Math.floor(minutes%1440/60)+'h';
}
// Browser-local reminders contain only the account, version, stage and due time.
export const reminderKey=(user:string,run:{id:string;step:number})=>
  'payroll-reminder-v1:'+user+':'+run.id+':'+run.step;
export function readDue(key:string){
  try{
    const due=Number(localStorage.getItem(key));
    if(Number.isSafeInteger(due) && due>0)return due;
  }catch{/* Private browsing may disallow storage. */}
  return 0;
}
export function saveDue(key:string,due:number){
  try{
    if(due)localStorage.setItem(key,String(due));else localStorage.removeItem(key);
    return readDue(key)===due;
  }catch{return false;}
}
