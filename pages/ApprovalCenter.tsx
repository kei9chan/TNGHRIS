import InventoryApprovalQueue from '../modules/inventory/InventoryApprovalQueue';
import TimeApprovalHistory from '../components/approvals/TimeApprovalHistory';
import LeaveApprovalSummary from '../components/approvals/LeaveApprovalSummary';
import {useAttendanceFixBatches} from '../modules/payroll/useAttendanceFixBatches';
import AttendanceImportApprovals from '../modules/payroll/AttendanceImportApprovals';
import PayrollAttendanceInbox from '../modules/payroll/PayrollAttendanceInbox';
import OvertimeWeekReview from '../components/overtime/OvertimeWeekReview';
import OBApprovalQueue from '../modules/official-business/OBApprovalQueue';
import { ApprovalOutcome } from '../components/approvals/ApprovalNavigation';
import BulkDisapprovalDialog from '../components/approvals/BulkDisapprovalDialog';
import {useAttendanceIssues,issueLabels,shiftText} from '../services/attendanceIssues';
import React, { useEffect, useLayoutEffect, useMemo, useState, useRef } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../services/supabaseClient';
import { useAuth } from '../hooks/useAuth';
import { useApprovals } from '../hooks/useApprovals';
import { useAdditionalApprovals } from '../hooks/useAdditionalApprovals';
import NTEApprovalPreview from '../components/approvals/NTEApprovalPreview';
import OnCallApprovalSummary from '../components/approvals/OnCallApprovalSummary';
import { getOnCallApprovalSummary, onCallPeso, type OnCallSummary } from '../utils/onCallApprovalSummary';
import { approveOnCallBatch, type OnCallBatchItem } from '../services/onCallBatchApproval';
import { approveNTEBatch, type NTEBatchItem } from '../services/nteBatchApproval';
import ApprovalChangeSummary from '../components/approvals/ApprovalChangeSummary';
import { approveChangeBatch, type ChangeBatchItem } from '../services/changeApprovalBatch';
import type { ChangePreview } from '../utils/approvalChangeSummary';
import { OTStatus, Role } from '../types';
import Button from '../components/ui/Button';
import { requestManpowerClarification } from '../services/manpowerService';
import { useSettings } from '../context/SettingsContext';
import { ApprovalRequestKind, getApprovalRequestId, getApprovalReviewUrl } from '../services/approvalDeepLinks';
import {
  approvalContextNumber,
  formatApprovalNumber,
  getApprovalActionLabel,
  getApprovalStatusLabel,
  getApprovalStepLabel,
  getOvertimeWeekDetails,
  getTimeApprovalNextStep,
  getTimeApprovalReason,
  isBodApprovalStatus,
} from '../utils/approvalPresentation';

const RecentDecisions = React.lazy(() => import('../components/approvals/RecentDecisions'));
const LeaveRequestModal = React.lazy(() => import('../components/payroll/LeaveRequestModal'));
const WFHReviewModal = React.lazy(() => import('../components/payroll/WFHReviewModal'));
const ManpowerReviewModal = React.lazy(() => import('../components/payroll/ManpowerReviewModal'));
const OfferApprovalReviewModal = React.lazy(() => import('../components/recruitment/OfferApprovalReviewModal'));
const AssetRequestApprovalModal = React.lazy(() => import('../components/employees/AssetRequestApprovalModal'));
const PayPackageApprovalModal = React.lazy(() => import('../components/payroll/PayPackageApprovalModal'));

type Kind = ApprovalRequestKind;
type EmployeeMeta = { employeeId?: string; position?: string; businessUnitId?: string; businessUnit: string; departmentId?: string; department: string; active: boolean };
type ApprovalItem = {
  id: string; canonicalKey: string; kind: Kind; reference: string; employeeId?: string; employee: string; employeeCode?: string; position?: string;
  businessUnitId?: string; businessUnit: string; departmentId?: string; department: string;
  start: Date; end: Date; duration: string; status: string; currentStep: string; details?: string;
  requestStart?: Date; requestEnd?: Date; approvalStep?: string;
  reason?: string; exception?: string; nextStep?: string; bulkSelectable: boolean; reviewUrl: string;
  route?: 'MANAGER_ONLY' | 'BOD_REQUIRED';
  approvalContext?: Record<string, unknown>;
  onCallBatchItem?: OnCallBatchItem;
  onCallSummary?: OnCallSummary;
  nteBatchItem?: NTEBatchItem;
  ntePreview?: { category: string; details?: string };
  changePreview?: ChangePreview;
};

const DEFAULT_FILTERS = { search: '', businessUnit: '', department: '', kind: '', status: '', age: '', dateFrom: '', dateTo: '', quick: 'all', sort: 'newest' };

const KIND_META: Record<Kind, { title: string; badge: string; rule: string }> = {
  account_deletion: {title:'Email Account Deletions',badge:'bg-rose-100 text-rose-800',rule:'Old HRIS email logins awaiting Kay Lacap’s BOD decision.'},
  attendance_fix: {title:'Payroll attendance fixes',badge:'bg-violet-100 text-violet-800',rule:'Review attendance corrections for the selected business unit and cutoff.'},
  attendance: {title:'Attendance',badge:'bg-violet-100 text-violet-800',rule:'Attendance reports awaiting direct-manager or authorized HR action.'},
  nte: { title: 'NTE Approval', badge: 'bg-red-100 text-red-800', rule: 'Notices to Explain awaiting your assigned approval step.' },
  pan: { title: 'PAN', badge: 'bg-purple-100 text-purple-800', rule: 'Personnel Action Notices awaiting your assigned routing step.' },
  wfh: { title: 'WFH', badge: 'bg-blue-100 text-blue-800', rule: 'Work-from-home requests awaiting action in your assigned approval step.' },
  leave: { title: 'Leave', badge: 'bg-yellow-100 text-yellow-800', rule: 'Time-off requests requiring action under the current leave workflow.' },
  overtime: { title: 'Overtime', badge: 'bg-orange-100 text-orange-800', rule: 'Submitted overtime requests requiring action in your approval scope.' },
  requisition: { title: 'Job Requisitions', badge: 'bg-indigo-100 text-indigo-800', rule: 'Requisitions awaiting your configured routing step.' },
  manpower: { title: 'On-call staff', badge: 'bg-teal-100 text-teal-800', rule: 'Manpower requests within your permitted approval scope.' },
  award: { title: 'Awards', badge: 'bg-amber-100 text-amber-800', rule: 'Award nominations awaiting your required approval before certificate issuance.' },
  offer: { title: 'Offer Approval', badge: 'bg-violet-100 text-violet-800', rule: 'Hiring packets awaiting your configured offer approval.' },
  asset: { title: 'Asset Requests', badge: 'bg-cyan-100 text-cyan-800', rule: 'Asset requests awaiting direct-manager or BOD review under the configured workflow.' },
  benefit: { title: 'Benefit Requests', badge: 'bg-emerald-100 text-emerald-800', rule: 'Benefit requests awaiting HR Manager or final BOD / General Manager approval.' },
  pay_package: { title: 'Pay Packages', badge: 'bg-fuchsia-100 text-fuchsia-800', rule: 'Compensation packages awaiting your assigned independent approval.' },
};

const GROUP_ORDER: Kind[] = ['account_deletion','pay_package','attendance_fix','attendance','nte', 'pan', 'benefit', 'award', 'offer', 'asset', 'wfh', 'leave', 'overtime', 'requisition', 'manpower'];
const CHANGE_KINDS = new Set<Kind>(['pan', 'requisition', 'pay_package']);
const BULK_KINDS = new Set<Kind>(['leave', 'wfh', 'overtime', 'nte', 'manpower', ...CHANGE_KINDS]);
const TIME_KINDS = new Set<Kind>(['leave', 'wfh', 'overtime']);
const TIME_DESKTOP_HEADINGS = ['Select', 'Request / Employee', 'Business unit / Department', 'Request details', 'Submitted / Pending', 'Approval step', 'Eligibility', 'Action'];
const OVERTIME_DESKTOP_HEADINGS = ['Select', 'Request / Employee', 'Business unit / Department', 'Request details', 'Week of', 'Submitted / Pending', 'Approval step', 'Eligibility', 'Action'];
const GENERIC_DESKTOP_HEADINGS = ['Select', 'Request / Employee', 'Business unit / Department', 'Submitted / Aging', 'Current step', 'Status', 'Exception / Reason', 'Action'];
const ONCALL_DESKTOP_HEADINGS = ['Select', 'Request / Requester', 'Business unit', 'On-call summary', 'Approval step', 'Action'];
const NTE_DESKTOP_HEADINGS = GENERIC_DESKTOP_HEADINGS.map(heading => heading === 'Exception / Reason' ? 'NTE summary' : heading);
const fmtDate = (date: Date) => date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
const fmtDateRange = (start?: Date, end?: Date) => {
  if (!start) return '—';
  if (!end || end.getTime() === start.getTime()) return fmtDate(start);
  return `${fmtDate(start)}–${fmtDate(end)}`;
};
const dayAge = (date: Date) => Math.max(0, Math.floor((Date.now() - date.getTime()) / 86400000));
const needsIndividualReview = (item: ApprovalItem) => Boolean(item.exception || item.route === 'BOD_REQUIRED');
const reasonTone = (item: ApprovalItem) => needsIndividualReview(item)
  ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-100'
  : 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100';
const eligibilityLabel = (item: ApprovalItem) => needsIndividualReview(item) ? 'Exception' : 'Eligible';
const eligibilityReason = (item: ApprovalItem) => item.exception || item.reason || (item.route === 'BOD_REQUIRED' ? 'Additional approval is required.' : 'Request is within the configured approval policy.');

