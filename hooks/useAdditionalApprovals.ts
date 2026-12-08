import {fetchEmailAccountDeletionWorkspace,type EmailAccountDeletionRequest} from '../services/emailAccountDeletionService';
import { fetchActionableApprovalTasks } from '../services/actionableApprovalService';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../services/supabaseClient';
import { PANRole, User } from '../types';
import type { ApprovalRequestKind } from '../services/approvalDeepLinks';
import { fetchOfferApprovalPackage, fetchPendingOfferApprovalIds } from '../services/offerApprovalService';
import { fetchMyAssetApprovalQueue } from '../services/assetApprovalService';
import { fetchMyPendingBenefitApprovals } from '../services/benefitApprovalService';
import type { PendingBenefitApproval } from '../services/benefitApprovalService';
import {fetchPendingPayPackageApprovals,PendingPayPackageApproval} from '../services/payPackageApprovalService';
import { panBoardVotes } from '../utils/panBoardApproval';
import { fetchApprovalChangePreviews } from '../services/changeApprovalBatch';
import type { ChangePreview, ChangeApprovalKind } from '../utils/approvalChangeSummary';

type PendingStep = {
  userId?: string;
  timestamp?: string;
  userName?: string;
  name?: string;
  role?: string;
  status?: string;
  order?: number;
};

export type PendingNTEApproval = {
  id: string;
  approvalId: string;
  updatedAt: string;
  incidentReportId: string;
  employeeId: string;
  employeeName: string;
  reference: string;
  caseReference: string;
  category: string;
  allegationDetails?: string;
  businessUnitId?: string;
  businessUnit: string;
  assignedHandler: string;
  status: string;
  createdAt: Date;
  deadline?: Date;
  currentStep: string;
  canonicalKey: string;
};

export type PendingPANApproval = {
  changePreview?: ChangePreview;
  id: string;
  employeeId: string;
  employeeName: string;
  reference: string;
  action: string;
  status: string;
  createdAt: Date;
  effectiveDate: Date;
  currentStep: string;
  canonicalKey: string;
};

export type PendingRequisitionApproval = {
  changePreview?: ChangePreview;
  id: string;
  title: string;
  reference: string;
  businessUnitId?: string;
  departmentId?: string;
  status: string;
  createdAt: Date;
  currentStep: string;
  canonicalKey: string;
};

export type PendingAwardApproval = {
  id: string;
  employeeId: string;
  employeeName: string;
  awardTitle: string;
  reference: string;
  businessUnitId?: string;
  departmentId?: string;
  status: string;
  createdAt: Date;
  currentStep: string;
  canonicalKey: string;
};

export type PendingOfferApproval = {
  id: string;
  offerId: string;
  candidateId: string;
  candidateName: string;
  reference: string;
  jobTitle: string;
  businessUnit: string;
  status: string;
  approvalStage: string;
  createdAt: Date;
  currentStep: string;
  canonicalKey: string;
};

export type PendingAssetApproval = {
  id: string;
  employeeId: string;
  employeeName: string;
  assetDescription: string;
  businessUnitId?: string;
  departmentId?: string;
  status: string;
  approvalStage: string;
  createdAt: Date;
  currentStep: string;
  approvalProgress: string;
  isActionable: boolean;
  viewerActionStatus?: string;
  approvalIssue?: string;
  canonicalKey: string;
};

const isPending = (status?: string) => String(status || '').trim().toLowerCase() === 'pending';
const AWARD_PENDING_STATUSES = ['PendingApproval', 'Pending Approval'] as const;

const actionLabel = (action: Record<string, unknown> | null | undefined) => {
  if (!action) return 'Personnel action';
  const labels: string[] = [];
  if (action.changeOfStatus) labels.push('Regularization / Status Change');
  if (action.promotion) labels.push('Promotion');
  if (action.transfer) labels.push('Transfer');
  if (action.salaryIncrease) labels.push('Salary Increase');
  if (action.changeOfJobTitle) labels.push('Job Title Change');
  if (typeof action.others === 'string' && action.others.trim()) labels.push(action.others.trim());
  return labels.join(', ') || 'Personnel action';
};

