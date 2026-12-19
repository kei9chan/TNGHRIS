import { Role, type User } from '../../types';
import { PAYROLL_OVERVIEW_UNITS } from '../../constants';
import type { PayrollAccessContext, PayrollPermission } from './access';
import type { ApprovalSummary } from './approvals';
import type { TimeScope } from './attendanceReadiness';
import type { GrossScope } from './grossPay';
import type { HandoverRow } from './ReadyForPayroll';
import { validCutoff, workspaceKey, type Readiness, type Selection } from './workspace';

export type View = 'HR' | 'Finance' | 'BOD';
export type Person = Pick<User, 'role' | 'roles'>;
export type Unit = TimeScope & { pilot: boolean; views: View[]; finance?: GrossScope };
export type Period = { from: string; to: string; releaseDate: string };
export type Ticket = Pick<ApprovalSummary, 'id'|'scopeId'|'step'|'stage'|'current'|'returned'|'paid'|'mode'|'canAct'|'from'|'to'|'kind'|'version'>;
const has = (p: Person, role: Role) => p.role === role || !!p.roles?.includes(role);
export const inAudience = (p: Person) => PAYROLL_OVERVIEW_UNITS.length > 0 &&
  [Role.HRStaff, Role.HRManager, Role.FinanceStaff, Role.Admin, Role.BOD].some(role => has(p, role));
export const isPilot = (row: TimeScope, units: TimeScope[]) => row.canView === true &&
  PAYROLL_OVERVIEW_UNITS.includes(row.name) && units.filter(s => s.name === row.name).length === 1;

// Group-specific grants never expand to an entire unit. The API still decides
// what the user can read and whether the reviewer can act on a given version.
export function availableUnits(user: Person, time: TimeScope[], gross: GrossScope[], access: PayrollAccessContext): Unit[] {
  if (!inAudience(user) || access.isSelf !== true) return [];
  const org = new Set(access.scopes.filter(s => s.kind === 'organization').map(s => s.id));
  return time.filter(s => s.canView === true).map(s => {
    const duty = (permission: PayrollPermission) => access.myGrants.some(g =>
      g.permission === permission && (g.scopeId === s.id || org.has(g.scopeId)));
    const finance = gross.find(g => g.id === s.id && g.canView === true);
    const views: View[] = [];
    if (s.canFinalize || s.canConfigure || ((has(user, Role.HRStaff) || has(user, Role.HRManager)) && duty('review_endorse'))) views.push('HR');
    if (finance && has(user,Role.BOD) && duty('approve_bod')) views.push('BOD');
    if (finance && (finance.canPrepare || (has(user,Role.FinanceStaff) && (duty('authorize_finance') || duty('release_payroll'))))) views.push('Finance');
    // Keep the existing default duty and require an existing scoped duty for oversight.
    if (views.length && !views.includes('HR') && (has(user,Role.BOD) || has(user,Role.Admin))) views.push('HR');
    return {...s, finance, views, pilot: isPilot(s,time) && views.length > 0};
  });
}

export function reviewer(step: number): View | null {
  if (!Number.isInteger(step) || step < 0 || step > 5) return null;
  return step < 3 ? 'HR' : step === 3 ? 'Finance' : 'BOD';
}
export const actionable = (r: Ticket) => r.canAct === true && r.current === true &&
  r.returned === false && r.paid === false && reviewer(r.step) !== null &&
  (r.mode === 'live' || r.mode === 'shadow');

export function sameCutoff(r: Ticket, s: Selection) {
  return r.scopeId === s.scope && r.from === s.from && r.to === s.to;
}

export function attendanceSummary(r: Readiness) {
  const missing = Math.max(0, r.totalDays - r.publishedDays);
  if (!r.employees || !r.totalDays) return {title:'No attendance days', detail:'Check the roster and cutoff in Run Payroll.', tone:'warn'};
  if (missing || r.blockedDays) return {title:'Attendance needs attention',
    detail:[missing && (missing + ' employee-days without published schedules'), r.blockedDays && (r.blockedDays + ' blocked employee-days')].filter(Boolean).join(' · '), tone:'warn'};
  if (r.submittedVersions > 0) return {title:'Sent to Finance', detail:'Attendance is current. Payroll approval is tracked separately.', tone:'ok'};
  return {title:'Ready for attendance review', detail:r.canFinalize ? 'Review the records before sending them to Finance.' : 'The authorized HR finalizer handles submission.', tone:'normal'};
}

export function financeSummary(row: HandoverRow, current: number, canCalculate: boolean) {
  if (!row.packageId) return {title:'Waiting for HR', detail:'No attendance has been sent for this cutoff.', tone:'normal'};
  if (!current) return {title:'Attendance needs a recheck', detail:'The saved handoff is no longer current. Review it with HR.', tone:'warn'};
  const title = row.netId ? 'Net draft saved' : row.grossId ? 'Gross saved · net pending review' : 'Attendance received';
  return {title, detail:canCalculate ? 'Open the existing workspace to recheck inputs and review this draft.' :
    'Calculation is unavailable for this account or processing mode.', tone:canCalculate ? 'normal' : 'warn'};
}

export const preferenceKey = (id:string) => 'payroll-overview-v1:' + id;
export function readPreference(storage:Pick<Storage,'getItem'>, id:string){
  try {
    const value = JSON.parse(storage.getItem(preferenceKey(id)) || '{}');
    return {classic:value?.classic === true, view:value?.view as View|undefined,
      scope:typeof value?.scope === 'string' ? value.scope : '',
      from:typeof value?.from === 'string' ? value.from : '', to:typeof value?.to === 'string' ? value.to : ''};
  } catch {return {classic:false,view:undefined,scope:'',from:'',to:''};}
}

// Only an explicit click on a scoped destination commits the selection. Never
// land in another unit if storage is disabled. Browsing cannot retarget a draft.
export function commitSelection(storage:Pick<Storage,'setItem'|'getItem'>, userId:string, selection:Selection){
  if (!userId || !selection.scope || !validCutoff(selection.from,selection.to)) return false;
  const key = workspaceKey(userId), serialized = JSON.stringify(selection);
  try { storage.setItem(key,serialized); return storage.getItem(key) === serialized; } catch {return false;}
}
