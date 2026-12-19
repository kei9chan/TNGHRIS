import {supabase} from '../../services/supabaseClient';
import type {TimeScope} from './attendanceReadiness';
import type {GrossScope} from './grossPay';
import type {PayrollAccessContext} from './access';
import type {HandoverRow} from './ReadyForPayroll';
import {availableUnits, sameCutoff, type Person, type Period, type Ticket} from './overviewModel';
import {validCutoff, type Readiness, type Selection} from './workspace';

// The dashboard never calls a calculation, submission, approval or release operation.
type ReadName = 'get_payroll_access_context' | 'get_payroll_time_context' | 'get_payroll_gross_context' |
  'get_normal_payroll_periods' | 'get_payroll_home_readiness' | 'get_payroll_handover_queue' | 'get_payroll_workspace_approvals';
async function read<T>(name: ReadName, args: Record<string,unknown>, signal: AbortSignal): Promise<T> {
  const {data,error} = await supabase.rpc(name,args).abortSignal(signal);
  if (signal.aborted || error || data == null) throw new Error('Payroll check unavailable');
  return data as T;
}

export async function loadUnits(person: Person, signal: AbortSignal){
  const [time,gross,access] = await Promise.all([
    read<{scopes:TimeScope[]}>('get_payroll_time_context',{},signal),
    read<{scopes:GrossScope[]}>('get_payroll_gross_context',{},signal),
    read<PayrollAccessContext>('get_payroll_access_context',{p_employee_id:null},signal)
  ]);
  return availableUnits(person,time.scopes,gross.scopes,access);
}
export async function loadPeriods(scope:string,year:number,signal:AbortSignal){
  const rows = await read<Period[]>('get_normal_payroll_periods',{p_scope:scope,p_year:year},signal);
  return rows.filter(p => validCutoff(p.from,p.to) && validCutoff(p.releaseDate,p.releaseDate));
}
function dates(s:Selection){
  if(!validCutoff(s.from,s.to) || !s.scope) throw new Error('Select a configured period.');
  return {p_from:s.from,p_to:s.to};
}
export async function loadReadiness(s: Selection, signal: AbortSignal) {
  const r = await read<Readiness>('get_payroll_home_readiness',{p_scope:s.scope,...dates(s)},signal);
  if (![r.employees,r.totalDays,r.publishedDays,r.blockedDays,r.submittedVersions].every(n => Number.isInteger(n) && n >= 0)
    || !Array.isArray(r.issues) || r.publishedDays>r.totalDays) throw new Error('Incomplete readiness');
  return r;
}
export async function loadHandoff(s:Selection, signal:AbortSignal){
  const rows = await read<HandoverRow[]>('get_payroll_handover_queue',dates(s),signal);
  const handoff = rows.find(r=>r.scopeId===s.scope);
  if(!handoff || handoff.packageId === undefined) throw new Error('Handoff unavailable');
  return handoff;
}
export async function loadApprovals(s:Selection,signal:AbortSignal){
  const rows:Ticket[]=[];
  let offset = 0;
  for (;;) {
    const page = await read<{items:Ticket[];hasMore:boolean;nextOffset:number}>('get_payroll_workspace_approvals',
      {p_scope:s.scope,...dates(s),p_offset:offset},signal);
    if (typeof page.hasMore !== 'boolean') throw new Error('Incomplete approvals');
    for (const r of page.items) {
      if (sameCutoff(r,s) && !rows.some(x=>x.id===r.id)) {
        const {id,scopeId,from,to,current,step,stage,mode,version,kind,canAct,returned,paid} = r;
        rows.push({id,scopeId,from,to,current,step,stage,mode,version,kind,canAct,returned,paid});
      }
    }
    if(!page.hasMore) return rows;
    if(!Number.isInteger(page.nextOffset) || page.nextOffset<=offset || signal.aborted) throw new Error('Incomplete approvals');
    offset = page.nextOffset;
  }
}
