import {supabase} from '../../services/supabaseClient';
import type {Period,Unit} from './overviewModel';
import type {HandoverRow} from './ReadyForPayroll';
import type {Readiness} from './workspace';
import type {GrossRun} from './grossPay';
import type {NetRun} from './netPay';
import type {Approval} from './approvals';

export type Issue = {code:string;message:string;employeeId?:string;employeeName?:string;date?:string};
export const activeMode = (mode?:string) => mode==='live' || mode==='shadow';
const version = (n:unknown) => typeof n==='number' && Number.isInteger(n) && n>0;
const money = (n:unknown) => (typeof n==='string' || typeof n==='number') &&
  String(n).trim()!=='' && Number.isFinite(Number(n));
const dates = (row:{from:string;to:string}, p:Period) => row.from===p.from && row.to===p.to;

export function handoffState(unit:Unit,p:Period,h:HandoverRow,r:Readiness) {
  const f=unit.finance;
  if (!unit.pilot || !unit.views.includes('Finance') || !f?.canView || f.id!==unit.id ||
      h.scopeId!==unit.id || r.mode!==f.mode) return 'unknown';
  if (!h.packageId) return (!h.grossId && !h.netId && !r.submittedVersions) ? 'waiting' : 'unknown';
  const packages=f.timePackages.filter(t=>dates(t,p));
  if (!version(h.version) || !packages.some(t=>t.id===h.packageId && t.version===h.version) ||
      packages.some(t=>t.version>h.version!) || (h.netId && !h.grossId)) return 'unknown';
  return r.submittedVersions>0 && r.totalDays>0 && !r.blockedDays && r.publishedDays===r.totalDays ? 'received' : 'recheck';
}

export function matchesGross(g:GrossRun, p:Period, attendance:string) {
  return !!attendance && !!g.id && g.current===true && g.timePackageId===attendance && dates(g,p) &&
    version(g.version) && money(g.result.gross);
}
export function matchesNet(n:NetRun, g:GrossRun, p:Period) {
  return !!n.id && n.current===true && n.grossId===g.id && dates(n,p) && n.payDate===p.releaseDate &&
    version(n.version) && [n.result.gross,n.result.net,n.result.employer,n.result.deductions].every(money) &&
    Number(n.result.gross)===Number(g.result.gross) && n.result.employees.length===g.result.employees.length;
}
export function issueAction(issue:Issue) {
  const path='/payroll/pay-packages';
  switch(issue.code){
    case 'benefit_tax': case 'package': case 'pan_daily_rate':
      return {owner:'Pay package reviewer',label:issue.code==='benefit_tax'?'Review benefit':'Review package',
        url:issue.employeeId ? path+'?employee='+encodeURIComponent(issue.employeeId)+'&view=builder' : path};
    case 'attendance_details': case 'attendance':
      return {owner:'HR',label:'Review attendance',url:'/payroll/attendance-readiness'};
    default: return {owner:'Finance',label:'Review inputs',url:''};
  }
}
export function financePath(unit:string,p:Period,h:HandoverRow) {
  return '/payroll/run?stage=calculate&source=inbox&'+new URLSearchParams({
    unit,from:p.from,to:p.to,payday:p.releaseDate,attendance:h.packageId||'',version:String(h.version)
  });
}
export function matchesRoute(q:URLSearchParams,scope:string,p:Period|null,t?:{id:string;version:number}){
  return !!t && !!p && version(t.version) && !!t.id && q.get('unit')===scope &&
    q.get('from')===p.from && q.get('to')===p.to && q.get('payday')===p.releaseDate &&
    q.get('attendance')===t.id && q.get('version')===String(t.version);
}

export type Snapshot = {
  issues:Issue[]; stale?:boolean; gross?:{total:string;version:number};
  net?:{total:string;version:number}; approval?:Pick<Approval,'id'|'stage'|'returned'|'current'>;
};
type Reader='get_automatic_payroll_inputs'|'get_payroll_calculation_preflight'|'get_payroll_gross_run'|'get_payroll_net_run'|'get_normal_payroll_approval';
async function read<T>(name:Reader,args:Record<string,string>,signal:AbortSignal):Promise<T> {
  if(signal.aborted)throw Error('Cancelled');
  const {data,error}=await supabase.rpc(name,args).abortSignal(signal);
  if(signal.aborted || error || data===undefined || (data===null && name!=='get_normal_payroll_approval'))
    throw Error('Finance check unavailable');
  return data as T;
}

// Only retain the totals and actionable exceptions. The workspace still performs its own live checks.
export async function financeSnapshot(unit:Unit,p:Period,h:HandoverRow,r:Readiness,signal:AbortSignal):Promise<Snapshot> {
  if(handoffState(unit,p,h,r)!=='received' || !h.packageId || !r.payVisible)throw Error('No verified handoff');
  const [checks,g,n]=await Promise.all([
    read<{issues:Issue[]}>('get_payroll_calculation_preflight',{p_scope:unit.id,p_from:p.from,p_to:p.to},signal),
    h.grossId && read<GrossRun>('get_payroll_gross_run',{p_run_id:h.grossId},signal),
    h.netId && read<NetRun>('get_payroll_net_run',{p_run_id:h.netId},signal)
  ]);
  if (!Array.isArray(checks.issues) || checks.issues.some(i=>!i || typeof i.code!=='string' || typeof i.message!=='string'))
    throw Error('Incomplete checks');
  const result:Snapshot={issues:[...checks.issues]};
  if(!g) return result;
  if(g.id!==h.grossId || !matchesGross(g,p,h.packageId)) return {...result,stale:true};
  if(result.issues.length) return result;
  result.gross={total:g.result.gross,version:g.version};
  if (!n) {
    if(unit.finance?.canCalculate && activeMode(r.mode)){
      const inputs=await read<{issues:{employeeId:string;employeeName:string;items:Issue[]}[]}>(
        'get_automatic_payroll_inputs',{p_gross_id:g.id},signal);
      for(const row of inputs.issues){
        if(!g.result.employees.some(e=>e.employeeId===row.employeeId))throw Error('Unknown employee');
        for(const i of row.items){
          if(typeof i.message!=='string' || typeof i.code!=='string')throw Error('Invalid issue');
          result.issues.push({employeeId:row.employeeId,employeeName:row.employeeName,code:i.code,message:i.message});
        }
      }
      return result;
    }
    for(const e of g.result.employees){
      const labels=new Set(e.lines.filter(l=>'component' in l && (!l.component?.tax || l.component.tax==='unreviewed')).map(l=>l.label));
      for(const label of labels)result.issues.push({employeeId:e.employeeId,employeeName:e.employeeName,
        code:'benefit_tax',message:'Confirm the income tax classification for '+label+' for this cutoff.'});
    }
    return result;
  }
  if(n.id!==h.netId || !matchesNet(n,g,p))return {...result,stale:true};
  const a=await read<Approval|null>('get_normal_payroll_approval',{p_net_id:n.id},signal);
  if(a){
    if(!a.id || a.scopeId!==unit.id || a.mode!==r.mode || !a.source || !dates(a.source,p) ||
       a.source.version!==n.version || a.source.payDate!==p.releaseDate) return {issues:[],stale:true};
    result.approval={id:a.id,stage:a.stage,returned:a.returned,current:a.current};
    if(!a.current || a.returned) return {...result,stale:true};
  }
  result.net={total:n.result.net,version:n.version};
  return result;
}