export function useAdditionalApprovals(user: User | null, kind?: ApprovalRequestKind | null, includeChangePreviews = false) {
  const enabled = !kind || ['nte', 'pan', 'requisition', 'award', 'offer', 'asset', 'benefit', 'pay_package', 'account_deletion'].includes(kind);
  const refreshSequence = useRef(0);
  const pendingRefreshes = useRef(new Map<string | undefined, number>());
  const lastViewer = useRef(user?.id);
  const lastKind = useRef(kind);
  const [pendingNTEApprovals, setPendingNTEApprovals] = useState<PendingNTEApproval[]>([]);
  const [pendingPANApprovals, setPendingPANApprovals] = useState<PendingPANApproval[]>([]);
  const [pendingRequisitionApprovals, setPendingRequisitionApprovals] = useState<PendingRequisitionApproval[]>([]);
  const [pendingAwardApprovals, setPendingAwardApprovals] = useState<PendingAwardApproval[]>([]);
  const [pendingOfferApprovals, setPendingOfferApprovals] = useState<PendingOfferApproval[]>([]);
  const [pendingAssetApprovals, setPendingAssetApprovals] = useState<PendingAssetApproval[]>([]);
  const [pendingBenefitApprovals, setPendingBenefitApprovals] = useState<PendingBenefitApproval[]>([]);
  const [pendingAccountDeletionApprovals,setPendingAccountDeletionApprovals] = useState<EmailAccountDeletionRequest[]>([]);
  const [pendingPayPackageApprovals, setPendingPayPackageApprovals] = useState<PendingPayPackageApproval[]>([]);
  const [additionalApprovalError, setAdditionalApprovalError] = useState<string | null>(null);
  const [additionalApprovalsLoading, setAdditionalApprovalsLoading] = useState(enabled);

  const refreshAdditionalApprovals = useCallback(async () => {
    const viewer = user?.id;
    pendingRefreshes.current.set(viewer, (pendingRefreshes.current.get(viewer) || 0) + 1);
    const sequence = ++refreshSequence.current;
    setAdditionalApprovalsLoading(true);
    try {
    if (lastViewer.current !== user?.id || lastKind.current !== kind) {
      lastViewer.current = user?.id;
      lastKind.current = kind;
      setPendingNTEApprovals([]);
      setPendingPANApprovals([]);
      setPendingRequisitionApprovals([]);
      setPendingAwardApprovals([]);
      setPendingOfferApprovals([]);
      setPendingAssetApprovals([]);
      setPendingBenefitApprovals([]);
      setPendingPayPackageApprovals([]);
      setPendingAccountDeletionApprovals([]);
    }
    if (!user?.id || !enabled) {
      setPendingNTEApprovals([]);
      setPendingPANApprovals([]);
      setPendingRequisitionApprovals([]);
      setPendingAwardApprovals([]);
      setPendingOfferApprovals([]);
      setPendingAssetApprovals([]);
      setPendingBenefitApprovals([]);
      setPendingPayPackageApprovals([]);
      setPendingAccountDeletionApprovals([]);
      setAdditionalApprovalError(null);
      return;
    }

    const needs = (type: ApprovalRequestKind) => !kind || kind === type;
    const emptyResult = { data: [], error: null };
    let offerLoadError: any = null;
    const offerIdsPromise = (needs('offer') ? fetchPendingOfferApprovalIds() : Promise.resolve([])).catch((error: any) => {
      offerLoadError = error;
      return [] as Awaited<ReturnType<typeof fetchPendingOfferApprovalIds>>;
    });
    let assetLoadError: any = null;
    const assetQueuePromise = (needs('asset') ? fetchMyAssetApprovalQueue() : Promise.resolve([])).catch((error: any) => {
      assetLoadError = error;
      return [] as Awaited<ReturnType<typeof fetchMyAssetApprovalQueue>>;
    });
    let benefitLoadError: any = null;
    const benefitQueuePromise = (needs('benefit') ? fetchMyPendingBenefitApprovals() : Promise.resolve([])).catch((error: any) => {
      benefitLoadError = error;
      return [] as Awaited<ReturnType<typeof fetchMyPendingBenefitApprovals>>;
    });
    let payPackageLoadError: any = null;
    const payPackageQueuePromise = (needs('pay_package') ? fetchPendingPayPackageApprovals() : Promise.resolve([])).catch((error: any) => {
      payPackageLoadError = error;
      return [] as PendingPayPackageApproval[];
    });
    let accountDeletionError: any = null;
    const accountDeletionPromise = (needs('account_deletion') ? fetchEmailAccountDeletionWorkspace() : Promise.resolve({requests:[]})).catch(error=>{accountDeletionError=error;return {requests:[]};});
    const [nteResult, [panResult, requisitionResult, awardResult], offerIds, assetQueue, benefitQueue, payPackageQueue, accountDeletionWorkspace, taskResult] = await Promise.all([
      needs('nte') ? supabase.rpc('get_my_pending_nte_approvals') : Promise.resolve(emptyResult),
      Promise.all([
      needs('pan') ? supabase
        .from('pans')
        .select('id,employee_id,employee_name,effective_date,status,action_taken,routing_steps,created_at,updated_at')
        .eq('status', 'Pending Approval')
        .order('updated_at', { ascending: false }) : Promise.resolve(emptyResult),
      needs('requisition') ? supabase
        .rpc('get_my_pending_job_requisition_approvals') : Promise.resolve(emptyResult),
      needs('award') ? supabase
        .from('employee_awards')
        .select('id,employee_id,business_unit_id,department_id,status,submitted_at,approver_id,approver_steps,hris_users:employee_id(full_name),award_templates(title)')
        .in('status', [...AWARD_PENDING_STATUSES])
        .order('submitted_at', { ascending: false }) : Promise.resolve(emptyResult),
      ]),
      offerIdsPromise,
      assetQueuePromise,
      benefitQueuePromise,
      payPackageQueuePromise,
      accountDeletionPromise,
      fetchActionableApprovalTasks(user.id).then(data => ({ data, error: null as any })).catch(error => ({ data: [], error })),
    ]);

    const offerPackageErrors: any[] = [];
    const offerPackages = await Promise.all(offerIds.map(async item => {
      try { return await fetchOfferApprovalPackage(item.requestId); } catch (error: any) {
        offerPackageErrors.push(error);
        return null;
      }
    }));

    if (sequence !== refreshSequence.current) return;
    const actionable = (type: string, id: string) => taskResult.data.some(t => t.request_type === type && t.request_id === id);
    const previewErrors: Error[] = [];
    const loadPreviews = async (type: ChangeApprovalKind, ids: string[]) => {
      if (!includeChangePreviews) return [] as ChangePreview[];
      try { return await fetchApprovalChangePreviews(type, ids); }
      catch (error: any) { previewErrors.push(new Error(`${type} summaries: ${error?.message || 'Could not load summaries.'}`)); return [] as ChangePreview[]; }
    };
    const changePreviews = (await Promise.all([
      loadPreviews('pan', (panResult.data || []).filter((row: any) => actionable('pan', row.id)).map((row: any) => row.id)),
      loadPreviews('requisition', (requisitionResult.data || []).filter((row: any) => actionable('requisition', row.id)).map((row: any) => row.id)),
      loadPreviews('pay_package', payPackageQueue.filter(row => row.isActionable).map(row => row.id)),
    ])).flat();
    if (sequence !== refreshSequence.current) return;
    const previewByKey = new Map(changePreviews.map(preview => [`${preview.kind}:${preview.id}`, preview]));
    const nteRows = (nteResult.data || []).filter((r: any) => actionable('nte', r.id));
    // Fetch only recipient-specific allegations for the already-scoped queue.
    // The existing NTE SELECT policies still enforce assigned-approver access.
    const ntePreviewResults = await Promise.all(Array.from({ length: Math.ceil(nteRows.length / 100) }, (_, index) =>
      supabase.from('ntes').select('id,details').in('id', nteRows.slice(index * 100, (index + 1) * 100).map((row: any) => row.id))
    ));
    if (sequence !== refreshSequence.current) return;
    const nteDetails = new Map<string, string>(ntePreviewResults.flatMap(result => (result.data || []).map(row => [row.id, row.details] as [string, string])));
    const ntePreviewError = ntePreviewResults.some(result => result.error) ? { message: 'Some NTE previews could not be loaded. Use Review request to read the notice.' } : null;
    const errors = [taskResult.error, nteResult.error, ntePreviewError, panResult.error, requisitionResult.error, awardResult.error, offerLoadError, assetLoadError, benefitLoadError, payPackageLoadError, accountDeletionError, ...offerPackageErrors, ...previewErrors].filter(Boolean);
    setAdditionalApprovalError(errors.length ? errors.map(error => error!.message).join(' · ') : null);
    // A failed refresh is not an empty queue. Keep the last successful result
    // with a visible error; decisions still require backend authorization.
    if (taskResult.error) return;

    if (!nteResult.error) setPendingNTEApprovals(nteRows.map((row: any) => {
      const reference = row.nte_code || (row.nte_number ? `NTE-${row.nte_number}` : `NTE-${String(row.id).slice(0, 8)}`);
      const caseReference = row.case_number ? `TNGIR-${String(row.case_number).padStart(5, '0')}` : row.incident_report_id;
      return {
        id: row.id,
        approvalId: row.approval_id,
        updatedAt: row.updated_at,
        incidentReportId: row.incident_report_id,
        employeeId: row.recipient_employee_id || '',
        employeeName: row.recipient_name || 'Employee',
        reference,
        caseReference,
        category: row.category || 'Notice to Explain',
        allegationDetails: nteDetails.get(row.id),
        businessUnitId: row.business_unit_id || undefined,
        businessUnit: row.business_unit_name || 'Not assigned',
        assignedHandler: row.assigned_to_name || 'Not assigned',
        status: row.status,
        createdAt: new Date(row.created_at || row.updated_at || Date.now()),
        deadline: row.response_deadline ? new Date(row.response_deadline) : undefined,
        currentStep: row.approval_role || 'Required NTE approval',
        canonicalKey: `nte:${row.id}:${row.approval_id}:${row.updated_at}`,
      };
    }));

    if (!panResult.error) setPendingPANApprovals((panResult.data || []).flatMap((row: any) => {
      if (!actionable('pan', row.id)) return [];
      const steps: PendingStep[] = Array.isArray(row.routing_steps) ? row.routing_steps : [];
      const stepIndex = steps.findIndex(step => step.userId === user.id && isPending(step.status));
      if (stepIndex < 0) return [];
      const step = steps[stepIndex];
      return [{
        id: row.id,
        employeeId: row.employee_id,
        employeeName: row.employee_name || 'Employee',
        reference: `PAN-${String(row.id).slice(0, 8).toUpperCase()}`,
        action: actionLabel(row.action_taken),
        changePreview: previewByKey.get(`pan:${row.id}`),
        status: row.status,
        createdAt: new Date(row.updated_at || row.created_at || Date.now()),
        effectiveDate: new Date(row.effective_date || row.updated_at || Date.now()),
        currentStep: step.role === PANRole.BOD
          ? `BOD approvals · ${panBoardVotes(steps)} of 2`
          : step.role || step.name || `Approval step ${stepIndex + 1}`,
        canonicalKey: `pan:${row.id}:${step.order ?? stepIndex}`,
      }];
    }));

    if (!requisitionResult.error) setPendingRequisitionApprovals((requisitionResult.data || []).flatMap((row: any) => {
      if (!actionable('requisition', row.id)) return [];
      return [{
        id: row.id,
        title: row.title,
        changePreview: previewByKey.get(`requisition:${row.id}`),
        reference: row.req_code || `REQ-${String(row.id).slice(0, 8).toUpperCase()}`,
        businessUnitId: row.business_unit_id || undefined,
        departmentId: row.department_id || undefined,
        status: row.status,
        createdAt: new Date(row.created_at || Date.now()),
        currentStep: row.current_step || 'Required requisition approval',
        canonicalKey: `requisition:${row.id}:${row.step_order ?? 0}`,
      }];
    }));

    if (!awardResult.error) setPendingAwardApprovals((awardResult.data || []).flatMap((row: any) => {
      if (!actionable('award', row.id)) return [];
      const steps: PendingStep[] = Array.isArray(row.approver_steps) ? row.approver_steps : [];
      const stepIndex = steps.findIndex(step => step.userId === user.id && isPending(step.status));
      const isAssignedLegacyApprover = row.approver_id === user.id;
      if (stepIndex < 0 && !isAssignedLegacyApprover) return [];
      const step = stepIndex >= 0 ? steps[stepIndex] : undefined;
      return [{
        id: row.id,
        employeeId: row.employee_id,
        employeeName: row.hris_users?.full_name || 'Employee',
        awardTitle: row.award_templates?.title || 'Award',
        reference: `AWARD-${String(row.id).slice(0, 8).toUpperCase()}`,
        businessUnitId: row.business_unit_id || undefined,
        departmentId: row.department_id || undefined,
        status: 'Pending Approval',
        createdAt: new Date(row.submitted_at || Date.now()),
        currentStep: step?.userName || step?.name || 'Award approval',
        canonicalKey: `award:${row.id}:${step?.order ?? stepIndex ?? 0}`,
      }];
    }));

    if (!offerLoadError && !offerPackageErrors.length) setPendingOfferApprovals(offerPackages.flatMap((pkg, index) => {
      if (!pkg || !actionable('offer', pkg.request.id)) return [];
      const queue = offerIds[index];
      const candidateName = `${pkg.candidate.firstName} ${pkg.candidate.lastName}`.trim() || 'Candidate';
      return [{
        id: pkg.request.id,
        offerId: pkg.offer.id,
        candidateId: pkg.candidate.id,
        candidateName,
        reference: pkg.offer.offerNumber || `OFFER-${String(pkg.offer.id).slice(0, 8).toUpperCase()}`,
        jobTitle: pkg.offer.offerDetails?.jobTitle || pkg.application.roleTitleSnapshot || 'Position not recorded',
        businessUnit: pkg.offer.offerDetails?.businessUnit || 'Business unit not recorded',
        status: pkg.request.status,
        approvalStage: pkg.request.approvalStage,
        createdAt: pkg.request.submittedAt || queue.assignedAt,
        currentStep: pkg.request.approvalStage === 'HR_MANAGER' ? 'HR Manager approval' : 'BOD / GM approval',
        canonicalKey: `offer:${pkg.request.id}:${pkg.request.approvalStage}`,
      }];
    }));

    // The detail queue also includes read-only requests. Pending inboxes must
    // contain only the current viewer's actionable stage, including when a BOD
    // is themselves the assigned direct manager.
    if (!assetLoadError) setPendingAssetApprovals(assetQueue.filter(row => row.isActionable && actionable('asset', row.requestId)).map(row => ({
      id: row.requestId,
      employeeId: row.employeeId,
      employeeName: row.employeeName,
      assetDescription: row.assetDescription,
      businessUnitId: row.businessUnitId,
      departmentId: row.departmentId,
      status: 'Pending',
      approvalStage: row.approvalStage,
      createdAt: row.requestedAt,
      currentStep: row.currentStep,
      approvalProgress: row.approvalProgress,
      isActionable: row.isActionable && actionable('asset', row.requestId),
      viewerActionStatus: row.viewerActionStatus,
      approvalIssue: row.approvalIssue,
      canonicalKey: `asset:${row.requestId}:${row.approvalStage}:${row.viewerActionStatus || 'READ_ONLY'}`,
    })));
    if (!benefitLoadError) setPendingBenefitApprovals(benefitQueue);
    if (!accountDeletionError) setPendingAccountDeletionApprovals(accountDeletionWorkspace.requests.filter(row=>row.isActionable));
    if (!payPackageLoadError) setPendingPayPackageApprovals(payPackageQueue.filter(row => row.isActionable).map(row => ({ ...row, changePreview: previewByKey.get(`pay_package:${row.id}`) })));
    } catch (error: any) {
      if (sequence === refreshSequence.current) setAdditionalApprovalError(error?.message || 'Approval requests could not be loaded. Please retry.');
    } finally {
      const remaining = (pendingRefreshes.current.get(viewer) || 1) - 1;
      if (remaining) pendingRefreshes.current.set(viewer, remaining);
      else pendingRefreshes.current.delete(viewer);
      if (sequence === refreshSequence.current) setAdditionalApprovalsLoading(false);
    }
  }, [user?.id, kind, enabled, includeChangePreviews]);

  useEffect(() => {
    refreshAdditionalApprovals();
    if (!enabled) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !pendingRefreshes.current.get(user?.id)) void refreshAdditionalApprovals();
    }, 30000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && !pendingRefreshes.current.get(user?.id)) void refreshAdditionalApprovals();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      refreshSequence.current++;
    };
  }, [refreshAdditionalApprovals, enabled]);

  useEffect(() => {
    if (!user?.id || !enabled) return;
    const tables = [
      ['pan', 'pans'], ['asset', 'asset_requests'],
      ['benefit', 'benefit_requests'], ['pay_package', 'payroll_pay_packages'],
    ].filter(([type]) => !kind || type === kind);
    if (!tables.length) return;
    const channel = supabase.channel(`approval-queue-${user.id}-${kind || 'all'}`);
    for (const [, table] of tables) channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
      void refreshAdditionalApprovals();
    });
    channel.subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [refreshAdditionalApprovals, user?.id, kind, enabled]);

  return {
    pendingNTEApprovals,
    pendingPANApprovals,
    pendingRequisitionApprovals,
    pendingAwardApprovals,
    pendingOfferApprovals,
    pendingAssetApprovals,
    pendingBenefitApprovals,
    pendingPayPackageApprovals,
    pendingAccountDeletionApprovals,
    additionalApprovalError,
    additionalApprovalsLoading,
    refreshAdditionalApprovals,
  };
}
