import {TeamBalances} from '../../components/payroll/ApprovedTime';
import {parseLocalCalendarDate} from '../../utils/calendarDate';
import {leaveDateFields} from '../../utils/leaveDates';
import React, { useEffect, useMemo, useState, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { usePermissions } from '../../hooks/usePermissions';
import { LeaveRequest, LeaveRequestStatus, Role, Permission } from '../../types';
import { NotificationType } from '../../types';
import { supabase } from '../../services/supabaseClient';
import { createNotification } from '../../services/notificationService';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import LeaveBalanceCard from '../../components/payroll/LeaveBalanceCard';
import LeaveRequestTable from '../../components/payroll/LeaveRequestTable';
import LeaveRequestModal from '../../components/payroll/LeaveRequestModal';
import RejectReasonModal from '../../components/feedback/RejectReasonModal';
import Toast from '../../components/ui/Toast';
import LeaveCalendar from '../../components/payroll/LeaveCalendar';
import { processTimeRequestApproval, sendConditionalApprovalEmails } from '../../services/approverConfigService';
import { getApprovalRequestId } from '../../services/approvalDeepLinks';
import { fetchLeaveRequestById } from '../../services/leaveService';
import { ExceptionOutcome } from '../../modules/payroll/leaveManagementModel';
import { hasPendingTimeApprovalAssignment } from '../../services/timeApprovalAssignmentService';
import { getApprovalStatusLabel, getTimeApprovalReason } from '../../utils/approvalPresentation';

type ActiveView = 'my_requests' | 'team_requests' | 'schedule';

const Leave: React.FC = () => {
  const { user } = useAuth();
  const { can, hasDirectReports, getDashboardRequestAccess } = usePermissions();
  const access = getDashboardRequestAccess();
  const location = useLocation();

  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<{ id: string; name: string }[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<LeaveRequest | null>(null);
  const [isRejectModalOpen, setIsRejectModalOpen] = useState(false);
  const [requestToReject, setRequestToReject] = useState<LeaveRequest | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>('my_requests');
  const [openedReviewId, setOpenedReviewId] = useState<string | null>(null);
  const [toastInfo, setToastInfo] = useState<{ show: boolean; title: string; message: string; icon?: React.ReactNode }>({
    show: false,
    title: '',
    message: '',
  });
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  // Keep the employee profile quotas as an immediate fallback while the
  // authoritative ledger RPC loads. This prevents a transient/legacy ledger
  // response from presenting every balance as zero.
  const [liveQuotas, setLiveQuotas] = useState({ vacation: 0, sick: 0, offset: 0 });
  const [balanceSummary, setBalanceSummary] = useState<any[]>([]);
  const [reporteeIds, setReporteeIds] = useState<string[]>([]);

  const roleCanApprove = access.canApprove;
  const canApprove = (can('Leave', Permission.Approve) || hasDirectReports() || roleCanApprove) ?? false;
  const leaveAdminRoles = new Set([Role.Admin, Role.HRManager, Role.HRStaff, Role.BOD]);
  const canAddLeaveBalances = [user?.role, ...(user?.roles || [])].some(role => leaveAdminRoles.has(role as Role));

  const loadLeaveTypes = async () => {
    const fallback = [
      { id: 'fallback-vac', name: 'Vacation Leave' },
      { id: 'fallback-sick', name: 'Sick Leave' },
    ];

    const { data, error } = await supabase.from('leave_types').select('id, name').order('name');
    if (!error && data && data.length > 0) {
      setLeaveTypes(data.map(d => ({ id: d.id, name: d.name })));
    } else {
      console.warn('leave_types load failed or empty; using fallback list', error);
      setLeaveTypes(fallback);
    }
  };

  const loadLeaveRequests = async () => {
    if (!user) return;
    let query = supabase.from('leave_requests').select('*').order('start_date', { ascending: false });

    if (access.scope === 'global') {
      // view all
    } else if (access.scope === 'bu') {
      if (user.businessUnitId) query = query.eq('business_unit_id', user.businessUnitId);
    } else if (access.scope === 'team') {
      query = reporteeIds.length > 0
        ? query.in('employee_id', [user.id, ...reporteeIds])
        : query.eq('employee_id', user.id);
    } else if (access.scope === 'self') {
      query = query.eq('employee_id', user.id);
    } else {
      query = query.eq('id', null);
    }

    const { data, error } = await query;
    if (!error && data) {
      const normalizeStatus = (status: string | null | undefined): LeaveRequestStatus => {
        const key = (status || '').toString().trim().toLowerCase();
        switch (key) {
          case 'approved':
            return LeaveRequestStatus.Approved;
          case 'rejected':
            return LeaveRequestStatus.Rejected;
          case 'cancelled':
          case 'canceled':
            return LeaveRequestStatus.Cancelled;
          case 'draft':
            return LeaveRequestStatus.Draft;
          case 'pendinggm':
            return LeaveRequestStatus.PendingGM;
          case 'pendingbod':
            return LeaveRequestStatus.PendingBOD;
          case 'pending':
          default:
            return LeaveRequestStatus.Pending;
        }
      };

      setLeaveRequests(
        data.map(r => ({
          id: r.id,
          employeeId: r.employee_id,
          employeeName: r.employee_name,
          leaveTypeId: r.leave_type_id,
          startDate: parseLocalCalendarDate(r.start_date),
          endDate: parseLocalCalendarDate(r.end_date),
          startTime: r.start_time || undefined,
          endTime: r.end_time || undefined,
          durationDays: Number(r.duration_days),
          reason: r.reason,
          status: normalizeStatus(r.status),
          approverChain: (r.approver_chain || []) as any,
          historyLog: (r.history_log || []) as any,
          attachmentUrl: r.attachment_url || undefined,
          approverId: r.approver_id || undefined,
          businessUnitId: r.business_unit_id || undefined,
          departmentId: r.department_id || undefined,
          approvalRoute: r.approval_route || undefined,
          approvalReason: r.approval_reason || undefined,
          approvalContext: r.approval_context || undefined,
        }))
      );
    }
  };

  useEffect(() => {
    loadLeaveTypes();
  }, []);

  useEffect(() => {
    loadLeaveRequests();
    
    if (user) {
      setLiveQuotas({
        vacation: Number(user.leaveQuotaVacation ?? 0),
        sick: Number(user.leaveQuotaSick ?? 0),
        offset: Number(user.leaveQuotaOffset ?? 0),
      });
      supabase.rpc('get_confirmed_leave_ledger').then(({data,error}) => {
        if (data && !error) setLiveQuotas({vacation:Number(data.vacation),sick:Number(data.sick),offset:Number(data.offset)});
      });
      supabase.rpc('get_leave_balance_summary').then(({data,error}) => {
        if (data && !error) setBalanceSummary(data || []);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, reporteeIds.join(',')]);

  useEffect(() => {
    if (!user?.id) return setReporteeIds([]);
    supabase.rpc('get_my_direct_report_ids').then(({ data, error }) => {
      setReporteeIds(error ? [] : (data || []).map((row: any) => row.id).filter(Boolean));
    });
  }, [user?.id]);

  const myBalances = useMemo(() => {
    if (!user) return [];
    return leaveTypes
      .filter(lt => lt.name.trim().toLowerCase() !== 'without pay')
      .map(lt => {
      const isVacation = lt.name.toLowerCase().includes('vacation');
      const isSick = lt.name.toLowerCase().includes('sick');
      const isOffset = lt.name.toLowerCase().includes('offset');
      
      let available = 0;
      if (isVacation) available = liveQuotas.vacation;
      else if (isSick) available = liveQuotas.sick;
      else if (isOffset) available = liveQuotas.offset;

      const summary = balanceSummary.find(item => item.leaveTypeId === lt.id ||
        (item.name || '').trim().toLowerCase() === lt.name.trim().toLowerCase());
      return {
        ...(summary || {}),
        employeeId: user.id,
        leaveTypeId: lt.id,
        opening: Number(summary?.opening ?? available),
        accrued: Number(summary?.accrued ?? 0),
        used: Number(summary?.used ?? 0),
        adjusted: Number(summary?.adjusted ?? 0),
        available: Number(summary?.available ?? available),
        name: lt.name,
      };
      });
  }, [leaveTypes, user, liveQuotas, balanceSummary]);

  const myRequests = useMemo(() => {
    if (!user) return [];
    return leaveRequests.filter(r => r.employeeId === user.id);
  }, [leaveRequests, user]);

  const teamRequests = useMemo(() => {
    if (!user) return [];
    if (access.scope === 'global') return leaveRequests;
    if (access.scope === 'bu' && user.businessUnitId) {
      return leaveRequests.filter(r => r.businessUnitId === user.businessUnitId);
    }
    if (access.scope === 'team') {
      return leaveRequests.filter(r => reporteeIds.includes(r.employeeId));
    }
    return [];
  }, [leaveRequests, user, access.scope, reporteeIds]);

  // Fetch the exact record instead of depending on this page's role/scope list.
  // The database still enforces whether the signed-in approver may read it.
  useEffect(() => {
    const reviewId = getApprovalRequestId(location.search);
    if (!reviewId || !user?.id || reviewId === openedReviewId) return;

    let cancelled = false;
    fetchLeaveRequestById(reviewId)
      .then(async request => {
        if (cancelled) return;
        if (!request) throw new Error('This leave request is no longer available or is not assigned to you.');
        if (request.employeeId !== user.id && !canApprove) {
          const assigned = await hasPendingTimeApprovalAssignment('leave', reviewId, user.id);
          if (!assigned) throw new Error('This leave request is not assigned to you for review.');
        }
        if (cancelled) return;
        setLeaveRequests(previous => [request, ...previous.filter(candidate => candidate.id !== request.id)]);
        setActiveView(request.employeeId === user.id ? 'my_requests' : 'team_requests');
        setSelectedRequest(request);
        setIsModalOpen(true);
        setOpenedReviewId(reviewId);
      })
      .catch((error: any) => {
        if (cancelled) return;
        setOpenedReviewId(reviewId);
        setToastInfo({
          show: true,
          title: 'Unable to open leave review',
          message: error?.message || 'The assigned leave request could not be loaded.',
        });
      });

    return () => {
      cancelled = true;
    };
  }, [location.search, user?.id, canApprove]);

  const visibleRequests = useMemo(() => {
    if (!user) return [];
    if (access.scope === 'global') return leaveRequests;
    if (access.scope === 'bu' && user.businessUnitId) {
      return leaveRequests.filter(r => r.businessUnitId === user.businessUnitId);
    }
    if (access.scope === 'team') {
      return leaveRequests.filter(r => r.employeeId === user.id || reporteeIds.includes(r.employeeId));
    }
    return leaveRequests.filter(r => r.employeeId === user.id);
  }, [leaveRequests, user, access.scope, reporteeIds]);

  const calendarLeaves = useMemo(() => {
    return visibleRequests.filter(r => r.status === LeaveRequestStatus.Approved);
  }, [visibleRequests]);

  const handleOpenModal = (request: LeaveRequest | null) => {
    setSelectedRequest(request);
    setIsModalOpen(true);
  };

  const submissionKey=useRef(crypto.randomUUID());
  const submissionLock=useRef(false);
  const handleSave = async (requestToSave: Partial<LeaveRequest>, status: LeaveRequestStatus) => {
    if (!user) return;

    if(submissionLock.current)return;submissionLock.current=true;
    try {
    const finalStatus = status;

    let attachmentUrl: string | undefined = requestToSave.attachmentUrl;

    if (attachmentFile) {
      const path = `${user.id}/leave/${submissionKey.current}-${attachmentFile.name}`;
      const { data: uploaded, error: uploadError } = await supabase.storage
        .from('leave-request-attachments')
        .upload(path, attachmentFile, { upsert: true });
      if (!uploadError && uploaded?.path) {
        attachmentUrl = uploaded.path;
      } else {
        throw new Error('Could not upload attachment. Your leave request has not been submitted.');
      }
    }

    const historyEntry = {
      userId: user.id,
      userName: user.name,
      timestamp: new Date().toISOString(),
      action: requestToSave.id ? 'Updated' : 'Created',
      details: `Request saved as ${finalStatus}`,
    };

    const payload = {
      employee_id: user.id,
      employee_name: user.name,
      leave_type_id: requestToSave.leaveTypeId,
      ...leaveDateFields(requestToSave),
      start_time: requestToSave.startTime,
      end_time: requestToSave.endTime,
      duration_days: requestToSave.durationDays || 1,
      reason: requestToSave.reason,
      status: finalStatus,
      approver_chain: requestToSave.approverChain || [],
      history_log: [...(requestToSave.historyLog || []), historyEntry],
      attachment_url: attachmentUrl,
      approver_id: user.managerId || null,
      business_unit_id: user.businessUnitId || null,
      department_id: user.departmentId || null,
      selected_leave_type_id: (requestToSave as any).selectedLeaveTypeId || requestToSave.leaveTypeId,
      selected_leave_type: (requestToSave as any).selectedLeaveType,
      paid_days: (requestToSave as any).paidDays,
      unpaid_days: (requestToSave as any).unpaidDays,
      credit_shortfall: (requestToSave as any).creditShortfall,
      final_classification: (requestToSave as any).finalClassification,
      lwop_confirmed: (requestToSave as any).lwopConfirmed,
    };

    const {data: submission,error: saveError}=await supabase.rpc('submit_leave_request',{p_key:submissionKey.current,p_id:requestToSave.id||null,p_data:payload});
    if(saveError)throw new Error(saveError.message);
    const savedId=submission.request.id;
    // The database trigger creates one deduplicated manager notification.
    if(submission.created && status===LeaveRequestStatus.Pending)sendConditionalApprovalEmails('leave',savedId).catch(console.error);
    setIsModalOpen(false);
    setAttachmentFile(null);
    await loadLeaveRequests();
    submissionKey.current=crypto.randomUUID();
    } finally {submissionLock.current=false;}
  };

  const handleApproval = async (request: LeaveRequest, approved: boolean, notes: string, outcome?: ExceptionOutcome) => {
    if (!user) return;
    let result: any;
    let error: any = null;
    try {
      if (request.status === LeaveRequestStatus.PendingBOD && outcome) {
        const { data, error: decisionError } = await supabase.rpc('process_leave_exception_approval', {
          p_request_id: request.id,
          p_decision: approved ? 'approve' : 'reject',
          p_outcome: outcome,
          p_note: notes || null,
        });
        if (decisionError) throw decisionError;
        result = data;
      } else {
        result = await processTimeRequestApproval('leave', request.id, approved ? 'approve' : 'reject', notes);
      }
      if (result?.notifyEscalation) sendConditionalApprovalEmails('leave', request.id).catch(console.error);
    } catch (caught) {
      error = caught;
    }

    if (!error && !result?.alreadyDecided && request.employeeId) {
      // Approved usage is recorded atomically in the server leave ledger.
      // Notify the requester
      createNotification({
        userId: request.employeeId,
        title: approved ? '✅ Leave Request Approved' : '❌ Leave Request Rejected',
        message: approved
          ? (result?.status === 'PendingBOD' ? `Your leave request was recommended by ${user.name} and is pending BOD approval. ${getTimeApprovalReason('leave', result?.context, result?.context?.reason, true) || ''}` : `Your leave request (${request.durationDays} day${request.durationDays !== 1 ? 's' : ''}) has been approved by ${user.name}.`)
          : `Your leave request has been rejected by ${user.name}${notes ? `: "${notes}"` : '.'}`,
        type: NotificationType.LEAVE_DECISION,
        link: `/approvals?type=leave&item=${request.id}`,
      }).catch(console.error);
    }

    if (error) {
      setToastInfo({ show: true, title: 'Approval failed', message: error.message || 'The request could not be processed.' });
      throw error;
    }
    setToastInfo({ show: true, title: 'Success', message: result?.status === 'PendingBOD' && approved ? 'Manager approved; request routed for BOD final approval.' : `Request ${approved ? 'approved' : 'rejected'}.` });
    setIsModalOpen(false);
    setSelectedRequest(null);
    setIsRejectModalOpen(false);
    setRequestToReject(null);
    loadLeaveRequests();
  };

  const handleQuickApprove = (request: LeaveRequest) => {
    if(request.status===LeaveRequestStatus.PendingBOD){handleOpenModal(request);return;}
    void handleApproval(request, true, 'Quick approval from list');
  };

  const handleQuickReject = (request: LeaveRequest) => {
    setRequestToReject(request);
    setIsRejectModalOpen(true);
  };

  const handleConfirmReject = (reason: string) => {
    if (requestToReject) {
      handleApproval(requestToReject, false, reason);
    }
  };

  const getTabClass = (viewName: ActiveView) =>
    `px-3 py-2 font-medium text-sm rounded-md cursor-pointer transition-colors ${
      activeView === viewName
        ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300'
        : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
    }`;

  return (
    <div className="space-y-6">
      <Toast
        show={toastInfo.show}
        onClose={() => setToastInfo(prev => ({ ...prev, show: false }))}
        title={toastInfo.title}
        message={toastInfo.message}
        icon={toastInfo.icon}
      />

      <div className="flex flex-wrap justify-between items-center gap-3">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Leave Management</h1>
        <div className="flex flex-wrap gap-2">
          {canAddLeaveBalances && <Link to="/payroll/leave-balances/import" className="inline-flex min-h-11 items-center rounded-lg border border-violet-300 bg-white px-4 py-2 font-semibold text-violet-700 hover:border-violet-500 dark:bg-slate-800 dark:text-violet-300">Add Leave</Link>}
          <Button onClick={() => handleOpenModal(null)}>Request Leave</Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {myBalances.map(balance => (
          <LeaveBalanceCard key={balance.leaveTypeId} balance={balance} />
        ))}
      </div>
      {user?.id && <TeamBalances key={user.id} viewer={user.id} />}

      <div className="flex flex-wrap gap-2 border-b border-gray-200 dark:border-gray-700 p-1 bg-white dark:bg-slate-800 rounded-lg shadow-sm w-fit">
        <button className={getTabClass('my_requests')} onClick={() => setActiveView('my_requests')}>
          My Requests
        </button>
        {canApprove && (
          <button className={getTabClass('team_requests')} onClick={() => setActiveView('team_requests')}>
            Team Requests ({teamRequests.length})
          </button>
        )}
        <button className={getTabClass('schedule')} onClick={() => setActiveView('schedule')}>
          Schedule & Calendar
        </button>
      </div>

      {activeView === 'my_requests' && (
        <Card>
          <div className="p-2">
            <LeaveRequestTable requests={myRequests} leaveTypes={leaveTypes} onSelectRequest={handleOpenModal} isManagerView={false} />
          </div>
        </Card>
      )}

      {activeView === 'team_requests' && (
        <Card>
          <div className="p-2">
            <LeaveRequestTable
              requests={teamRequests}
              leaveTypes={leaveTypes}
              onSelectRequest={handleOpenModal}
              isManagerView={true}
              onApprove={handleQuickApprove}
              onReject={handleQuickReject}
            />
          </div>
        </Card>
      )}

      {activeView === 'schedule' && user && (
        <div className="space-y-4">
          <LeaveCalendar key={user.id} leaveTypes={leaveTypes} leaves={calendarLeaves} currentUser={user} />
          <p className="text-sm text-gray-500 dark:text-gray-400 text-center">
            Approved leave and offsets for you and your authorized team.
          </p>
        </div>
      )}

      <LeaveRequestModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        request={selectedRequest}
        leaveTypes={leaveTypes}
        availableBalances={Object.fromEntries(myBalances.map(balance => [balance.leaveTypeId, balance.available]))}
        onSave={handleSave}
        onApprove={handleApproval}
        onFileSelect={setAttachmentFile}
      />

      <RejectReasonModal
        isOpen={isRejectModalOpen}
        onClose={() => setIsRejectModalOpen(false)}
        onSubmit={handleConfirmReject}
        title="Reject Leave Request"
        prompt="Please provide a reason for rejecting this leave request."
        submitText="Reject Request"
      />
    </div>
  );
};

export default Leave;