const ApprovalMobileCard: React.FC<{
  item: ApprovalItem;
  requested: boolean;
  selected: boolean;
  onSelect: (checked: boolean) => void;
}> = ({ item, requested, selected, onSelect }) => {
  const week = getOvertimeWeekDetails(item.approvalContext);
  const monthlyWfhDays = approvalContextNumber(item.approvalContext, 'monthWfhDays');
  const requestLeaveDays = approvalContextNumber(item.approvalContext, 'requestDays');
  const threshold = approvalContextNumber(item.approvalContext, 'threshold');
  const month = item.approvalContext?.month ? String(item.approvalContext.month) : undefined;
  const statusLabel = item.kind === 'manpower' ? item.currentStep : getApprovalStatusLabel(item.status);
  const isTimeRequest = TIME_KINDS.has(item.kind);
  const isOnCall = item.kind === 'manpower';
  const detail = isTimeRequest ? item.details : item.reason || item.details;

  return <article className={`rounded-xl border p-4 shadow-sm ${requested ? 'border-indigo-400 bg-indigo-50 ring-1 ring-indigo-300 dark:bg-indigo-950' : 'border-slate-200 bg-white dark:border-slate-600 dark:bg-slate-800'}`}>
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${KIND_META[item.kind].badge}`}>{KIND_META[item.kind].title}</span><p className="mt-2 text-xs font-bold uppercase tracking-wide text-indigo-600 dark:text-indigo-300">{item.reference}</p><h3 className="break-words text-base font-bold text-slate-900 dark:text-white">{item.employee}</h3>{item.kind === 'offer' && <p className="mt-1 text-sm font-bold text-violet-700 dark:text-violet-300">Hiring for: {item.details || 'Position not recorded'}</p>}</div>
      {item.bulkSelectable && <label className="flex min-h-11 flex-shrink-0 items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-200"><input type="checkbox" aria-label={`Select ${item.reference} for bulk approval`} checked={selected} onChange={event => onSelect(event.target.checked)} /> Select</label>}
    </div>
    {(item.kind === 'wfh' || item.kind === 'overtime') && <p className="mt-1 text-sm font-semibold text-slate-600 dark:text-slate-300">{item.position || 'Position not recorded'}</p>}
    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{item.businessUnit}{!isOnCall && ` · ${item.department}`}</p>
    {!isOnCall && item.employeeCode && <p className="text-xs text-slate-500 dark:text-slate-400">Employee ID: {item.employeeCode}</p>}
    {isOnCall && item.onCallSummary && <div className="mt-4"><OnCallApprovalSummary summary={item.onCallSummary} /><p className="mt-3"><span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">{item.currentStep}</span></p></div>}
    {!isOnCall && <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
      <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Submitted</dt><dd className="mt-0.5 font-medium">{fmtDate(item.start)}</dd></div>
      <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Pending</dt><dd className={`mt-0.5 font-medium ${dayAge(item.start) >= 3 ? 'text-red-600 dark:text-red-300' : ''}`}>{dayAge(item.start)} day{dayAge(item.start) === 1 ? '' : 's'}</dd></div>
      <div className="col-span-2"><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Request details</dt><dd className="mt-0.5 font-medium">{item.kind === 'overtime' ? <>{fmtDate(item.requestStart || item.start)}<span className="mt-1 block">{item.duration}</span></> : isTimeRequest ? <>{fmtDateRange(item.requestStart, item.requestEnd)}<span className="mt-1 block text-slate-600 dark:text-slate-300">{item.duration}</span></> : item.duration}</dd></div>
      <div className="col-span-2"><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Approval step</dt><dd className="mt-1"><span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">{item.approvalStep || item.currentStep}</span></dd></div>
      {!isTimeRequest && <div className="col-span-2"><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Status</dt><dd className="mt-1"><span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-100">{statusLabel}</span></dd></div>}
      {isTimeRequest && item.kind !== 'leave' && <div className={`col-span-2 rounded-lg border p-3 ${reasonTone(item)}`}><dt className="text-xs font-bold uppercase tracking-wide">{eligibilityLabel(item)}</dt><dd className="mt-1 font-medium">{eligibilityReason(item)}</dd></div>}
      {CHANGE_KINDS.has(item.kind) && <div className="col-span-2"><ApprovalChangeSummary preview={item.changePreview} /></div>}
      {item.kind === 'nte' && <div className="col-span-2 rounded-lg border border-slate-200 p-3 dark:border-slate-600"><dt className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">NTE summary</dt><dd><NTEApprovalPreview category={item.ntePreview?.category} details={item.ntePreview?.details} /></dd></div>}
      {item.kind === 'overtime' && week.range && <div className="col-span-2 border-t border-slate-200 pt-3 dark:border-slate-600"><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Week of</dt><dd className="mt-0.5 font-semibold">{week.range}</dd>{week.workweekNote && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{week.workweekNote}</p>}</div>}
      {item.kind === 'wfh' && month && <div className="col-span-2 border-t border-slate-200 pt-3 dark:border-slate-600"><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Month covered</dt><dd className="mt-0.5 font-semibold">{month}</dd></div>}
      {detail && <div className="col-span-2"><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Details</dt><dd className="mt-0.5 break-words">{detail}</dd></div>}
      {item.kind === 'overtime' && week.weeklyOt && <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Weekly OT</dt><dd className="mt-0.5 font-semibold">{week.weeklyOt}</dd></div>}
      {item.kind === 'overtime' && week.total && <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Weekly total — {week.range || 'covered week'}</dt><dd className="mt-0.5 font-semibold">{week.total}</dd></div>}
      {item.kind === 'wfh' && monthlyWfhDays !== undefined && <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Monthly WFH</dt><dd className="mt-0.5 font-semibold">{formatApprovalNumber(monthlyWfhDays)} day{monthlyWfhDays === 1 ? '' : 's'}</dd></div>}
      {item.kind === 'wfh' && threshold !== undefined && <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Monthly limit</dt><dd className="mt-0.5 font-semibold">{formatApprovalNumber(threshold)} days</dd></div>}
      {item.kind === 'leave' && requestLeaveDays !== undefined && <div><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Leave requested</dt><dd className="mt-0.5 font-semibold">{formatApprovalNumber(requestLeaveDays)} day{requestLeaveDays === 1 ? '' : 's'}</dd></div>}
    </dl>}
    {item.kind === 'leave' && <div className="mt-3"><LeaveApprovalSummary requestId={item.id} />{item.exception && <p className="mt-2 text-sm text-amber-700">{item.exception}</p>}</div>}
    {(item.nextStep || item.route === 'BOD_REQUIRED') && <div className="mt-4 flex flex-wrap gap-2"><span className="rounded-full bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700 dark:bg-violet-950 dark:text-violet-200">{item.nextStep || 'Additional BOD approval required'}</span></div>}
    {!isTimeRequest && item.exception && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-100">⚠ {item.exception}</p>}
    <Link className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-indigo-600 px-4 py-2.5 text-center font-bold text-white hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 dark:focus:ring-offset-slate-800" to={item.reviewUrl} aria-label={`Review ${KIND_META[item.kind].title} request ${item.reference} for ${item.employee}`}>Review request</Link>
  </article>;
};

export default function ApprovalCenter() {
  const location = useLocation();
  const pendingSection = useRef<HTMLDivElement>(null);
  const [searchParams] = useSearchParams();
  const queueKind = GROUP_ORDER.includes(searchParams.get('type') as Kind) ? searchParams.get('type') as Kind : null;
  const navigate = useNavigate();
  const { user } = useAuth();
  const { approverConfigs } = useSettings();
  const roles = new Set([user?.role, ...(user?.roles || [])].filter(Boolean));
  const [reporteeIds, setReporteeIds] = useState<string[]>([]);
  const [employeeMeta, setEmployeeMeta] = useState<Record<string, EmployeeMeta>>({});
  const [businessUnitLabels, setBusinessUnitLabels] = useState<Record<string, string>>({});
  const [departmentLabels, setDepartmentLabels] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Kind | null>(() => queueKind);
  const [decisionMessage, setDecisionMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const stopChangeBatch = useRef(false);
  const [stopRequested, setStopRequested] = useState(false);
  const [confirming, setConfirming] = useState<{ kind: Kind; ids: string[]; nteItems?: NTEBatchItem[]; onCallItems?: OnCallBatchItem[]; changeItems?: ChangeBatchItem[] } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [disapproving,setDisapproving]=useState<{kind:'leave'|'wfh'|'overtime';items:ApprovalItem[]}|null>(null);
  const [result, setResult] = useState<any>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [schedulePending, setSchedulePending] = useState<any[]>([]);
  const [obPendingCount, setObPendingCount] = useState(0);
  const [inventoryPendingCount,setInventoryPendingCount]=useState(0);
  // Explicit category links open a focused queue; general navigation opens all pending.
  const [filters, setFilters] = useState(() => ({ ...DEFAULT_FILTERS, kind: queueKind || '' }));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showRecentDecisions, setShowRecentDecisions] = useState(false);
  useLayoutEffect(() => {
    setShowRecentDecisions(false);
    // Run after the lazy page mounts as well as on repeated footer visits.
    pendingSection.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [location.key]);
  const approvals = useApprovals({ user, isHR: roles.has(Role.HRStaff), reporteeIds, kind: queueKind });
  const additional = useAdditionalApprovals(user, queueKind, true);
  const attendance = useAttendanceIssues({enabled: !queueKind || queueKind === 'attendance'});
  const fixes = useAttendanceFixBatches(!queueKind || queueKind === 'attendance_fix' ? user?.id : undefined);
  const requestedItem = getApprovalRequestId(searchParams);
  const requestedType = searchParams.get('type');
  const requestedFix = queueKind === 'attendance_fix' ? fixes.batches.find(batch => batch.id === requestedItem) : undefined;
  const requestedLeave = requestedType === 'leave' ? approvals.pendingLeaveApprovals.find(request => request.id === requestedItem) || null : null;
  const requestedWfh = requestedType === 'wfh' ? approvals.pendingWfhApprovals.find(request => request.id === requestedItem) || null : null;
  const requestedOvertime = requestedType === 'overtime' ? approvals.pendingOtApprovals.find(request => request.id === requestedItem) || null : null;
  const requestedManpower = requestedType === 'manpower' ? approvals.pendingManpowerApprovals.find(request => request.id === requestedItem) || null : null;
  const requestedPayPackage = requestedType === 'pay_package' ? additional.pendingPayPackageApprovals.find(request => request.id === requestedItem) || null : null;

  const closeRequestedReview = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('item');
    next.delete('review');
    navigate({ pathname: '/approvals', search: next.toString() ? `?${next.toString()}` : '' }, { replace: true });
  };

  useEffect(() => {
    const requestedType = searchParams.get('type');
    const kind = GROUP_ORDER.includes(requestedType as Kind) ? requestedType as Kind : '';
    const requestedReview = searchParams.get('review');
    const quick = requestedReview === 'exceptions' ? 'exceptions' : undefined;
    setExpanded(kind || null);
    setFilters({ ...DEFAULT_FILTERS, kind, quick: quick || 'all' });
    setFiltersOpen(false);
    setSelected(new Set());
  }, [searchParams]);

  useEffect(() => {
    if (!user || queueKind) return;
    supabase.rpc('get_my_direct_report_ids').then(({ data, error }) => {
      if (error) setLoadError(`Approver scope could not be loaded: ${error.message}`);
      else setReporteeIds((data || []).map((row: any) => row.id));
    });
  }, [user?.id, queueKind]);

  // Schedule proposals use their existing, separately scoped workflow. Surface
  // the same pending records in the central queue so a GM/BOD does not have to
  // discover them only from the dashboard card.
  useEffect(() => {
    if (!user || queueKind) return;
    let active = true;
    const load = async () => {
      const { data, error } = await supabase.rpc('get_bod_schedule_workflow', { p_week: null });
      if (!active) return;
      if (error) { setSchedulePending([]); return; }
      setSchedulePending(Array.isArray(data?.pending) ? data.pending : []);
    };
    void load();
    const onFocus = () => { void load(); };
    window.addEventListener('focus', onFocus);
    return () => { active = false; window.removeEventListener('focus', onFocus); };
  }, [user?.id, queueKind]);

  useEffect(() => {
    Promise.all([supabase.from('business_units').select('id,name'), supabase.from('departments').select('id,name')]).then(([businessUnits, departments]) => {
      if (businessUnits.error || departments.error) return setLoadError(`Approval labels could not be loaded: ${businessUnits.error?.message || departments.error?.message}`);
      setBusinessUnitLabels(Object.fromEntries((businessUnits.data || []).map((row: any) => [row.id, row.name])));
      setDepartmentLabels(Object.fromEntries((departments.data || []).map((row: any) => [row.id, row.name])));
    });
  }, []);

  useEffect(() => {
    const ids = Array.from(new Set([
      ...approvals.pendingLeaveApprovals.map(row => row.employeeId), ...approvals.pendingWfhApprovals.map(row => row.employeeId),
      ...approvals.pendingOtApprovals.map(row => row.employeeId), ...approvals.pendingManpowerApprovals.map(row => row.requestedBy),
      ...additional.pendingNTEApprovals.map(row => row.employeeId), ...additional.pendingPANApprovals.map(row => row.employeeId),
      ...additional.pendingAwardApprovals.map(row => row.employeeId),
      ...additional.pendingAssetApprovals.map(row => row.employeeId),
      ...additional.pendingBenefitApprovals.map(row => row.employeeId),
      ...additional.pendingPayPackageApprovals.map(row => row.employeeId),
    ].filter(Boolean))) as string[];
    if (!ids.length) return setEmployeeMeta({});
    supabase.from('hris_users').select('id,employee_id,position,business_unit_id,business_unit,department_id,department,status').in('id', ids).then(({ data, error }) => {
      if (error) return setLoadError(`Employee scope data could not be loaded: ${error.message}`);
      setEmployeeMeta(Object.fromEntries((data || []).map((row: any) => [row.id, {
        employeeId: row.employee_id, position: row.position || undefined, businessUnitId: row.business_unit_id,
        businessUnit: row.business_unit || businessUnitLabels[row.business_unit_id] || 'Not assigned',
        departmentId: row.department_id, department: row.department || departmentLabels[row.department_id] || 'Not assigned',
        active: String(row.status || 'active').toLowerCase() === 'active',
      }])));
    });
  }, [approvals.pendingLeaveApprovals, approvals.pendingWfhApprovals, approvals.pendingOtApprovals, approvals.pendingManpowerApprovals, additional.pendingNTEApprovals, additional.pendingPANApprovals, additional.pendingAwardApprovals, additional.pendingAssetApprovals, additional.pendingBenefitApprovals, additional.pendingPayPackageApprovals, businessUnitLabels, departmentLabels]);

  const items = useMemo<ApprovalItem[]>(() => {
    const metaFor = (id?: string) => employeeMeta[id || ''] || { businessUnit: 'Not assigned', department: 'Not assigned', active: true };
    const leave: ApprovalItem[] = approvals.pendingLeaveApprovals.map(row => {
      const meta = metaFor(row.employeeId), requestStart = new Date(row.startDate), requestEnd = new Date(row.endDate);
      const submittedAt = row.createdAt ? new Date(row.createdAt) : requestStart;
      const exception = !meta.active ? 'Employee is inactive' : requestEnd < requestStart ? 'Request dates are invalid' : Number(row.durationDays) <= 0 || Number(row.durationDays) > 30 ? 'Unusual duration' : undefined;
      const requiresBod = row.approvalRoute === 'BOD_REQUIRED';
      return { id: row.id, canonicalKey: `leave:${row.id}:${row.status}`, kind: 'leave', reference: `LEAVE-${String(row.id).slice(0, 8).toUpperCase()}`, employeeId: row.employeeId, employee: row.employeeName, employeeCode: meta.employeeId, businessUnitId: meta.businessUnitId, businessUnit: meta.businessUnit, departmentId: meta.departmentId, department: meta.department, start: submittedAt, end: requestEnd, requestStart, requestEnd, duration: `${approvals.leaveTypes.find(type => type.id === row.leaveTypeId)?.name || 'Leave'} · ${formatApprovalNumber(row.durationDays)} day${Number(row.durationDays) === 1 ? '' : 's'}`, status: String(row.status), currentStep: getApprovalStepLabel(row.status), approvalStep: getApprovalActionLabel(row.status), details: row.reason, reason: getTimeApprovalReason('leave', row.approvalContext, row.approvalReason, requiresBod), exception, nextStep: getTimeApprovalNextStep(row.status, requiresBod), bulkSelectable: true, route: row.approvalRoute, approvalContext: row.approvalContext, reviewUrl: getApprovalReviewUrl('leave', row.id) };
    });
    const wfh: ApprovalItem[] = approvals.pendingWfhApprovals.map(row => {
      const meta = metaFor(row.employeeId), requestStart = new Date(row.date), requestEnd = new Date(row.endDate || row.date);
      const submittedAt = row.createdAt ? new Date(row.createdAt) : requestStart;
      const days = Math.floor((requestEnd.getTime() - requestStart.getTime()) / 86400000) + 1;
      const overlap = approvals.pendingLeaveApprovals.some(leaveRow => leaveRow.employeeId === row.employeeId && new Date(leaveRow.startDate) <= requestEnd && new Date(leaveRow.endDate) >= requestStart);
      const exception = !meta.active ? 'Employee is inactive' : requestEnd < requestStart ? 'Request dates are invalid' : days > 31 ? 'Unusual duration' : overlap ? 'Overlapping leave request' : String(row.status) === 'WFH_FOR_TIMEKEEPING' ? 'Timekeeping verification requires individual review' : undefined;
      const requiresBod = row.approvalRoute === 'BOD_REQUIRED';
      return { id: row.id, canonicalKey: `wfh:${row.id}:${row.status}`, kind: 'wfh', reference: `WFH-${String(row.id).slice(0, 8).toUpperCase()}`, employeeId: row.employeeId, employee: row.employeeName, employeeCode: meta.employeeId, position: meta.position, businessUnitId: meta.businessUnitId, businessUnit: meta.businessUnit, departmentId: meta.departmentId, department: meta.department, start: submittedAt, end: requestEnd, requestStart, requestEnd, duration: `${days} day${days === 1 ? '' : 's'}`, status: String(row.status), currentStep: getApprovalStepLabel(row.status), approvalStep: getApprovalActionLabel(row.status), details: row.reason, reason: getTimeApprovalReason('wfh', row.approvalContext, row.approvalReason, requiresBod), exception, nextStep: getTimeApprovalNextStep(row.status, requiresBod), bulkSelectable: true, route: row.approvalRoute, approvalContext: row.approvalContext, reviewUrl: getApprovalReviewUrl('wfh', row.id) };
    });
    const overtime: ApprovalItem[] = approvals.pendingOtApprovals.map(row => {
      const meta = metaFor(row.employeeId), start = new Date(row.submittedAt || row.date), requestStart = new Date(row.date);
      const exception = !meta.active ? 'Employee is inactive' : !String(row.reason || '').trim() ? 'Missing reason' : undefined;
      const requiresBod = row.approvalRoute === 'BOD_REQUIRED';
      return { id: row.id, canonicalKey: `overtime:${row.id}:${row.status}`, kind: 'overtime', reference: `OT-${String(row.id).slice(0, 8).toUpperCase()}`, employeeId: row.employeeId, employee: row.employeeName, employeeCode: meta.employeeId, position: meta.position, businessUnitId: meta.businessUnitId, businessUnit: meta.businessUnit, departmentId: meta.departmentId, department: meta.department, start, end: requestStart, requestStart, requestEnd: requestStart, duration: `${row.startTime || '—'}–${row.endTime || '—'}`, status: String(row.status), currentStep: getApprovalStepLabel(row.status), approvalStep: getApprovalActionLabel(row.status), details: row.reason, reason: getTimeApprovalReason('overtime', row.approvalContext, row.approvalReason, requiresBod), exception, nextStep: getTimeApprovalNextStep(row.status, requiresBod), bulkSelectable: true, route: row.approvalRoute, approvalContext: row.approvalContext, reviewUrl: getApprovalReviewUrl('overtime', row.id) };
    });
    const manpower: ApprovalItem[] = approvals.pendingManpowerApprovals.map(row => {
      const meta = metaFor(row.requestedBy), start = new Date(row.createdAt || row.date);
      const summary = getOnCallApprovalSummary(row);
      const exception = !meta.active ? 'Requester is inactive' : row.approvalIssue || (!summary.complete ? 'Some request details need review.' : undefined);
      const stage = row.approvalStage === 'BOD_GM' ? 'BOD / GM approval' : 'Business Unit Manager approval';
      const reference = `MP-${String(row.id).slice(0, 8).toUpperCase()}`;
      return { id: row.id, canonicalKey: `manpower:${row.id}:${JSON.stringify(row.approvalSnapshot)}`, kind: 'manpower', reference, employeeId: row.requestedBy, employee: row.requesterName, employeeCode: meta.employeeId, businessUnitId: row.businessUnitId || meta.businessUnitId, businessUnit: row.businessUnitName || meta.businessUnit, departmentId: row.departmentId || meta.departmentId, department: meta.department, start, end: start, duration: summary.staffLabel, status: String(row.status), currentStep: stage, reason: summary.reason, exception, onCallSummary: summary, onCallBatchItem: { id: row.id, reference, employee: row.requesterName, businessUnit: row.businessUnitName, summary, snapshot: row.approvalSnapshot! }, bulkSelectable: Boolean(row.approvalSnapshot && !exception && row.clarificationStatus !== 'requested'), reviewUrl: getApprovalReviewUrl('manpower', row.id) };
    });
    const ntes: ApprovalItem[] = additional.pendingNTEApprovals.map(row => {
      const meta = metaFor(row.employeeId);
      return { id: row.id, canonicalKey: row.canonicalKey, kind: 'nte', reference: row.reference, employeeId: row.employeeId, employee: row.employeeName, employeeCode: meta.employeeId, businessUnitId: row.businessUnitId || meta.businessUnitId, businessUnit: row.businessUnit || meta.businessUnit, departmentId: meta.departmentId, department: meta.department, start: row.createdAt, end: row.deadline || row.createdAt, duration: `${dayAge(row.createdAt)} day${dayAge(row.createdAt) === 1 ? '' : 's'} pending`, status: row.status, currentStep: row.currentStep, details: `${row.caseReference} · ${row.category} · Handler: ${row.assignedHandler}`, ntePreview: { category: row.category, details: row.allegationDetails }, nteBatchItem: { id: row.id, approvalId: row.approvalId, updatedAt: row.updatedAt, reference: row.reference, employee: row.employeeName, category: row.category, details: row.allegationDetails }, bulkSelectable: Boolean(row.approvalId && row.updatedAt), reviewUrl: getApprovalReviewUrl('nte', row.id) };
    });
    const pans: ApprovalItem[] = additional.pendingPANApprovals.map(row => {
      const meta = metaFor(row.employeeId);
      return { id: row.id, canonicalKey: row.canonicalKey, kind: 'pan', reference: row.reference, employeeId: row.employeeId, employee: row.employeeName, employeeCode: meta.employeeId, businessUnitId: meta.businessUnitId, businessUnit: meta.businessUnit, departmentId: meta.departmentId, department: meta.department, start: row.createdAt, end: row.effectiveDate, duration: `Effective ${fmtDate(row.effectiveDate)}`, status: row.status, currentStep: row.currentStep, details: row.action, changePreview: row.changePreview, bulkSelectable: Boolean(row.changePreview?.snapshot && !row.changePreview.approvalIssue), reviewUrl: getApprovalReviewUrl('pan', row.id) };
    });
    const requisitions: ApprovalItem[] = additional.pendingRequisitionApprovals.map(row => ({ id: row.id, canonicalKey: row.canonicalKey, kind: 'requisition', reference: row.reference, employee: row.title, businessUnitId: row.businessUnitId, businessUnit: businessUnitLabels[row.businessUnitId || ''] || 'Not assigned', departmentId: row.departmentId, department: departmentLabels[row.departmentId || ''] || 'Not assigned', start: row.createdAt, end: row.createdAt, duration: 'Routing workflow', status: row.status, currentStep: row.currentStep, changePreview: row.changePreview, bulkSelectable: Boolean(row.changePreview?.snapshot && !row.changePreview.approvalIssue), reviewUrl: getApprovalReviewUrl('requisition', row.id) }));
    const awardItems: ApprovalItem[] = additional.pendingAwardApprovals.map(row => {
      const meta = metaFor(row.employeeId);
      return { id: row.id, canonicalKey: row.canonicalKey, kind: 'award', reference: row.reference, employeeId: row.employeeId, employee: row.employeeName, employeeCode: meta.employeeId, businessUnitId: row.businessUnitId || meta.businessUnitId, businessUnit: businessUnitLabels[row.businessUnitId || ''] || meta.businessUnit, departmentId: row.departmentId || meta.departmentId, department: departmentLabels[row.departmentId || ''] || meta.department, start: row.createdAt, end: row.createdAt, duration: `${dayAge(row.createdAt)} day${dayAge(row.createdAt) === 1 ? '' : 's'} pending`, status: row.status, currentStep: row.currentStep, details: row.awardTitle, bulkSelectable: false, reviewUrl: getApprovalReviewUrl('award', row.id) };
    });
    const offerItems: ApprovalItem[] = additional.pendingOfferApprovals.map(row => ({
      id: row.id,
      canonicalKey: row.canonicalKey,
      kind: 'offer',
      reference: row.reference,
      employeeId: row.candidateId,
      employee: row.candidateName,
      businessUnit: row.businessUnit,
      department: 'Recruitment',
      start: row.createdAt,
      end: row.createdAt,
      duration: `Offer approval · ${row.jobTitle}`,
      status: row.status,
      currentStep: row.currentStep,
      approvalStep: row.currentStep,
      details: row.jobTitle,
      bulkSelectable: false,
      reviewUrl: getApprovalReviewUrl('offer', row.id),
    }));
    const assetItems: ApprovalItem[] = additional.pendingAssetApprovals.map(row => {
      const meta = metaFor(row.employeeId);
      return {
        id: row.id,
        canonicalKey: row.canonicalKey,
        kind: 'asset',
        reference: `ASSET-${String(row.id).slice(0, 8).toUpperCase()}`,
        employeeId: row.employeeId,
        employee: row.employeeName,
        employeeCode: meta.employeeId,
        businessUnitId: row.businessUnitId || meta.businessUnitId,
        businessUnit: businessUnitLabels[row.businessUnitId || ''] || meta.businessUnit,
        departmentId: row.departmentId || meta.departmentId,
        department: departmentLabels[row.departmentId || ''] || meta.department,
        start: row.createdAt,
        end: row.createdAt,
        duration: row.approvalProgress,
        status: row.viewerActionStatus === 'Approved' ? 'Approved by you' : row.isActionable ? 'Pending action' : 'Read-only',
        currentStep: row.currentStep,
        approvalStep: row.currentStep,
        details: row.assetDescription,
        reason: row.isActionable ? 'This approval is assigned to you.' : row.currentStep,
        exception: row.approvalIssue,
        bulkSelectable: false,
        route: row.approvalStage === 'BOD' ? 'BOD_REQUIRED' : 'MANAGER_ONLY',
        reviewUrl: getApprovalReviewUrl('asset', row.id),
      };
    });
    const benefitItems: ApprovalItem[] = additional.pendingBenefitApprovals.map(row => {
      const meta = metaFor(row.employeeId);
      return {
        id: row.id,
        canonicalKey: row.canonicalKey,
        kind: 'benefit',
        reference: `BEN-${String(row.id).slice(0, 8).toUpperCase()}`,
        employeeId: row.employeeId,
        employee: row.employeeName,
        employeeCode: meta.employeeId,
        businessUnitId: meta.businessUnitId,
        businessUnit: meta.businessUnit,
        departmentId: meta.departmentId,
        department: meta.department,
        start: row.submissionDate,
        end: row.dateNeeded,
        duration: `Needed ${fmtDate(row.dateNeeded)}`,
        status: row.status,
        currentStep: row.currentStep,
        approvalStep: row.currentStep,
        details: row.benefitTypeName,
        reason: row.details,
        bulkSelectable: false,
        route: row.status === 'Pending Board Approval' ? 'BOD_REQUIRED' : 'MANAGER_ONLY',
        reviewUrl: getApprovalReviewUrl('benefit', row.id),
      };
    });
    const payPackageItems: ApprovalItem[] = additional.pendingPayPackageApprovals.map(row => ({
      id: row.id,
      canonicalKey: `pay_package:${row.id}:pending`,
      kind: 'pay_package',
      reference: `PAY-${String(row.id).slice(0, 8).toUpperCase()}`,
      employeeId: row.employeeId,
      employee: row.employeeName,
      employeeCode: row.employeeCode,
      businessUnitId: row.businessUnitId,
      businessUnit: row.businessUnit,
      departmentId: row.departmentId,
      department: row.department,
      start: new Date(row.createdAt),
      end: new Date(`${row.effectiveFrom}T00:00:00`),
      duration: `Effective ${fmtDate(new Date(`${row.effectiveFrom}T00:00:00`))} · ₱${Number(row.baseAmount).toLocaleString('en-PH')} / ${row.rateType}`,
      status: 'Pending approval',
      currentStep: 'Independent pay-package approval',
      approvalStep: 'Your compensation review',
      details: `Submitted by ${row.submittedBy} · Waiting for ${row.pendingApprovers.join(' or ') || 'assigned reviewer'}`,
      changePreview: row.changePreview,
      bulkSelectable: Boolean(row.changePreview?.snapshot && !row.changePreview.approvalIssue),
      reviewUrl: getApprovalReviewUrl('pay_package', row.id),
    }));
    const accountDeletionItems: ApprovalItem[] = (additional.pendingAccountDeletionApprovals || []).map(row=>({id:row.id,canonicalKey:`account_deletion:${row.id}`,kind:'account_deletion',reference:`DEL-${row.id.slice(0,8).toUpperCase()}`,employeeId:row.targetId,employee:row.employeeName,businessUnit:'HRIS account',department:'Account access',start:new Date(row.createdAt),end:new Date(row.createdAt),duration:row.email,status:row.status,currentStep:'Kay Lacap · BOD approval',reason:row.reason,details:row.email,bulkSelectable:false,reviewUrl:getApprovalReviewUrl('account_deletion',row.id)}));
    const fixItems: ApprovalItem[] = fixes.batches.map(batch => ({
      id: batch.id, canonicalKey: 'attendance_fix:' + batch.id, kind: 'attendance_fix',
      reference: batch.filename, employee: batch.scope_name, businessUnitId: batch.business_unit_id,
      businessUnit: batch.scope_name, department: 'Payroll', start: new Date(batch.submitted_at),
      end: new Date(batch.submitted_at), duration: batch.date_from + ' – ' + batch.date_to,
      details: batch.eligible + ' eligible fixes · ' + batch.date_from + ' – ' + batch.date_to,
      status: 'Pending approval', currentStep: batch.status === 'pending_bod' ? 'BOD approval' : 'HR Manager review',
      route: batch.status === 'pending_bod' ? 'BOD_REQUIRED' : undefined,
      bulkSelectable: false, reviewUrl: getApprovalReviewUrl('attendance_fix',batch.id),
    }));
    const canonical = new Map<string, ApprovalItem>();
    attendance.pending.forEach(r=>canonical.set('attendance:'+r.id,{id:r.id,canonicalKey:'attendance:'+r.id,kind:'attendance',reference:'ATT-'+r.id.slice(0,8).toUpperCase(),employeeId:r.employee_id,employee:r.employeeName,employeeCode:r.employeeCode,businessUnit:r.businessUnit||'Not assigned',department:r.department||'Not assigned',start:new Date(r.submitted_at),end:new Date(r.due_at),duration:r.work_date,status:'Pending approval',currentStep:'Direct manager / HR review',details:issueLabels[r.kind]+' · '+shiftText(r.schedule),reason:r.category,exception:new Date(r.due_at).getTime()<Date.now()?'Overdue attendance response':undefined,bulkSelectable:false,reviewUrl:getApprovalReviewUrl('attendance',r.id)}));
    [...fixItems, ...accountDeletionItems, ...payPackageItems, ...ntes, ...pans, ...benefitItems, ...awardItems, ...offerItems, ...assetItems, ...wfh, ...leave, ...overtime, ...requisitions, ...manpower].forEach(item => { if (!canonical.has(item.canonicalKey)) canonical.set(item.canonicalKey, item); });
    return Array.from(canonical.values());
  }, [approvals, additional, fixes.batches, attendance.rows, employeeMeta, businessUnitLabels, departmentLabels]);

  const filtered = useMemo(() => items.filter(item => {
    if (queueKind && item.kind !== queueKind) return false;
    const query = filters.search.trim().toLowerCase(), age = dayAge(item.start);
    if (query && !`${item.employee} ${item.employeeCode || ''} ${item.reference} ${item.details || ''} ${item.reason || ''}`.toLowerCase().includes(query)) return false;
    if (filters.businessUnit && item.businessUnitId !== filters.businessUnit) return false;
    if (filters.department && item.departmentId !== filters.department) return false;
    if (filters.status && item.status !== filters.status) return false;
    if (filters.dateFrom && item.start < new Date(`${filters.dateFrom}T00:00:00`)) return false;
    if (filters.dateTo && item.start > new Date(`${filters.dateTo}T23:59:59`)) return false;
    if ((filters.age === 'today' || filters.quick === 'today') && age !== 0) return false;
    if ((filters.age === 'overdue' || filters.quick === 'overdue') && age < 3) return false;
    if (filters.quick === 'exceptions' && !needsIndividualReview(item)) return false;
    return true;
  }).sort((a, b) => filters.sort === 'newest' ? b.start.getTime() - a.start.getTime() : a.start.getTime() - b.start.getTime()), [items, filters, queueKind]);

  const activeGroupKinds = useMemo(() => GROUP_ORDER.filter(kind => filtered.some(item => item.kind === kind)), [filtered]);
  const groups = useMemo(() => activeGroupKinds.map(kind => ({ kind, items: filtered.filter(item => item.kind === kind) })), [activeGroupKinds, filtered]);
  const exceptionCount = items.filter(needsIndividualReview).length;
  const dueTodayCount = items.filter(item => dayAge(item.start) === 0).length;
  const overdueCount = items.filter(item => dayAge(item.start) >= 3).length;
  const managerOnlyCount = items.filter(item => item.route === 'MANAGER_ONLY').length;
  const bodRequiredCount = items.filter(item => item.route === 'BOD_REQUIRED').length;
  const businessUnits = Array.from(new Map(items.filter(item => item.businessUnitId).map(item => [item.businessUnitId!, item.businessUnit])).entries());
  const departments = Array.from(new Map(items.filter(item => item.departmentId).map(item => [item.departmentId!, item.department])).entries());
  const statuses: string[] = Array.from(new Set<string>(items.map(item => item.status))).sort();
  const appliedFilterCount = Object.entries(filters).filter(([key, value]) => {
    if (key === 'sort') return value !== DEFAULT_FILTERS.sort;
    if (key === 'quick') return value !== 'all';
    return Boolean(value);
  }).length;

  const showAllPending = () => {
    setFilters({ ...DEFAULT_FILTERS });
    setSelected(new Set());
    navigate('/approvals', { replace: true });
  };

  const openConfirm = (kind: Kind, ids: string[]) => {
    if (busy) return;
    const nteItems = kind === 'nte' ? items.filter(item => item.kind === 'nte' && item.bulkSelectable && ids.includes(item.id)).map(item => ({ ...item.nteBatchItem! })) : undefined;
    const onCallItems = kind === 'manpower' ? items.filter(item => item.kind === 'manpower' && item.bulkSelectable && ids.includes(item.id)).map(item => structuredClone(item.onCallBatchItem!)) : undefined;
    const changeItems = CHANGE_KINDS.has(kind) ? items.filter(item => item.kind === kind && item.bulkSelectable && ids.includes(item.id)).map(item => ({ id: item.id, kind: item.changePreview!.kind, snapshot: item.changePreview!.snapshot, reference: item.reference, employee: item.employee, preview: structuredClone(item.changePreview!) })) : undefined;
    setConfirmed(false); setResult(null);
    setConfirming({ kind, ids: changeItems ? changeItems.map(item => item.id) : onCallItems ? onCallItems.map(item => item.id) : nteItems ? nteItems.map(item => item.id) : ids, nteItems, onCallItems, changeItems });
  };
  const runBulk = async () => {
    if (!confirming || !confirmed || busy || !confirming.ids.length || !BULK_KINDS.has(confirming.kind)) return;
    stopChangeBatch.current = false; setStopRequested(false);
    setBusy(true); setResult(null);
    try {
      if (confirming.kind === 'nte') {
        await approveNTEBatch(confirming.nteItems || [], setResult);
      } else if (confirming.kind === 'manpower') {
        await approveOnCallBatch(confirming.onCallItems || [], setResult);
      } else if (confirming.changeItems) {
        await approveChangeBatch(confirming.changeItems, setResult, undefined, () => stopChangeBatch.current);
      } else {
        const { data, error } = await supabase.rpc('bulk_approve_requests', { p_request_type: confirming.kind, p_request_ids: confirming.ids, p_idempotency_key: crypto.randomUUID(), p_confirm_policy: true });
        if (error) throw new Error(error.message);
        setResult(data);
      }
      setSelected(new Set());
      // Queue refreshes must not keep a finished decision batch in Processing.
      void Promise.allSettled([approvals.refreshApprovals(), additional.refreshAdditionalApprovals()]);
    } catch (error) {
      setResult({ error: error instanceof Error ? error.message : 'Could not complete the batch. Refresh before retrying.' });
    } finally { setBusy(false); }
  };

  if (!user) return null;
  const loading = approvals.approvalsLoading || additional.additionalApprovalsLoading || attendance.loading || fixes.loading;
  const error = approvals.approvalError || additional.additionalApprovalError || attendance.error || fixes.error || loadError;
  const controlClasses = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 shadow-sm outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-slate-500 dark:bg-slate-700 dark:text-white dark:placeholder:text-slate-300 dark:focus:border-indigo-400 dark:focus:ring-indigo-900';
  return <div ref={pendingSection} id="pending-approvals" className="scroll-mt-24 space-y-5 pb-12 text-slate-900 dark:text-slate-100" style={{overflowAnchor: 'none'}}>
    {disapproving&&<BulkDisapprovalDialog kind={disapproving.kind} items={disapproving.items} onClose={()=>setDisapproving(null)} onDone={async()=>{setSelected(new Set());await approvals.refreshApprovals();}} />}
    {decisionMessage && <ApprovalOutcome message={decisionMessage} onReturn={() => { setDecisionMessage(''); closeRequestedReview(); }} />}
    <div className="flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-3xl font-bold text-slate-900 dark:text-white">{queueKind ? `${KIND_META[queueKind].title} · Pending` : 'Approval Center'}</h1>{!queueKind && <p className="mt-1 text-slate-500 dark:text-slate-300">The single queue for every approval requiring your action.</p>}</div><Link to="/dashboard" className="font-semibold text-indigo-600 dark:text-indigo-300">← Dashboard</Link></div>
    {loading && <p role="status" className="text-sm text-slate-500 dark:text-slate-300">Updating approval queues…</p>}
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800"><b>Some approval data could not be loaded.</b> {error} <button onClick={() => Promise.all([approvals.refreshApprovals(), additional.refreshAdditionalApprovals(), attendance.load(), fixes.load()])} className="min-h-11 font-semibold underline">Retry loading approvals</button></div>}
    {requestedItem && !['offer', 'asset'].includes(requestedType || '') && !loading && !items.some(item => item.id === requestedItem) && !error && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900"><b>This request is no longer awaiting your action.</b> It may already be processed, reassigned, or outside your authorized scope.</div>}
    {!approverConfigs.conditionalTimeApprovals.valid && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900"><b>Conditional approval routing needs an Admin.</b> {approverConfigs.conditionalTimeApprovals.invalid_reason || 'At least one active BOD approver must be selected.'}</div>}
    {!queueKind && <><div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">{[['Pending approvals', items.length + schedulePending.length + obPendingCount + inventoryPendingCount, 'bg-blue-50 text-blue-700'], ['Manager only', managerOnlyCount, 'bg-emerald-50 text-emerald-700'], ['BOD required', bodRequiredCount, 'bg-violet-50 text-violet-700'], ['Due today', dueTodayCount, 'bg-orange-50 text-orange-700'], ['Overdue', overdueCount, 'bg-red-50 text-red-700'], ['High risk / exceptions', exceptionCount, 'bg-amber-50 text-amber-700']].map(([label, value, color]) => <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-600 dark:bg-slate-800 sm:p-5"><div className={`inline-flex rounded-lg px-3 py-1 text-2xl font-bold ${color}`}>{value}</div><p className="mt-2 text-sm text-slate-600 dark:text-slate-200">{label}</p></div>)}</div>
    <InventoryApprovalQueue key={'inventory-'+user.id} onCountChange={setInventoryPendingCount} />
    <OBApprovalQueue key={user.id} onCountChange={setObPendingCount} />
    {schedulePending.length > 0 && <section className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-indigo-950 shadow-sm dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-lg font-bold">Employee schedules · {schedulePending.length} pending</h2><p className="mt-1 text-sm">Review submitted employee schedules.</p></div>
        <Link className="inline-flex min-h-11 items-center rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white" to="/dashboard#schedule-approvals">Review schedules</Link>
      </div>
      <ul className="mt-3 space-y-1 text-sm">{schedulePending.map(row => <li key={row.id}>{row.employeeName} · week of {row.week} · {row.reason || 'No note provided'}</li>)}</ul>
    </section>}
    <PayrollAttendanceInbox/></>}
    {requestedFix && <section key={requestedFix.id} className="space-y-2">
      <h2 className="text-lg font-bold">{requestedFix.scope_name} · {requestedFix.date_from} – {requestedFix.date_to}</h2>
      <AttendanceImportApprovals scope={requestedFix.scope_id} from={requestedFix.date_from} to={requestedFix.date_to} reviewId={requestedFix.id}
        onDecision={status=>{setDecisionMessage(status==='refreshed_pending_hr_manager'?'The saved batch was refreshed and sent to the HR Manager for a new review.':status==='refreshed_pending_bod'?'A refreshed batch is ready for BOD review.':status==='approved'?'Attendance fixes approved and applied.':status==='pending_bod'?'Attendance fixes sent for BOD approval.':'Attendance decision saved.');closeRequestedReview();void fixes.load();}}/>
    </section>}
    {queueKind==='attendance_fix' && requestedItem && !requestedFix && !fixes.loading && !fixes.error && <p role="status">This batch is no longer awaiting your approval.</p>}
    {(!queueKind || queueKind==='leave' || queueKind==='overtime') && <TimeApprovalHistory key={user.id} />}
    {queueKind && <button type="button" onClick={() => setFiltersOpen(open => !open)} aria-expanded={filtersOpen} aria-controls="approval-filters" className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold">{filtersOpen ? 'Hide filters' : 'Filter requests'}</button>}
    {(!queueKind || filtersOpen) && <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-600 dark:bg-slate-800">
      <div className="flex items-center justify-between gap-3 lg:hidden"><div><h2 className="font-bold">Filter requests</h2><p className="text-sm text-slate-500 dark:text-slate-300">{appliedFilterCount ? `${appliedFilterCount} filter${appliedFilterCount === 1 ? '' : 's'} applied` : 'Showing all pending requests'}</p></div><button type="button" onClick={() => setFiltersOpen(open => !open)} aria-expanded={filtersOpen} aria-controls="approval-filters" className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700 dark:border-slate-500 dark:text-white">{filtersOpen ? 'Hide filters' : 'Open filters'}</button></div>
      <div id="approval-filters" className={`${filtersOpen ? 'mt-4 block' : 'hidden'} lg:block`}>
        <div className="mb-3 grid gap-3 sm:grid-cols-3"><label className="text-sm font-semibold text-slate-700 dark:text-slate-100">Date from<input type="date" aria-label="Date from" value={filters.dateFrom} onChange={event => setFilters({ ...filters, dateFrom: event.target.value })} className={`mt-1 block w-full font-normal ${controlClasses}`} /></label><label className="text-sm font-semibold text-slate-700 dark:text-slate-100">Date to<input type="date" aria-label="Date to" value={filters.dateTo} onChange={event => setFilters({ ...filters, dateTo: event.target.value })} className={`mt-1 block w-full font-normal ${controlClasses}`} /></label><label className="text-sm font-semibold text-slate-700 dark:text-slate-100">Approver scope<select aria-label="Approver scope" disabled className={`mt-1 block w-full font-normal disabled:cursor-not-allowed disabled:opacity-100 dark:disabled:bg-slate-600 dark:disabled:text-slate-100 ${controlClasses}`}><option>My authorized scope</option></select></label></div>
        <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-8"><input aria-label="Approval search" value={filters.search} onChange={event => setFilters({ ...filters, search: event.target.value })} placeholder="Employee, NTE, PAN, case or request ID" className={`md:col-span-2 ${controlClasses}`} /><select aria-label="Business unit" value={filters.businessUnit} onChange={event => setFilters({ ...filters, businessUnit: event.target.value })} className={controlClasses}><option value="">All business units</option>{businessUnits.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select><select aria-label="Department" value={filters.department} onChange={event => setFilters({ ...filters, department: event.target.value })} className={controlClasses}><option value="">All departments</option>{departments.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select><select aria-label="Approval status" value={filters.status} onChange={event => setFilters({ ...filters, status: event.target.value })} className={controlClasses}><option value="">All statuses</option>{statuses.map(status => <option key={status} value={status}>{getApprovalStatusLabel(status)}</option>)}</select><select aria-label="Age of request" value={filters.age} onChange={event => setFilters({ ...filters, age: event.target.value })} className={controlClasses}><option value="">Any age</option><option value="today">Due today</option><option value="overdue">Overdue (3+ days)</option></select><select aria-label="Sort approvals" value={filters.sort} onChange={event => setFilters({ ...filters, sort: event.target.value })} className={controlClasses}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="age">Days pending</option></select></div>
        <div className="mt-3 flex flex-wrap gap-2">{[['all', 'All pending'], ['exceptions', 'Exceptions'], ['today', 'Due today'], ['overdue', 'Overdue']].map(([id, label]) => <button key={id} onClick={() => id === 'all' ? showAllPending() : setFilters({ ...filters, quick: id })} className={`min-h-10 rounded-full px-3 py-1.5 text-sm font-semibold ${filters.quick === id && (id !== 'all' || !appliedFilterCount) ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-slate-600 dark:text-white'}`}>{label}</button>)}</div>
        <div className="mt-4 flex flex-wrap justify-end gap-2 lg:hidden"><button type="button" onClick={showAllPending} className="min-h-11 rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold dark:border-slate-500">Clear filters</button><button type="button" onClick={() => setFiltersOpen(false)} className="min-h-11 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white">Apply filters</button></div>
      </div>
    </div>}
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3" role="status">
        <p className="text-sm text-slate-600 dark:text-slate-300">{queueKind ? `${filtered.length} pending` : `Showing ${filtered.length} of ${items.length} pending approvals · All request types`}</p>
        {(queueKind || appliedFilterCount > 0) && <button onClick={showAllPending} className="min-h-11 rounded-lg border border-indigo-400 px-4 text-sm font-semibold text-indigo-700 dark:text-indigo-300">{queueKind ? 'All pending approvals' : 'Show all pending / Clear filters'}</button>}
      </div>

      <div className="space-y-3">{groups.map(group => {
        if(group.kind==='attendance_fix' && requestedFix) return null;
        if(group.kind==='overtime') return <OvertimeWeekReview key="overtime" requestIds={group.items.map(item=>item.id)} initialRequestId={requestedItem||undefined} onChanged={()=>{setDecisionMessage('Your overtime decision was saved. Other required approvals remain pending.');void approvals.refreshApprovals();}} />;
        const selectableRequests = group.items.filter(item => item.bulkSelectable);
        const exceptions = group.items.filter(needsIndividualReview);
        const needsRefresh = group.items.filter(item => item.changePreview?.approvalIssue);
        const checked = selectableRequests.filter(item => selected.has(item.canonicalKey));
        const oldest = group.items.reduce((left, right) => left.start < right.start ? left : right);
        const individualOnly = !BULK_KINDS.has(group.kind);
        const displayTitle = KIND_META[group.kind].title;
        const isTimeGroup = TIME_KINDS.has(group.kind);
        const desktopHeadings = group.kind === 'overtime' ? OVERTIME_DESKTOP_HEADINGS : isTimeGroup ? TIME_DESKTOP_HEADINGS : group.kind === 'manpower' ? ONCALL_DESKTOP_HEADINGS : group.kind === 'nte' ? NTE_DESKTOP_HEADINGS : CHANGE_KINDS.has(group.kind) ? GENERIC_DESKTOP_HEADINGS.map(heading => heading === 'Exception / Reason' ? group.kind === 'requisition' ? 'Hiring & cost summary' : 'Change summary' : heading) : GENERIC_DESKTOP_HEADINGS;
        return <section key={group.kind} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-600 dark:bg-slate-800">
          <div className="flex flex-wrap items-center gap-3 p-4">
            <button aria-label={`Toggle ${displayTitle}`} aria-expanded={expanded === group.kind} onClick={() => setExpanded(current => current === group.kind ? null : group.kind)} className="flex min-h-14 min-w-0 flex-[1_1_20rem] items-center gap-4 rounded-lg text-left hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:hover:bg-slate-700">
              <span aria-hidden="true" className="w-6 flex-shrink-0 text-center text-xl">{expanded === group.kind ? '⌄' : '›'}</span>
              <span className={`rounded-full px-3 py-1 text-sm font-bold ${KIND_META[group.kind].badge}`}>{displayTitle}</span>
              <span className="min-w-0"><span className="block font-bold">{group.items.length} pending</span><span className="block text-xs text-slate-500 dark:text-slate-300">Oldest {dayAge(oldest.start)} days · Click to {expanded === group.kind ? 'collapse' : 'expand'}</span></span>
            </button>
            {!!needsRefresh.length && <span className="rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-900">Needs HR refresh: {needsRefresh.length}</span>}
            {!!exceptions.length && <button onClick={() => navigate(exceptions[0].reviewUrl)} className="min-h-11 font-semibold text-indigo-600 dark:text-indigo-300">Review exceptions ({exceptions.length})</button>}
            {individualOnly ? <button onClick={() => navigate(group.items[0].reviewUrl)} className="min-h-11 rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white">Review queue</button> : <Button variant="success" disabled={busy || loading || !selectableRequests.length} onClick={() => openConfirm(group.kind, selectableRequests.map(item => item.id))}>{(group.kind === 'nte' || group.kind === 'manpower' || CHANGE_KINDS.has(group.kind)) ? 'Approve all shown' : 'Approve all pending'} — {selectableRequests.length}</Button>}
          </div>
          {expanded === group.kind && <div className="border-t border-slate-200 dark:border-slate-600">
            {!individualOnly && <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 px-4 py-3 text-sm dark:bg-slate-700 dark:text-slate-100"><label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={selectableRequests.length > 0 && checked.length === selectableRequests.length} onChange={event => { const next = new Set(selected); selectableRequests.forEach(item => event.target.checked ? next.add(item.canonicalKey) : next.delete(item.canonicalKey)); setSelected(next); }} /> {CHANGE_KINDS.has(group.kind) ? 'Select all shown requests' : group.kind === 'nte' ? 'Select all shown NTEs' : group.kind === 'manpower' ? 'Select all shown on-call requests' : 'Select all pending requests'} ({selectableRequests.length})</label><div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy || loading || !checked.length} onClick={() => openConfirm(group.kind, checked.map(item => item.id))}>Approve selected — {checked.length}</Button>{(group.kind==='leave'||group.kind==='wfh'||group.kind==='overtime')&&<Button variant="danger" size="sm" disabled={!checked.length||checked.length>100} onClick={()=>setDisapproving({kind:group.kind as 'leave'|'wfh'|'overtime',items:[...checked]})}>Disapprove selected — {checked.length}</Button>}</div></div>}
            <div className="space-y-3 bg-slate-50 p-3 dark:bg-slate-900/40 lg:hidden">{group.items.map(item => <ApprovalMobileCard key={item.canonicalKey} item={item} requested={requestedItem === item.id} selected={selected.has(item.canonicalKey)} onSelect={checkedItem => { const next = new Set(selected); checkedItem ? next.add(item.canonicalKey) : next.delete(item.canonicalKey); setSelected(next); }} />)}</div>
            <div className="hidden overflow-x-auto lg:block"><table className={`${group.kind === 'overtime' ? 'min-w-[1320px]' : isTimeGroup ? 'min-w-[1120px]' : 'min-w-full'} text-sm`}>
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-700 dark:text-slate-200"><tr>{desktopHeadings.map((heading, index) => <th key={heading} className={`${index === 0 ? 'w-16' : ''} ${heading === 'Action' ? 'sticky right-0 z-20 bg-slate-50 shadow-[-10px_0_12px_-12px_rgba(15,23,42,0.45)] dark:bg-slate-700' : ''} px-4 py-3`}>{heading}</th>)}</tr></thead>
              <tbody>{group.items.map(item => {
                const reason = eligibilityReason(item);
                const week = getOvertimeWeekDetails(item.approvalContext);
                return <tr id={`approval-${item.id}`} key={item.canonicalKey} className={`border-t border-slate-200 align-top dark:border-slate-600 ${requestedItem === item.id ? 'bg-indigo-50 ring-1 ring-inset ring-indigo-300 dark:bg-indigo-950' : ''}`}>
                  <td className="px-4 py-4">{item.bulkSelectable && <input type="checkbox" aria-label={`Select ${item.reference} for bulk approval`} checked={selected.has(item.canonicalKey)} onChange={event => { const next = new Set(selected); event.target.checked ? next.add(item.canonicalKey) : next.delete(item.canonicalKey); setSelected(next); }} />}</td>
                  <td className="px-4 py-4 font-semibold"><div className="text-xs font-bold uppercase tracking-wide text-indigo-600 dark:text-indigo-300">{item.reference}</div>{item.employee}{(item.kind === 'wfh' || item.kind === 'overtime') && <div className="text-xs font-semibold text-slate-600 dark:text-slate-200">{item.position || 'Position not recorded'}</div>}<div className="text-xs font-normal text-slate-500 dark:text-slate-300">{item.kind === 'offer' ? `Hiring for: ${item.details || 'Position not recorded'}` : item.employeeCode || 'No employee ID'}</div></td>
                  <td className="px-4 py-4">{item.businessUnit}<div className="text-xs text-slate-500 dark:text-slate-300">{item.department}</div></td>
                  {item.kind === 'manpower' ? <>
                    <td className="min-w-80 max-w-xl px-4 py-4">{item.onCallSummary && <OnCallApprovalSummary summary={item.onCallSummary} />}{item.exception && <p className="mt-2 font-semibold text-amber-700 dark:text-amber-300">{item.exception}</p>}</td>
                    <td className="px-4 py-4"><span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">{item.currentStep}</span></td>
                  </> : isTimeGroup ? <>
                    <td className="min-w-48 px-4 py-4">
                      <div className="font-medium text-slate-900 dark:text-white">{group.kind === 'overtime' ? fmtDate(item.requestStart || item.start) : fmtDateRange(item.requestStart, item.requestEnd)}</div>
                      <div className="mt-1 text-xs text-slate-500 dark:text-slate-300">{group.kind === 'overtime' ? 'Overtime' : group.kind === 'leave' ? 'Duration' : 'WFH duration'} <span className="font-semibold text-slate-700 dark:text-slate-100">{item.duration}</span></div>
                    </td>
                    {group.kind === 'overtime' && <td className="min-w-40 px-4 py-4"><div className="font-semibold text-slate-900 dark:text-white">{week.dateRange || '—'}</div>{week.workweekNote && <div className="mt-1 text-xs text-slate-500 dark:text-slate-300">{week.workweekNote}</div>}</td>}
                    <td className="whitespace-nowrap px-4 py-4"><div className="font-medium">{fmtDate(item.start)}</div><div className={`mt-1 text-xs ${dayAge(item.start) >= 3 ? 'font-semibold text-red-600 dark:text-red-300' : 'text-slate-500 dark:text-slate-300'}`}>{dayAge(item.start)} day{dayAge(item.start) === 1 ? '' : 's'} pending</div></td>
                    <td className="min-w-48 px-4 py-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${isBodApprovalStatus(item.status) ? 'bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-200' : 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200'}`}>{item.approvalStep || getApprovalActionLabel(item.status)}</span></td>
                    <td className="min-w-64 max-w-sm px-4 py-4">{item.kind === 'leave' ? <LeaveApprovalSummary requestId={item.id} /> : <div className={`rounded-lg border px-3 py-2 ${reasonTone(item)}`}><div className="flex items-start gap-2"><span aria-hidden="true">{needsIndividualReview(item) ? '⚠' : '✓'}</span><p><span className="font-bold">{eligibilityLabel(item)} — </span>{reason}</p></div>{group.kind === 'overtime' && week.weeklyOt && <div className="mt-2 border-t border-current/20 pt-2 text-xs"><span className="font-semibold">Weekly OT:</span> {week.weeklyOt}</div>}{item.nextStep && <div className="mt-1 text-xs font-semibold text-violet-700 dark:text-violet-200">{item.nextStep}</div>}</div>}</td>
                  </> : <>
                    <td className="whitespace-nowrap px-4 py-4">{fmtDate(item.start)}<div className={`text-xs ${dayAge(item.start) >= 3 ? 'font-semibold text-red-600 dark:text-red-300' : 'text-slate-500 dark:text-slate-300'}`}>{dayAge(item.start)} day{dayAge(item.start) === 1 ? '' : 's'} pending · {item.duration}</div></td>
                    <td className="px-4 py-4 font-medium">{item.currentStep}</td>
                    <td className="px-4 py-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${isBodApprovalStatus(item.status) ? 'bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-200' : 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200'}`}>{item.kind === 'manpower' ? item.currentStep : getApprovalStatusLabel(item.status)}</span></td>
                    <td className={`${item.kind === 'nte' || CHANGE_KINDS.has(item.kind) ? 'min-w-80 max-w-xl' : 'max-w-xs'} px-4 py-4`}>{CHANGE_KINDS.has(item.kind) ? <ApprovalChangeSummary preview={item.changePreview} /> : item.kind === 'nte' ? <NTEApprovalPreview category={item.ntePreview?.category} details={item.ntePreview?.details} /> : <div className={`rounded-lg border px-3 py-2 text-sm ${reasonTone(item)}`}><span aria-hidden="true" className="mr-2">{needsIndividualReview(item) ? '⚠' : '✓'}</span>{reason}</div>}</td>
                  </>}
                  <td className="sticky right-0 z-10 bg-white px-4 py-4 shadow-[-10px_0_12px_-12px_rgba(15,23,42,0.45)] dark:bg-slate-800"><Link className="inline-flex min-h-11 whitespace-nowrap items-center font-semibold text-indigo-600 dark:text-indigo-300" to={item.reviewUrl}>Review request →</Link></td>
                </tr>;
              })}</tbody>
            </table></div>
          </div>}
        </section>;
      })}{!groups.length && !error && !loading && <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-600 dark:bg-slate-800"><p className="text-lg font-bold text-slate-900 dark:text-white">{items.length ? 'No pending approvals match your filters.' : 'No pending approvals'}</p><p className="mt-1 text-sm text-slate-500 dark:text-slate-300">{items.length ? 'Try clearing a filter to see the active queues.' : 'You are all caught up.'}</p></div>}</div>
    </div>
    {confirming && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"><div role="dialog" aria-modal="true" aria-labelledby="bulk-approval-title" aria-busy={busy} className={`max-h-[90dvh] w-full min-w-0 max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-600 dark:bg-slate-800 dark:text-white ${confirming.kind === 'manpower' ? 'p-3 [overflow-wrap:anywhere] sm:p-6' : 'p-6'}`}><h2 id="bulk-approval-title" className="text-xl font-bold">Approve {confirming.ids.length} {KIND_META[confirming.kind].title} request{confirming.ids.length === 1 ? '' : 's'}?</h2><ul className="mt-4 list-disc space-y-2 pl-5 text-sm text-slate-600 dark:text-slate-200"><li>{confirming.ids.length} requests currently shown in your assigned scope will be processed.</li><li>{(confirming.kind === 'nte' || confirming.kind === 'manpower' || CHANGE_KINDS.has(confirming.kind)) ? 'Changed, reassigned, or already processed requests are skipped. Only your assigned step is approved; other required approvals remain pending.' : 'Requests that changed, are no longer assigned to you, or require another approver are safely skipped.'}</li><li>Each request keeps its own history and audit record.</li>{confirming.kind==='leave'&&<li>Insufficient-credit requests at the BOD stage are approved as BOD exceptions. No additional earned credits will be granted. Approval notes are optional.</li>}<li>Employees are notified using existing settings.</li></ul>{confirming.nteItems && <ul aria-label="NTEs selected for approval" className="mt-4 max-h-64 space-y-3 overflow-y-auto rounded-lg border border-slate-200 p-3 dark:border-slate-600">{confirming.nteItems.map(item => <li key={item.id} className="text-sm"><p className="font-semibold">{item.reference} · {item.employee}</p><p className="text-xs text-slate-500 dark:text-slate-300">{item.category}</p></li>)}</ul>}{confirming.onCallItems && <div className="mt-4 space-y-3"><p className="text-lg font-bold">Total selected cost: {onCallPeso(confirming.onCallItems.reduce((sum, item) => sum + item.summary.totalCost, 0))}</p><ul aria-label="On-call requests selected for approval" className="min-w-0 space-y-4 rounded-lg border border-slate-200 p-2 sm:p-3 dark:border-slate-600">{confirming.onCallItems.map(item => <li key={item.id}><p className="mb-2 text-sm font-semibold">{item.businessUnit} · {item.employee} · {item.reference}</p><OnCallApprovalSummary summary={item.summary} /></li>)}</ul></div>}{confirming.changeItems && <ul aria-label="Requests selected for approval" className="mt-4 max-h-80 space-y-4 overflow-y-auto">{confirming.changeItems.map(item => <li key={item.id}><p className="mb-2 text-sm font-semibold">{item.reference} · {item.employee}</p><ApprovalChangeSummary preview={item.preview} /></li>)}</ul>}{busy && (confirming.kind === 'nte' || confirming.kind === 'manpower' || CHANGE_KINDS.has(confirming.kind)) && <p role="status" className="mt-3 text-sm">Processing {result?.processed || 0} of {confirming.ids.length} {KIND_META[confirming.kind].title + ' requests'}…</p>}{busy && confirming.changeItems && <div className="mt-3 space-y-2"><p className="text-xs text-slate-500 dark:text-slate-300">Waiting for server confirmation. A response taking over 20 seconds pauses the batch for reconciliation.</p><Button size="sm" variant="secondary" disabled={stopRequested} onClick={() => { stopChangeBatch.current = true; setStopRequested(true); }}>{stopRequested ? 'Stopping after current request…' : 'Stop after current request'}</Button></div>}<label className="mt-5 flex gap-3 rounded-lg bg-slate-50 p-4 font-semibold dark:bg-slate-700 dark:text-white"><input type="checkbox" disabled={busy || Boolean(result && !result.error)} checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> {(confirming.kind === 'nte' || confirming.kind === 'manpower' || CHANGE_KINDS.has(confirming.kind)) ? 'I confirm approval of my assigned step for the listed requests.' : 'I confirm these requests meet policy.'}</label>{result?.paused && <p role="alert" className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Batch paused. {result.unconfirmedItems?.length || 0} approval(s) could not be confirmed; {result.notStarted} were not started. Refresh the queue before retrying. Confirmed approvals remain saved.</p>}{result?.error && <p role="alert" className="mt-4 text-red-700 dark:text-red-300">{result.error}</p>}{result && !result.error && <div className={`mt-4 rounded-lg p-4 text-sm ${result.failed ? 'bg-red-50 text-red-800' : result.paused || result.skipped ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-800'}`}><div><b>{result.succeeded} approved</b> · {result.skipped} skipped · {result.failed} failed{result.unconfirmedItems?.length > 0 && <> · {result.unconfirmedItems.length} unconfirmed</>}{result.notStarted > 0 && <> · {result.notStarted} not started</>}</div>{result.skippedItems?.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5">{Array.from(new Set(result.skippedItems.map((item: any) => item.reason))).map((reason: any) => <li key={String(reason)}>{String(reason)}</li>)}</ul>}{result.unconfirmedItems?.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5">{result.unconfirmedItems.map((item: any) => <li key={item.id}>{item.reason}</li>)}</ul>}{result.failures?.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5">{Array.from(new Set(result.failures.map((item: any) => item.error))).map((failure: any) => <li key={String(failure)}>{String(failure)}</li>)}</ul>}</div>}<div className="mt-6 flex flex-wrap justify-end gap-3"><Button variant="secondary" disabled={busy} onClick={() => { setConfirming(null); setResult(null); }}>{result && !result.error ? 'Close' : 'Cancel'}</Button><Button disabled={!confirmed || !confirming.ids.length || busy || !!(result && !result.error)} isLoading={busy} onClick={runBulk}>Approve {confirming.ids.length} requests</Button></div></div></div>}
    <React.Suspense fallback={<p role="status">Loading review…</p>}>
    {requestedLeave && <LeaveRequestModal
      isOpen={Boolean(requestedLeave)}
      onClose={closeRequestedReview}
      request={requestedLeave}
      leaveTypes={approvals.leaveTypes}
      onSave={() => {}}
      onApprove={async (request, approved, notes, outcome) => {
        await approvals.handleLeaveApproval(request, approved, notes, outcome);
        setDecisionMessage((approved ? 'Your leave approval was recorded.' : 'Your leave rejection was recorded.') + ' Any other required decisions remain pending.');
        closeRequestedReview();
      }}
    />}
    {requestedWfh && <WFHReviewModal
      isOpen={Boolean(requestedWfh)}
      onClose={closeRequestedReview}
      request={requestedWfh}
      onApprove={async requestId => {
        await approvals.handleApproveWFH(requestId);
        setDecisionMessage(('Your WFH approval was recorded.') + ' Any other required decisions remain pending.');
        closeRequestedReview();
      }}
      onReject={async (requestId, reason) => {
        await approvals.handleRejectWFH(requestId, reason);
        setDecisionMessage(('Your WFH rejection was recorded.') + ' Any other required decisions remain pending.');
        closeRequestedReview();
      }}
    />}
    {requestedManpower && <ManpowerReviewModal
      isOpen={Boolean(requestedManpower)}
      onClose={closeRequestedReview}
      request={requestedManpower}
      onApprove={async (requestId, comments) => {
        await approvals.handleApproveManpower(requestId, comments);
        setDecisionMessage(('Your manpower approval was recorded.') + ' Any other required decisions remain pending.');
        closeRequestedReview();
      }}
      onReject={async (requestId, reason) => {
        await approvals.handleRejectManpower(requestId, reason);
        setDecisionMessage(('Your manpower rejection was recorded.') + ' Any other required decisions remain pending.');
        closeRequestedReview();
      }}
      onClarify={async (requestId, question) => {
        await requestManpowerClarification(requestId, question);
        setDecisionMessage('Clarification was requested. The same request will return to this approval step after the requester responds.');
        closeRequestedReview();
      }}
      canApprove={Boolean(requestedManpower)}
    />}
    {requestedType === 'offer' && requestedItem && <OfferApprovalReviewModal
      isOpen={requestedType === 'offer' && Boolean(requestedItem)}
      requestId={requestedType === 'offer' ? requestedItem : null}
      onClose={closeRequestedReview}
      onProcessed={() => { void additional.refreshAdditionalApprovals(); }}
    />}
    {requestedType === 'asset' && requestedItem && <AssetRequestApprovalModal
      isOpen={requestedType === 'asset' && Boolean(requestedItem)}
      requestId={requestedType === 'asset' ? requestedItem : null}
      onClose={closeRequestedReview}
      onProcessed={() => { void additional.refreshAdditionalApprovals(); }}
    />}
    {requestedPayPackage && <PayPackageApprovalModal
      isOpen={Boolean(requestedPayPackage)}
      item={requestedPayPackage}
      onClose={closeRequestedReview}
      onProcessed={async approved => {
        await additional.refreshAdditionalApprovals();
        setDecisionMessage(`Your pay-package ${approved ? 'approval' : 'rejection'} was recorded. Any other required decisions remain pending.`);
        closeRequestedReview();
      }}
    />}
    </React.Suspense>
    <section className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-600 dark:bg-slate-800">
      <button type="button" className="min-h-11 font-semibold text-indigo-600 dark:text-indigo-300" aria-expanded={showRecentDecisions} aria-controls="approval-decision-history" onClick={() => setShowRecentDecisions(show => !show)}>{showRecentDecisions ? 'Hide decision history' : 'Decision history'}</button>
      {showRecentDecisions && <div id="approval-decision-history"><React.Suspense fallback={<p role="status">Loading decision history…</p>}><RecentDecisions userId={user.id} refreshKey={`${items.length}:${decisionMessage}:${JSON.stringify(result)}`} /></React.Suspense></div>}
    </section>
  </div>;
}
