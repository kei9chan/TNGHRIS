import {BoardAmount} from './BoardReview';
import {boardMember} from './boardModel';
import {modeLabel} from './workspace';
import React,{useCallback,useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {useAuth} from '../../hooks/useAuth';
import {usePermissions} from '../../hooks/usePermissions';
import {Permission} from '../../types';
import {defaultPayrollCycle,formatCutoff} from './payrollCycle';
import {actionable,inAudience,isPilot,reviewer,type Ticket,type View} from './overviewModel';
import {readDue,reminderKey} from './approvalTracking';
import {loadHandoff,loadPeriods} from './overviewRead';
import {supabase} from '../../services/supabaseClient';
import type {TimeScope} from './attendanceReadiness';

type Task={run?:Ticket;scope:string;name:string;from:string;to:string;role:View;label:string};
type StaffQueue={pending:Ticket[]; handoffs:{scope:string;from:string;to:string}[]};

// Reuse the existing personal queue. Don't run expensive time previews on
// the general dashboard, or write tasks, reminders or payroll records.
async function findTask({pending,handoffs}:StaffQueue,signal:AbortSignal):Promise<Task[]|null>{
  const {data,error}=await supabase.rpc('get_payroll_time_context').abortSignal(signal);
  if(error || signal.aborted)return null;
  const units:TimeScope[]=data?.scopes||[];
  const unit=units.find(s=>isPilot(s,units));
  if(!unit)return null;
  const base={scope:unit.id,name:unit.name};
  const runs=pending.filter(r=>r.scopeId===unit.id && actionable(r) && r.kind==='regular');
  if(runs.length)return runs.map(run=>({...base,run,from:run.from,to:run.to,
    role:reviewer(run.step)!,label:run.stage+' · v'+run.version}));
  const row=handoffs.find(h=>h.scope===unit.id);
  if(row)return [{...base,from:row.from,to:row.to,role:'Finance',label:'Review attendance from HR'}];
  if(!unit.canFinalize)return null;
  const date=defaultPayrollCycle().releaseDate;
  const periods=await loadPeriods(unit.id,Number(date.slice(0,4)),signal);
  const p=periods.find(r=>r.releaseDate>=date);
  if(!p || p.to>=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Manila'}).format(new Date()))return null;
  const handoff=await loadHandoff({...base,from:p.from,to:p.to},signal);
  if(handoff.packageId)return null;
  return [{...base,from:p.from,to:p.to,role:'HR',label:'Review attendance before sending to Finance'}];
}

export function usePayrollOverviewAction(){
  const {user}=useAuth(),{can}=usePermissions();
  const enabled=user && inAudience(user) && can('Dashboard',Permission.View);
  const identity=enabled ? [user.id,user.role,user.roles?.join(',')].join(':') : '';
  const [item,setItem]=useState<{identity:string;tasks:Task[];checked:number}|null>(null);
  const [refresh,recheck]=useState(0);
  const userId=user?.id||'';
  const update=useCallback((queue:StaffQueue|null,signal:AbortSignal)=>{
    setItem(null);
    if(!identity||!queue)return;
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    signal.addEventListener('abort',()=>controller.abort(),{once:true});
    void findTask(queue,controller.signal).then(tasks=>{
      if(tasks && !signal.aborted && !controller.signal.aborted)setItem({identity,tasks,checked:Date.now()});
    }).catch(()=>{/* Keep the original queue available on a summary failure. */}).finally(()=>clearTimeout(timer));
  },[identity,refresh]);
  // A due reminder triggers the existing personal queue to re-read canAct.
  useEffect(()=>{
    if(!item || item.identity!==identity)return;
    const times=item.tasks.map(t=>t.run?readDue(reminderKey(userId,t.run)):0).filter(d=>d>item.checked);
    if(!times.length)return;
    const timer=setTimeout(()=>recheck(n=>n+1),Math.min(2147483647,Math.max(1,Math.min(...times)-Date.now())));
    return ()=>clearTimeout(timer);
  },[item,identity,userId]);
  const boardLinks=new Map<string,{name:string;to:string}>();
  const action=identity && item?.identity===identity ? <>{item.tasks.map(task=>{
    const params=new URLSearchParams({view:'overview',unit:task.scope,role:task.role,from:task.from,to:task.to});
    if(task.run)params.set('run',task.run.id);
    const to='/payroll/overview?'+params;
    if(task.role==='BOD' && task.run && user && boardMember(user)){
      boardLinks.set(task.run.id,{name:task.name,to});
    }
    const due=task.run?readDue(reminderKey(userId,task.run)):0;
    return <Link key={task.run?.id||task.scope} to={to} className="block rounded-xl border border-violet-200 bg-violet-50 p-4 text-violet-950 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-100">
      <strong>{due>0 && due<=item.checked?'Reminder · ':''}Payroll · {task.name}</strong>
      <p>{task.label} →</p>
      {task.role==='BOD' && task.run && user && boardMember(user) && <>
        <BoardAmount ticket={task.run}/><small>{modeLabel(task.run.mode)} · </small></>}
      <small>{formatCutoff(task.from,task.to)}</small>
    </Link>;
  })}</> : null;
  return {action,boardLinks,update:identity?update:undefined};
}
