import {useAttendanceFixBatches} from '../../modules/payroll/useAttendanceFixBatches';
import PayrollAttendanceInbox from '../../modules/payroll/PayrollAttendanceInbox';
import React from 'react';
import {useAttendanceIssues,issueLabels,shiftText} from '../../services/attendanceIssues';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { useApprovals } from '../../hooks/useApprovals';
import { useAdditionalApprovals } from '../../hooks/useAdditionalApprovals';
import { ApprovalRequestKind, getApprovalReviewUrl } from '../../services/approvalDeepLinks';
import { DASHBOARD_PENDING_APPROVALS, PENDING_APPROVALS_LINK } from '../../services/approvalNavigation';
import { warmApprovalPage } from '../../services/approvalPageLoader';

type Item = { id: string; kind: ApprovalRequestKind; employee: string; details: string; submitted?: Date | string; relevantDate?: Date | string };
const labels: Record<ApprovalRequestKind,string> = {attendance_fix:'Payroll attendance fixes',attendance:'Attendance',leave:'Leave',wfh:'WFH',overtime:'Overtime',manpower:'On-call',nte:'NTE',pan:'PAN',requisition:'Job Requisition',award:'Award',offer:'Offer',asset:'Asset Requests',benefit:'Benefit',pay_package:'Pay Packages',account_deletion:'Email Account Deletions'};
const dateText = (v?: Date | string) => v && Number.isFinite(new Date(v).getTime()) ? new Date(v).toLocaleDateString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric'}) : '';
export default function ApprovalWidget() {
  const {user}=useAuth();
  const location = useLocation();
  const fromDigest = location.pathname + location.search === DASHBOARD_PENDING_APPROVALS;
  const sectionRef = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    if (fromDigest && sectionRef.current) {
      sectionRef.current.focus({preventScroll: true});
      sectionRef.current.scrollIntoView({block: 'start'});
    }
  }, [fromDigest, location.key, user?.id]);
  const a=useApprovals({user});
  const b=useAdditionalApprovals(user);
  const attendance=useAttendanceIssues();
  const fixes=useAttendanceFixBatches(user?.id);
  const items: Item[] = [
    ...(b.pendingAccountDeletionApprovals || []).map(r=>({id:r.id,kind:'account_deletion' as const,employee:r.employeeName,details:r.email+' · '+r.reason,submitted:r.createdAt})),
    ...fixes.batches.map(r=>({id:r.id,kind:'attendance_fix' as const,employee:r.scope_name,details:r.eligible+' eligible fixes',submitted:r.submitted_at})),
    ...attendance.pending.map(r=>({id:r.id,kind:'attendance' as const,employee:r.employeeName,details:issueLabels[r.kind]+' · '+r.work_date+' · '+shiftText(r.schedule),submitted:r.submitted_at,relevantDate:r.due_at})),
    ...a.pendingLeaveApprovals.map(r=>({id:r.id,kind:'leave' as const,employee:r.employeeName,details:'Leave · '+dateText(r.startDate)+'–'+dateText(r.endDate)+' · '+r.durationDays+' days',submitted:r.createdAt,relevantDate:r.startDate})),
    ...a.pendingWfhApprovals.map(r=>({id:r.id,kind:'wfh' as const,employee:r.employeeName,details:'Work from home · '+dateText(r.date)+(r.endDate?'–'+dateText(r.endDate):''),submitted:r.createdAt,relevantDate:r.date})),
    ...a.pendingOtApprovals.map(r=>({id:r.id,kind:'overtime' as const,employee:r.employeeName,details:dateText(r.date)+' · '+r.startTime+'–'+r.endTime,submitted:r.submittedAt,relevantDate:r.date})),
    ...a.pendingManpowerApprovals.map(r=>({id:r.id,kind:'manpower' as const,employee:r.requesterName,details:'On-call coverage · '+(r.businessUnitName||''),submitted:r.createdAt})),
    ...b.pendingNTEApprovals.map(r=>({id:r.id,kind:'nte' as const,employee:r.employeeName,details:r.reference+' · '+r.currentStep,submitted:r.createdAt})),
    ...b.pendingPANApprovals.map(r=>({id:r.id,kind:'pan' as const,employee:r.employeeName,details:r.action+' · Effective '+dateText(r.effectiveDate),submitted:r.createdAt,relevantDate:r.effectiveDate})),
    ...b.pendingBenefitApprovals.map(r=>({id:r.id,kind:'benefit' as const,employee:r.employeeName,details:r.benefitTypeName+' · '+dateText(r.dateNeeded),submitted:r.submissionDate,relevantDate:r.dateNeeded})),
    ...b.pendingRequisitionApprovals.map(r=>({id:r.id,kind:'requisition' as const,employee:r.title,details:r.reference+' · '+r.currentStep,submitted:r.createdAt})),
    ...b.pendingAwardApprovals.map(r=>({id:r.id,kind:'award' as const,employee:r.employeeName,details:r.awardTitle,submitted:r.createdAt})),
    ...b.pendingOfferApprovals.map(r=>({id:r.id,kind:'offer' as const,employee:r.candidateName,details:r.jobTitle,submitted:r.createdAt})),
    ...b.pendingAssetApprovals.map(r=>({id:r.id,kind:'asset' as const,employee:r.employeeName,details:r.assetDescription,submitted:r.createdAt})),
    ...b.pendingPayPackageApprovals.map(r=>({id:r.id,kind:'pay_package' as const,employee:r.employeeName,details:'Pay package · Waiting for '+(r.pendingApprovers.join(' or ')||'assigned reviewer'),submitted:r.createdAt,relevantDate:r.effectiveFrom})),
  ];
  const unique=[...new Map(items.map(r=>[r.kind+':'+r.id,r])).values()];
  const groups = (Object.keys(labels) as ApprovalRequestKind[]).map(kind => ({kind, requests: unique.filter(item => item.kind === kind)})).filter(group => group.requests.length);
  const error=a.approvalError||b.additionalApprovalError||attendance.error||fixes.error;
  if(!user)return null;
  const loading = a.approvalsLoading || b.additionalApprovalsLoading || attendance.loading || fixes.loading;
  if(!fromDigest&&!items.length&&!error)return <PayrollAttendanceInbox/>;
  return <><PayrollAttendanceInbox/><section id="pending-approvals" ref={sectionRef} tabIndex={-1} aria-labelledby="approval-inbox-title" className="mb-6 scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-800 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-4"><div><h2 id="approval-inbox-title" className="text-lg font-bold sm:text-xl text-slate-900 dark:text-white">{fromDigest ? 'Pending Approvals' : 'Needs your approval'} <span className="ml-2 inline-flex rounded-full bg-violet-600 px-3 py-1 text-base text-white">{error ? (unique.length ? `${unique.length}+` : 'Unavailable') : unique.length}</span></h2><p className="mt-1 text-sm text-slate-500 dark:text-slate-300">Requests waiting for your decision</p></div><Link to={PENDING_APPROVALS_LINK} onPointerEnter={warmApprovalPage} onFocus={warmApprovalPage} className="hidden min-h-11 items-center rounded-lg border border-violet-500 px-4 font-semibold text-violet-700 dark:text-violet-300 sm:inline-flex">Open Approval Center →</Link></div>
    {fromDigest && !items.length && !error && <p role="status" className="mt-4">{loading ? 'Loading pending approvals…' : 'You have no pending approvals.'}</p>}
    {error&&<div role="alert" className="mt-4 text-amber-700 dark:text-amber-300">Approval count is incomplete because some requests could not be loaded. <button className="min-h-11 underline" onClick={()=>Promise.all([a.refreshApprovals(),b.refreshAdditionalApprovals(),attendance.load(),fixes.load()])}>Retry</button></div>}
    <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{groups.map(({kind,requests}) => {
      const opensRequest = requests.length === 1;
      const href = opensRequest ? getApprovalReviewUrl(kind, requests[0].id) : `/approvals?type=${kind}#pending-approvals`;
      return <Link key={kind} to={href} onPointerEnter={href.startsWith('/approvals') ? warmApprovalPage : undefined} onFocus={href.startsWith('/approvals') ? warmApprovalPage : undefined} aria-label={`${opensRequest ? 'Review request' : 'Review queue'} for ${labels[kind]}: ${requests.length} pending`} className="flex min-h-24 items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 hover:border-violet-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 dark:border-slate-600 dark:bg-slate-900/40">
        <div className="min-w-0"><h3 className="font-bold text-slate-900 dark:text-white">{labels[kind]}</h3><p className="mt-1 text-sm text-slate-500 dark:text-slate-300">{requests.length} pending approval{requests.length === 1 ? '' : 's'}</p><span className="mt-2 block text-sm font-semibold text-violet-700 dark:text-violet-300">{opensRequest ? 'Review request →' : 'Review queue →'}</span></div><span className="inline-flex min-w-10 shrink-0 items-center justify-center rounded-full bg-violet-100 px-3 py-2 font-bold text-violet-900 dark:bg-violet-900 dark:text-violet-100">{requests.length}</span>
      </Link>;
    })}</div>
    <Link to={PENDING_APPROVALS_LINK} onPointerEnter={warmApprovalPage} onFocus={warmApprovalPage} className="mt-3 inline-flex min-h-11 items-center font-semibold text-violet-700 dark:text-violet-300 sm:hidden">Open Approval Center →</Link>
  </section></>;
}

