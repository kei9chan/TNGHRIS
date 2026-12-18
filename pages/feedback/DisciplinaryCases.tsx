import { useUsers, useBusinessUnits } from '../../hooks/useHRData';
import { createNotification } from '../../services/notificationService';
import { createCoachingSession } from '../../services/coachingService';

import React, { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useLocation, Link, useSearchParams } from 'react-router-dom';
import { IncidentReport, ChatMessage, NTE, Resolution, IRStatus, Permission, NTEStatus, Role, BusinessUnit, ResolutionType, ResolutionStatus, ApproverStep, ApproverStatus, Notification, NotificationType, CoachingSession, CoachingStatus, CoachingTrigger } from '../../types';
import { useAuth } from '../../hooks/useAuth';
import { usePermissions } from '../../hooks/usePermissions';
import { usePermissionsContext } from '../../context/PermissionsContext';
import { boardStages, names, pipeline, projectCases, linkedDecision, type BoardItem, type BoardScope } from '../../modules/nte/casePipeline';
import { workflowRpc } from '../../modules/nte/workflow';
import KanbanBoard from '../../components/feedback/KanbanBoard';
import Button from '../../components/ui/Button';
import IncidentReportModal from '../../components/feedback/IncidentReportModal';
import NTEModal from '../../components/feedback/NTEModal';
import ResolutionModal from '../../components/feedback/ResolutionModal';
import NTEDeadlineQueue from '../../modules/nte/NTEDeadlineQueue';
import Card from '../../components/ui/Card';
import PrintableIncidentReport from '../../components/feedback/PrintableIncidentReport';
import CaseListTable from '../../components/feedback/CaseListTable';
import { logActivity } from '../../services/auditService';
import { assignIncidentCaseHandler, fetchIncidentReports, saveIncidentReport, addIncidentReportMessage, rejectIncidentReport, resubmitIncidentReport, returnIncidentReportForRevision } from '../../services/incidentReportService';
import { saveNTEs, updateNTE, fetchNTEs, resubmitNTERevision } from '../../services/nteService';
import { fetchResolutions, createResolution, updateResolution } from '../../services/resolutionService';
import { formatIRDisplayId } from '../../utils/formatCaseId';

const SearchIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>;
const ChevronDownIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>;
const ViewColumnsIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h5a2 2 0 00-2-2V7a2 2 0 00-2-2h-5a2 2 0 00-2 2m0 10V7m0 10h5" /></svg>;
const ListBulletIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h7" /></svg>;


const DashboardStatCard: React.FC<{ title: string; value: string | number; color: string }> = ({ title, value, color }) => (
  <div className={`bg-white dark:bg-gray-800 shadow rounded-lg p-5 border-l-4 ${color}`}>
    <div className="flex items-center">
      <div className="flex-1">
        <p className="text-sm font-medium text-gray-500 dark:text-gray-400 truncate">{title}</p>
        <p className="text-3xl font-bold text-gray-900 dark:text-white">{value}</p>
      </div>
    </div>
  </div>
);

const CaseWorkflow: React.FC = () => {
  const { user } = useAuth();
  const { can, getIrAccess, getAccessibleBusinessUnits } = usePermissions();
  const navigate = useNavigate();
  const location = useLocation();
  const { users } = useUsers();
  const { businessUnits } = useBusinessUnits();
  const [searchParams, setSearchParams] = useSearchParams();
  const specialFilter = searchParams.get('filter');

  const [allReports, setAllReports] = useState<IncidentReport[]>([]);
  const [scope, setScope] = useState<BoardScope>({mode:'none'});
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [ntes, setNTEs] = useState<NTE[]>([]);
  const [resolutions, setResolutions] = useState<Resolution[]>([]);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [buFilter, setBuFilter] = useState('');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [monthFilter, setMonthFilter] = useState<string>('');
  const [quarterFilter, setQuarterFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [handlerFilter, setHandlerFilter] = useState<string>(''); // New state for handler filter

  const [view, setView] = useState<'kanban' | 'list'>('kanban');

  const [isReportModalOpen, setReportModalOpen] = useState(false);
  const [isNTEModalOpen, setNTEModalOpen] = useState(false);
  const [isResolutionModalOpen, setResolutionModalOpen] = useState(false);

  const [selectedReport, setSelectedReport] = useState<IncidentReport | null>(null);
  const [selectedNteRecipientId, setSelectedNteRecipientId] = useState<string | null>(null);
  const [reportToPrint, setReportToPrint] = useState<IncidentReport | null>(null);

  const accessibleBus = useMemo(() => getAccessibleBusinessUnits(businessUnits), [getAccessibleBusinessUnits, businessUnits]);
  const irAccess = useMemo(() => getIrAccess(), [getIrAccess]);

  const filterByIrAccess = useMemo(() => {
    const userRef = user;
    return (reports: IncidentReport[]) => {
      if (!userRef) return [];
      if (!irAccess.canView) return [];
      if (irAccess.scope === 'global') return reports;
      if (irAccess.scope === 'self') {
        return reports.filter(r => r.reportedBy === userRef.id || r.assignedToId === userRef.id);
      }
      if (irAccess.scope === 'bu') {
        return reports.filter(r => {
          if (r.assignedToId === userRef.id) return true;
          const matchesId = r.businessUnitId && userRef.businessUnitId && r.businessUnitId === userRef.businessUnitId;
          const matchesName = r.businessUnitName && userRef.businessUnit && r.businessUnitName === userRef.businessUnit;
          return matchesId || matchesName;
        });
      }
      return [];
    };
  }, [irAccess, user]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    // Do not briefly show NTEs as new incidents while the other reads are pending.
    Promise.all([
      fetchIncidentReports(), fetchNTEs(), fetchResolutions(),
      workflowRpc<BoardScope>('nte_monitor',{p_action:'pipeline',p_data:{}}),
    ]).then(([reports, notices, decisions, access]) => {
      if (!active) return;
      setAllReports(filterByIrAccess(reports));
      setNTEs(notices);
      setResolutions(decisions);
      setScope(access);
    }).catch(() => {
      if (!active) return;
      setAllReports([]);
      setNTEs([]);
      setResolutions([]);
      setScope({mode:'none'});
      setFailed(true);
    }).finally(() => { if(active) setLoading(false); });
    return () => {active=false};
  }, [filterByIrAccess, reload]);

  const caseRows = useMemo(() => projectCases(allReports, ntes, resolutions, scope),
    [allReports, ntes, resolutions, scope]);

  const handleOpenNewReportModal = () => {
    if (!irAccess.canCreate) {
      alert('You do not have permission to file a new incident report.');
      return;
    }
    setSelectedReport(null);
    setReportModalOpen(true);
  };

  useEffect(() => {
    if (location.state?.openNewIrModal) {
      handleOpenNewReportModal();
      // Clean up state to prevent re-opening on refresh
      navigate(location.pathname, { replace: true, state: {} });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);

  // Links from a pre-notice dashboard row must open the parent IR, even if
  // a different employee in that report has subsequently received an NTE.
  useEffect(() => {
    const caseId = searchParams.get('caseId') || searchParams.get('reportId');
    if (loading || !caseId) return;
    const parent = allReports.find(r=>r.id===caseId);
    if (!parent) return;
    const employeeId=searchParams.get('employeeId');
    const slot=Number(searchParams.get('slot'));
    const matching=caseRows.find(row=>row.id.split('_VIRTUAL_')[0]===caseId &&
      (!employeeId||row.involvedEmployeeIds[0]===employeeId) &&
      (!searchParams.get('nteId')||row.notice?.id===searchParams.get('nteId')));
    const incidentOnly=searchParams.get('action')==='open_ir';
    setSearchParams(prev=>{
      for(const key of ['action','caseId','reportId','employeeId','slot','nteId'])prev.delete(key);
      return prev;
    },{replace:true});
    if (incidentOnly || !matching) {
      setSelectedReport(parent);
      setSelectedNteRecipientId(parent.involvedEmployeeIds[slot-1]||null);
      setReportModalOpen(true);
    } else handleCardClick(matching);
  }, [loading,searchParams, allReports,caseRows,setSearchParams]);

  const yearOptions = useMemo(() => {
    const years = new Set(allReports.map(r => new Date(r.dateTime).getFullYear()));
    const currentYear = new Date().getFullYear();
    years.add(currentYear);
    return Array.from(years).sort((a: number, b: number) => b - a);
  }, [allReports]);

  const monthOptions = [
    { value: '1', name: 'January' }, { value: '2', name: 'February' }, { value: '3', name: 'March' },
    { value: '4', name: 'April' }, { value: '5', name: 'May' }, { value: '6', name: 'June' },
    { value: '7', name: 'July' }, { value: '8', name: 'August' }, { value: '9', name: 'September' },
    { value: '10', name: 'October' }, { value: '11', name: 'November' }, { value: '12', name: 'December' }
  ];

  const quarterOptions = [
    { value: '1', name: 'Q1 (Jan-Mar)' },
    { value: '2', name: 'Q2 (Apr-Jun)' },
    { value: '3', name: 'Q3 (Jul-Sep)' },
    { value: '4', name: 'Q4 (Oct-Dec)' },
  ];

  const potentialHandlers = useMemo(() => {
    const relevantRoles = [Role.HRManager, Role.HRStaff, Role.Admin, Role.Manager, Role.BusinessUnitManager];
    return users.filter(u => relevantRoles.includes(u.role)).sort((a, b) => a.name.localeCompare(b.name));
  }, [users]);

  const reports = useMemo(() => {
    // Filter the exact employee notice, not every sibling of a matching incident.
    const expandedReports = !user || specialFilter !== 'pending_my_approval' ? caseRows :
      caseRows.filter(({notice,decision}) =>
        (notice?.status === NTEStatus.PendingApproval && notice.approverSteps?.some(s=>s.userId===user.id&&s.status===ApproverStatus.Pending)) ||
        (decision?.status === ResolutionStatus.PendingApproval && decision.approverSteps?.some(s=>s.userId===user.id&&s.status===ApproverStatus.Pending)));

    const buFilteredReports = buFilter
      ? expandedReports.filter(report => {
        const reportBuName =
          report.businessUnitName ||
          businessUnits.find((bu: BusinessUnit) => bu.id === report.businessUnitId)?.name ||
          (() => {
            const employeeId = report.involvedEmployeeIds[0];
            const employee = users.find(u => u.id === employeeId);
            return employee?.businessUnit;
          })();
        return reportBuName === buFilter;
      })
      : expandedReports;

    const dateAndStatusFilteredReports = buFilteredReports.filter(report => {
      const reportDate = new Date(report.dateTime);
      const yearMatch = !yearFilter || yearFilter === 'all' || reportDate.getFullYear().toString() === yearFilter;
      const monthMatch = !monthFilter || (reportDate.getMonth() + 1).toString() === monthFilter;

      let quarterMatch = true;
      if (quarterFilter) {
        const month = reportDate.getMonth() + 1;
        switch (quarterFilter) {
          case '1': quarterMatch = [1, 2, 3].includes(month); break;
          case '2': quarterMatch = [4, 5, 6].includes(month); break;
          case '3': quarterMatch = [7, 8, 9].includes(month); break;
          case '4': quarterMatch = [10, 11, 12].includes(month); break;
          default: quarterMatch = true;
        }
      }

      const statusMatch = !statusFilter || report.caseBucket === statusFilter;

      const handlerMatch = !handlerFilter || (handlerFilter === 'Unassigned' ? !report.assignedToId : report.assignedToId === handlerFilter);

      return yearMatch && monthMatch && quarterMatch && statusMatch && handlerMatch;
    });

    if (!searchTerm) return dateAndStatusFilteredReports;

    const lowerSearch = searchTerm.toLowerCase();
    return dateAndStatusFilteredReports.filter(r => {
      const originalId = r.id.split('_VIRTUAL_')[0];
      return originalId.toLowerCase().includes(lowerSearch) ||
        formatIRDisplayId(r.caseNumber)?.toLowerCase().includes(lowerSearch) ||
        String(r.notice?.nteNumber || '').toLowerCase().includes(lowerSearch) ||
        r.nteIds.some(nteId => nteId.toLowerCase().includes(lowerSearch)) ||
        r.category.toLowerCase().includes(lowerSearch) ||
        r.involvedEmployeeNames.some(name => name.toLowerCase().includes(lowerSearch));
    });
  }, [caseRows,searchTerm,buFilter,yearFilter,monthFilter,quarterFilter,statusFilter,handlerFilter,specialFilter,user,businessUnits,users]);

  const stats = useMemo(() => {
    const activeCases = reports.filter(r=>r.caseBucket!=='closed').length;
    const newIRs = reports.filter(r=>r.caseBucket==='ir-review').length;
    const overdueNTEs = reports.filter(({notice:n,caseBucket})=>caseBucket==='nte-sent' && n?.receiptRecordedAt &&
        !n.responseDate && n.status===NTEStatus.Issued && n.deadline && n.deadline.getTime()<Date.now()).length;
    const forResolution = reports.filter(r=>r.caseBucket==='pending-resolution').length;
    return {activeCases,newIRs,overdueNTEs,forResolution};
  },[reports]);

  const selectedNTE = useMemo(() => {
    if (!selectedReport) return undefined;
    const originalReportId = selectedReport.id.split('_VIRTUAL_')[0];
    const recipientId = selectedNteRecipientId || selectedReport.involvedEmployeeIds[0];
    const employeeNtes = ntes.filter(n => n.incidentReportId === originalReportId && n.employeeId === recipientId);
    return employeeNtes.find(n => [NTEStatus.Draft, NTEStatus.PendingApproval, NTEStatus.Issued, NTEStatus.ResponseSubmitted].includes(n.status));
  }, [selectedReport, selectedNteRecipientId, ntes]);

  const selectedResolution = useMemo(() => {
    if (!selectedReport) return undefined;
    const originalReportId = selectedReport.id.split('_VIRTUAL_')[0];
    const employeeId = selectedNteRecipientId || selectedReport.involvedEmployeeIds[0];
    if (selectedNTE) return linkedDecision(selectedNTE,resolutions,ntes.filter(n=>n.incidentReportId===originalReportId && n.employeeId===employeeId).length===1);
    // Find the specific resolution for this employee
    return resolutions.find(r => r.incidentReportId === originalReportId && r.employeeId === employeeId);
  }, [selectedReport, selectedNteRecipientId, selectedNTE, ntes, resolutions]);

  // Logic to determine if the current user is a pending approver for the selected resolution
  const isCurrentUserPendingApprover = useMemo(() => {
    if (!user || !selectedResolution) return false;
    return selectedResolution.approverSteps.some(step => step.userId === user.id && step.status === ApproverStatus.Pending);
  }, [user, selectedResolution]);


  const handleCardClick = (report: BoardItem) => {
    const originalReportId=report.id.split('_VIRTUAL_')[0];
    const parent=allReports.find(r=>r.id===originalReportId);
    if (!parent) return;
    const clickedEmployeeId=report.involvedEmployeeIds[0];
    setSelectedReport(parent);
    setSelectedNteRecipientId(clickedEmployeeId || null);
    const n=report.notice;
    if(!n || n.status===NTEStatus.Rejected) {
      setReportModalOpen(true);
      return;
    }
    if (n.status===NTEStatus.Draft && n.revisionRequestedAt) {
      setNTEModalOpen(true);
      return;
    }
    const hash=['resolution','bod-gm-approval','pending-resolution','nod-drafted-on-hold'].includes(report.pipelineStage)
      ? '#notice-of-decision' : report.caseBucket==='awaiting-service'?'#nte-receipt':'';
    navigate('/feedback/nte/'+n.id+hash);
  };

  const handleCloseModals = () => {
    setReportModalOpen(false);
    setNTEModalOpen(false);
    setResolutionModalOpen(false);
    setSelectedReport(null);
    setSelectedNteRecipientId(null);
  };

  const handleSaveReport = async (reportToSave: Partial<IncidentReport>): Promise<IncidentReport | void> => {
    if (!user) throw new Error('Sign in again before saving this incident report.');
    if (!reportToSave.id && !irAccess.canCreate) {
      throw new Error('You do not have permission to file an incident report. Ask an authorized HR user for access.');
    }
    if (reportToSave.id && !(irAccess.canCreate || reportToSave.reportedBy === user.id)) {
      throw new Error('You do not have permission to update this report. Ask an authorized HR user for access.');
    }

    try {
      const { assignedToId, assignedToName: _assignedToName, ...reportFields } = reportToSave;
      let saved = await saveIncidentReport(reportFields, user);

      if (saved.id && assignedToId) {
        saved = await assignIncidentCaseHandler(saved.id, assignedToId, false);
      }
      setAllReports(prev => {
        const rest = prev.filter(r => r.id !== saved.id);
        return filterByIrAccess([saved, ...rest]);
      });
      setSelectedReport(saved);
      if (!reportToSave.id) handleCloseModals();
      return saved;
    } catch (err: any) {
      throw err;
    }
  };

  const handleSaveNTE = async (data: NTE | NTE[]) => {
    if (!user) return;
    try {
      if (Array.isArray(data)) {
        const saved = await saveNTEs(data, user);
        setNTEs(prev => [...saved, ...prev]);
        // Parent IDs, summary, and partial/completed stage are maintained by
        // the database from employee-specific child rows.
        const refreshedReports = await fetchIncidentReports();
        setAllReports(filterByIrAccess(refreshedReports));
        alert(`${saved.length} NTE(s) submitted for approval.`);
      } else {
        const saved = await updateNTE(data);
        setNTEs(prev => prev.map(n => n.id === saved.id ? saved : n));
      }
    } catch (err: any) {
      alert(err?.message || 'Failed to save NTE.');
    }
    handleCloseNteModal();
  };

  const handleResubmitNTERevision = async (data: NTE) => {
    if (!user) return;
    try {
      const saved = await resubmitNTERevision(data);
      setNTEs(prev => prev.map(n => n.id === saved.id ? saved : n));
      const refreshedReports = await fetchIncidentReports();
      setAllReports(filterByIrAccess(refreshedReports));
      handleCloseNteModal();
      alert('Revised NTE resubmitted to all required approvers.');
    } catch (err: any) {
      alert(err?.message || 'Failed to resubmit revised NTE.');
    }
  };

  const handleSaveResolution = async (
    resolutionDetails: Partial<Resolution> & { decisionMakerSignatureUrl: string },
    approverIds: string[]
  ) => {
    if (!user || !selectedReport) return;
    const originalReportId = selectedReport.id.split('_VIRTUAL_')[0];
    const employeeId = selectedReport.involvedEmployeeIds[0];

    const approverSteps: ApproverStep[] = approverIds.map(id => {
      const approver = users.find(u => u.id === id);
      return { userId: id, userName: approver?.name || id, status: ApproverStatus.Pending };
    });

    const commonResolutionData: Partial<Resolution> = {
      ...resolutionDetails,
      incidentReportId: originalReportId,
      decisionDate: new Date(),
      closedByUserId: user.id,
      status: ResolutionStatus.PendingApproval,
      approverSteps,
      employeeId,
    };

    try {
      if (resolutionDetails.id) {
        const updated = await updateResolution(resolutionDetails.id, commonResolutionData);
        setResolutions(prev => prev.map(r => r.id === updated.id ? updated : r));
      } else {
        const created = await createResolution(commonResolutionData);
        setResolutions(prev => [...prev, created]);

        // Notify each approver that their action is required
        const irDisplayId = formatIRDisplayId(selectedReport?.caseNumber) || originalReportId;
        const involvedName = selectedReport?.involvedEmployeeNames?.[0] || employeeId;
        approverIds.forEach(approverId => {
          createNotification({
            userId: approverId,
            type: NotificationType.GENERAL,
            title: 'Resolution Approval Required',
            message: `You have been requested to approve a resolution for case ${irDisplayId} involving ${involvedName}.`,
            link: `/feedback/cases?action=approve_resolution&caseId=${created.incidentReportId}&employeeId=${created.employeeId}`,
            relatedEntityId: created.id,
          }).catch(err => console.error('Failed to send resolution approval notification:', err));
        });
      }
      setResolutionModalOpen(false);
      alert('Case has been sent for approval.');
      navigate('/feedback/cases');
    } catch (err: any) {
      alert(err?.message || 'Failed to save resolution.');
    }
  };

  const handleApproveResolution = async () => {
    if (!user || !selectedResolution) return;

    const updatedSteps = selectedResolution.approverSteps.map((s: ApproverStep) =>
      s.userId === user.id ? { ...s, status: ApproverStatus.Approved, timestamp: new Date() } : s
    );
    const allApproved = updatedSteps.every((s: ApproverStep) => s.status === ApproverStatus.Approved);
    const newStatus = allApproved ? ResolutionStatus.PendingAcknowledgement : selectedResolution.status;

    try {
      const updated = await updateResolution(selectedResolution.id, {
        approverSteps: updatedSteps,
        status: newStatus,
      });
      setResolutions(prev => prev.map(r => r.id === updated.id ? updated : r));

      if (allApproved) {
        const originalReportId = updated.incidentReportId;
        const ir = allReports.find(ir => ir.id === originalReportId || ir.id.startsWith(originalReportId + '_VIRTUAL_'));
        const realIrId = ir ? ir.id.split('_VIRTUAL_')[0] : originalReportId;
        const nte = ntes.find(n => n.incidentReportId === realIrId && n.employeeId === updated.employeeId);
        if (nte) {
          createNotification({
            userId: updated.employeeId,
            type: NotificationType.RESOLUTION_ISSUED,
            title: 'Resolution Issued',
            message: `A decision has been made on case ${formatIRDisplayId(ir?.caseNumber) || ir?.id}. Please review and acknowledge.`,
            link: `/feedback/nte/${nte.id}`,
            relatedEntityId: updated.id,
          }).catch(err => console.error('Failed to create notification:', err));
        }
      }

      logActivity(user, 'APPROVE', 'Resolution', updated.id, `Approved resolution for IR ${updated.incidentReportId}`);
      handleCloseModals();
    } catch (err: any) {
      alert(err?.message || 'Failed to approve resolution.');
    }
  };

  const handleRejectResolution = async (reason: string) => {
    if (!user || !selectedResolution) return;

    const updatedSteps = selectedResolution.approverSteps.map((s: ApproverStep) =>
      s.userId === user.id
        ? { ...s, status: ApproverStatus.Rejected, timestamp: new Date(), rejectionReason: reason }
        : s
    );

    try {
      const updated = await updateResolution(selectedResolution.id, {
        approverSteps: updatedSteps,
        status: ResolutionStatus.Rejected,
      });
      setResolutions(prev => prev.map(r => r.id === updated.id ? updated : r));
      // Move parent IR back to HR review for single-employee cases
      setAllReports(prev =>
        prev.map(r => r.id === updated.incidentReportId ? { ...r, pipelineStage: 'hr-review-response' } : r)
      );
      logActivity(user, 'REJECT', 'Resolution', updated.id, `Rejected resolution for IR ${updated.incidentReportId}. Reason: ${reason}`);
      handleCloseModals();
    } catch (err: any) {
      alert(err?.message || 'Failed to reject resolution.');
    }
  };

  const handleAcknowledgeResolution = async (signatureDataUrl: string, _fullName: string) => {
    if (!user || !selectedReport || !selectedResolution) return;
    const originalReportId = selectedReport.id.split('_VIRTUAL_')[0];
    const nte = ntes.find(n => n.incidentReportId === originalReportId && n.employeeId === user.id);
    try {
      const updatedRes = await updateResolution(selectedResolution.id, {
        status: ResolutionStatus.Acknowledged,
        employeeAcknowledgedAt: new Date(),
        employeeAcknowledgementSignatureUrl: signatureDataUrl,
      });
      setResolutions(prev => prev.map(r => r.id === updatedRes.id ? updatedRes : r));

      if (nte) {
        const updatedNte = await updateNTE({ ...nte, status: NTEStatus.Closed });
        setNTEs(prev => prev.map(n => n.id === updatedNte.id ? updatedNte : n));
      }

      // Check if all involved employees have acknowledged/approved resolutions
      const allRes = [...resolutions.filter(r => r.id !== updatedRes.id), updatedRes];
      const resForIR = allRes.filter(r => r.incidentReportId === originalReportId);
      const allAcknowledged = resForIR.every(r => r.status === ResolutionStatus.Acknowledged || r.status === ResolutionStatus.Approved);
      
      const baseIr = allReports.find(r => r.id === originalReportId);
      if (baseIr && resForIR.length === baseIr.involvedEmployeeIds.length && allAcknowledged) {
         const irUpdate: Partial<IncidentReport> = { id: originalReportId, status: IRStatus.Closed, pipelineStage: 'closed' };
         await saveIncidentReport(irUpdate, user);
         setAllReports(prev => prev.map(r => r.id === originalReportId ? { ...r, ...irUpdate } : r));
      }

      logActivity(user, 'APPROVE', 'Resolution', selectedResolution.id, `Employee acknowledged Notice of Decision.`);
      handleCloseModals();
      alert('You have acknowledged the decision. This case is now closed.');
    } catch (err: any) {
      alert(err?.message || 'Failed to acknowledge resolution.');
    }
  };

  const handleSendMessage = async (reportId: string, text: string) => {
    if (!user) return;
    const target = allReports.find(r => r.id === reportId);
    if (!target) return;
    const newMessage: ChatMessage = {
      id: `chat-${Date.now()}`,
      userId: user.id,
      userName: user.name,
      timestamp: new Date(),
      text,
    };
    try {
      const saved = await addIncidentReportMessage(target, newMessage, user);
      setAllReports(prev => {
        const rest = prev.filter(r => r.id !== saved.id);
        return filterByIrAccess([saved, ...rest]);
      });
      if (selectedReport?.id === reportId) {
        setSelectedReport(saved);
      }
    } catch (err: any) {
      alert(err?.message || 'Failed to post message');
    }
  };

  const handleMarkNoAction = async (reportId: string) => {
    if (!user) return;
    const target = allReports.find(r => r.id === reportId);
    if (!target) return;
    try {
      const saved = await saveIncidentReport({ ...target, status: IRStatus.NoAction, pipelineStage: 'closed' }, user);
      setAllReports(prev => {
        const rest = prev.filter(r => r.id !== saved.id);
        return filterByIrAccess([saved, ...rest]);
      });
    } catch (err: any) {
      alert(err?.message || 'Failed to update incident report');
    }
    handleCloseModals();
  };

  const handleCloseNteModal = () => {
    setNTEModalOpen(false);
    setSelectedReport(null);
    setSelectedNteRecipientId(null);
  };

  const handleGenerateNTE = async (report: Partial<IncidentReport>, recipientEmployeeId?: string): Promise<void> => {
    if (!user) throw new Error('Your session is no longer available. Please sign in again.');
    if (!report.id) throw new Error('The incident report must be saved before an NTE can be issued.');
    if (!report.assignedToId) {
      throw new Error('Select an authorized case handler before moving to NTE approval.');
    }

    try {
      setSelectedNteRecipientId(recipientEmployeeId || selectedNteRecipientId || report.involvedEmployeeIds?.[0] || null);
      // Only the first child NTE starts the parent transition. A partial
      // employee-specific case is already in NTE processing.
      const saved = report.pipelineStage === 'ir-review' && report.status !== IRStatus.Converted
        ? await assignIncidentCaseHandler(report.id, report.assignedToId, true)
        : report as IncidentReport;
      if (!saved.assignedToId) {
        throw new Error('The case handler assignment was not persisted. NTE approval was not started.');
      }
      setAllReports(prev => {
        const rest = prev.filter(r => r.id !== saved.id);
        return filterByIrAccess([saved, ...rest]);
      });
      setSelectedReport(saved);
      setReportModalOpen(false);
      setNTEModalOpen(true);
    } catch (err: any) {
      const message = err?.message || 'Failed to save the assignment and move the IR to NTE approval.';
      throw new Error(message);
    }
  };

  const handleConvertToCoaching = (report: IncidentReport) => {
    if (!report || !user) return;

    const originalReportId = report.id.split('_VIRTUAL_')[0];
    const originalReport = allReports.find(r => r.id === originalReportId) || report;

    const updated: Partial<IncidentReport> = {
      ...originalReport,
      status: IRStatus.Converted,
      pipelineStage: 'converted-coaching',
    };

    saveIncidentReport(updated, user)
      .then(saved => {
        setAllReports(prev => {
          const rest = prev.filter(r => r.id !== saved.id);
          return filterByIrAccess([saved, ...rest]);
        });

        // Create coaching sessions for ALL involved employees (local placeholder)
        const newSessions: CoachingSession[] = [];

        saved.involvedEmployeeIds.forEach((empId, index) => {
          const empName = saved.involvedEmployeeNames[index];

          let trigger = CoachingTrigger.Behavior; // Default fallback
          if (saved.category === 'Attendance') trigger = CoachingTrigger.Attendance;
          else if (saved.category === 'Performance') trigger = CoachingTrigger.Performance;

          const newSession: CoachingSession = {
            id: `CS-${saved.id}-${empId}-${Date.now()}`,
            employeeId: empId,
            employeeName: empName,
            coachId: user.id,
            coachName: user.name,
            trigger: trigger,
            context: `[From ${formatIRDisplayId(saved.caseNumber) || 'IR-' + saved.id}]: ${saved.description}`,
            date: new Date(),
            status: CoachingStatus.Draft
          };

          newSessions.push(newSession);
          createCoachingSession(newSession, user).catch(err => console.error('Failed to save coaching session:', err));
        });

        logActivity(user, 'UPDATE', 'IncidentReport', saved.id, `Converted IR to ${newSessions.length} Coaching Session(s).`);
        alert(`Converted to ${newSessions.length} coaching draft(s).`);
      })
      .catch(err => alert(err?.message || 'Failed to convert to coaching'));
  };

  const viewButtonClass = (buttonView: typeof view) => `flex items-center px-4 py-2 text-sm font-medium rounded-md transition-colors ${view === buttonView ? 'bg-indigo-100 text-indigo-700 dark:bg-slate-700 dark:text-indigo-300 shadow-sm' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`;

  const selectClasses = "appearance-none w-full px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 pr-8";

  if(loading)return <p role="status" className="p-4">Loading case stages…</p>;
  if(failed)return <p role="alert" className="p-4">Case stages could not load. <button className="underline" onClick={()=>setReload(v=>v+1)}>Retry</button></p>;

  if (user?.role === Role.Employee) {
    const myReports = allReports.filter(r => r.reportedBy === user?.id);

    return (
      <div className="space-y-6">
        <div className="flex justify-between items-center">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Incident Reports Filed</h1>
          <Button onClick={handleOpenNewReportModal}>+ File New IR</Button>
        </div>
        <p className="text-gray-600 dark:text-gray-400">
          File a new incident report or view the status of your previous submissions.
        </p>
        <Card>
          <CaseListTable reports={myReports} onRowClick={handleCardClick} />
        </Card>

        {isReportModalOpen && (
          <IncidentReportModal
            isOpen={isReportModalOpen}
            onClose={handleCloseModals}
            report={selectedReport}
            onSave={handleSaveReport}
            onSendMessage={handleSendMessage}
            onGenerateNTE={handleGenerateNTE}
            onMarkNoAction={handleMarkNoAction}
            onDownloadPdf={setReportToPrint}
            onResubmit={async reportId => {
              const saved = await resubmitIncidentReport(reportId);
              setAllReports(previous => previous.map(item => item.id === saved.id ? saved : item));
              setSelectedReport(saved);
              return saved;
            }}
            isEmployeeView={true}
          />
        )}

        {reportToPrint && createPortal(
          <PrintableIncidentReport report={reportToPrint} onClose={() => setReportToPrint(null)} />,
          document.body
        )}
      </div>
    );
  }

  const isEmployeeToAcknowledge =
    selectedReport?.pipelineStage === 'resolution' &&
    user &&
    selectedReport.involvedEmployeeIds.includes(user.id);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between md:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Case Dashboard</h1>
          <p className="text-gray-600 dark:text-gray-400 mt-1">Overview of all active and pending cases for your role.</p>
        </div>
        {can('Feedback', Permission.Create) && (
          <Button onClick={handleOpenNewReportModal}>+ File New IR</Button>
        )}
      </div>
      <NTEDeadlineQueue />

      {specialFilter === 'pending_my_approval' && (
        <div className="p-4 rounded-md bg-blue-50 dark:bg-blue-900/40 border border-blue-400 dark:border-blue-800 flex justify-between items-center">
          <p className="text-sm text-blue-700 dark:text-blue-200">
            Showing cases pending your approval. <Link to="/feedback/cases" className="font-bold underline">Clear filter</Link>
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        <DashboardStatCard title="Total Visible Active Cases" value={stats.activeCases} color="border-red-500" />
        <DashboardStatCard title="Incident Report" value={stats.newIRs} color="border-yellow-500" />
        <DashboardStatCard title="Visible Overdue Responses" value={stats.overdueNTEs} color="border-red-500" />
        <DashboardStatCard title="Pending Resolution" value={stats.forResolution} color="border-green-500" />
      </div>

      <div className="bg-white dark:bg-gray-800 shadow rounded-lg p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 items-end">
          <div className="relative w-full sm:col-span-2">
            <label htmlFor="search-filter" className="sr-only">Search</label>
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <SearchIcon />
            </div>
            <input
              id="search-filter"
              type="text"
              placeholder="Search by ID, title, or name..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="block w-full pl-10 pr-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md leading-5 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-200 placeholder-gray-500 dark:placeholder-gray-400 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm"
            />
          </div>
          <div className="relative">
            <label htmlFor="bu-filter" className="sr-only">Business Unit</label>
            <select id="bu-filter" value={buFilter} onChange={e => setBuFilter(e.target.value)} className={selectClasses}>
              <option value="">All Accessible BUs</option>
              {accessibleBus.map((bu: BusinessUnit) => <option key={bu.id} value={bu.name}>{bu.name}</option>)}
            </select>
            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-gray-400"><ChevronDownIcon /></div>
          </div>
          <div className="relative">
            <label htmlFor="handler-filter" className="sr-only">Handler</label>
            <select id="handler-filter" value={handlerFilter} onChange={e => setHandlerFilter(e.target.value)} className={selectClasses}>
              <option value="">All Handlers</option>
              <option value="Unassigned">Unassigned</option>
              {potentialHandlers.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-gray-400"><ChevronDownIcon /></div>
          </div>
          <div className="relative">
            <label htmlFor="status-filter" className="sr-only">Stage</label>
            <select id="status-filter" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className={selectClasses}>
              <option value="">All stages</option>
              {pipeline.map(([code,name])=><option key={code} value={code}>{name}</option>)}
              <option value="awaiting-service">{names['awaiting-service']}</option>
            </select>
            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-gray-400"><ChevronDownIcon /></div>
          </div>
          <div className="relative">
            <label htmlFor="year-filter" className="sr-only">Year</label>
            <select id="year-filter" value={yearFilter} onChange={e => setYearFilter(e.target.value)} className={selectClasses}>
              <option value="all">All Years</option>
              {yearOptions.map(year => <option key={year} value={year}>{year}</option>)}
            </select>
            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-gray-400"><ChevronDownIcon /></div>
          </div>
          <div className="relative">
            <label htmlFor="quarter-filter" className="sr-only">Quarter</label>
            <select id="quarter-filter" value={quarterFilter} onChange={e => setQuarterFilter(e.target.value)} className={selectClasses}>
              <option value="">All Quarters</option>
              {quarterOptions.map(q => <option key={q.value} value={q.value}>{q.name}</option>)}
            </select>
            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-gray-400"><ChevronDownIcon /></div>
          </div>
          <div className="relative">
            <label htmlFor="month-filter" className="sr-only">Month</label>
            <select id="month-filter" value={monthFilter} onChange={e => setMonthFilter(e.target.value)} className={selectClasses}>
              <option value="">All Months</option>
              {monthOptions.map(month => <option key={month.value} value={month.value}>{month.name}</option>)}
            </select>
            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-gray-400"><ChevronDownIcon /></div>
          </div>
        </div>
      </div>

      <div className="flex items-center flex-wrap gap-3 justify-between">
        <p className="text-sm text-gray-600 dark:text-gray-300">Open a card to act on it. Stages follow the recorded case history. <button className="ml-2 text-indigo-600 dark:text-indigo-300 underline" onClick={()=>setReload(v=>v+1)}>Refresh</button></p>
        <div className="inline-flex space-x-1 p-1 bg-gray-200 dark:bg-slate-800 rounded-lg">
          <button className={viewButtonClass('kanban')} onClick={() => setView('kanban')}><ViewColumnsIcon />Kanban</button>
          <button className={viewButtonClass('list')} onClick={() => setView('list')}><ListBulletIcon />List</button>
        </div>
      </div>


      {view === 'kanban' ? (
        <KanbanBoard reports={reports} filter={statusFilter} stages={boardStages} onCardClick={handleCardClick} />
      ) : (
        <CaseListTable reports={reports} onRowClick={handleCardClick} />
      )}

      {isReportModalOpen && (
        <IncidentReportModal
          isOpen={isReportModalOpen}
          onClose={handleCloseModals}
          report={selectedReport}
          onSave={handleSaveReport}
          onSendMessage={handleSendMessage}
          onMarkNoAction={handleMarkNoAction}
          onGenerateNTE={handleGenerateNTE}
          relatedNtes={selectedReport ? ntes.filter(item => item.incidentReportId === selectedReport.id.split('_VIRTUAL_')[0]) : []}
          onCreateNTEForEmployee={async employeeId => {
            if (!selectedReport) return;
            await handleGenerateNTE(selectedReport, employeeId);
          }}
          onOpenNTE={targetNte => {
            setSelectedNteRecipientId(targetNte.employeeId);
            setReportModalOpen(false);
            if (targetNte.status === NTEStatus.Draft) setNTEModalOpen(true);
            else navigate(`/feedback/nte/${targetNte.id}`);
          }}
          onConvertToCoaching={handleConvertToCoaching}
          onDownloadPdf={setReportToPrint}
          onReturnForRevision={async (reportId, reason) => {
            const saved = await returnIncidentReportForRevision(reportId, reason);
            setAllReports(previous => previous.map(item => item.id === saved.id ? saved : item));
            setSelectedReport(saved);
            return saved;
          }}
          onRejectReport={async (reportId, reason) => {
            const saved = await rejectIncidentReport(reportId, reason);
            setAllReports(previous => previous.map(item => item.id === saved.id ? saved : item));
            setSelectedReport(saved);
            return saved;
          }}
          onResubmit={async reportId => {
            const saved = await resubmitIncidentReport(reportId);
            setAllReports(previous => previous.map(item => item.id === saved.id ? saved : item));
            setSelectedReport(saved);
            return saved;
          }}
        />
      )}

      {isNTEModalOpen && selectedReport && (
        <NTEModal
          isOpen={isNTEModalOpen}
          onClose={handleCloseNteModal}
          incidentReport={selectedReport}
          nte={selectedNTE}
          recipientEmployeeId={selectedNteRecipientId || undefined}
          existingRecipientIds={ntes
            .filter(item => item.incidentReportId === selectedReport.id.split('_VIRTUAL_')[0] && ![NTEStatus.Rejected, NTEStatus.Closed].includes(item.status))
            .map(item => item.employeeId)}
          onSave={handleSaveNTE}
          onResubmitRevision={handleResubmitNTERevision}
        />
      )}

      {isResolutionModalOpen && selectedReport && (
        <ResolutionModal
          isOpen={isResolutionModalOpen}
          onClose={handleCloseModals}
          incidentReport={selectedReport}
          resolution={selectedResolution}
          onSave={handleSaveResolution}
          isApproverView={isCurrentUserPendingApprover}
          onApprove={handleApproveResolution}
          onReject={handleRejectResolution}
          isEmployeeAcknowledgeView={isEmployeeToAcknowledge}
          onAcknowledge={handleAcknowledgeResolution}
        />
      )}

      {reportToPrint && createPortal(
        <PrintableIncidentReport report={reportToPrint} onClose={() => setReportToPrint(null)} />,
        document.body
      )}
    </div>
  );
};

const CaseRegister = lazy(() => import('../../modules/case-register/CaseRegister'));
const DisciplinaryCases: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const { getIrAccess } = usePermissions();
  const { loadingPermissions } = usePermissionsContext();
  const { user } = useAuth();
  const access = getIrAccess();
  const reporting = access.canView && !['self', 'none'].includes(access.scope);
  const requested = params.get('view');
  const view = reporting && ['register', 'reports', 'archived'].includes(requested || '') ? requested : 'kanban';
  if (loadingPermissions && requested) return <p role="status">Verifying case reporting access…</p>;
  return <div className="space-y-5">
    {reporting && <nav aria-label="Administrative case views" className="flex flex-wrap gap-2 border-b border-gray-200 dark:border-gray-700 pb-3">
      {[['kanban', 'Kanban View'], ['register', 'Case Register'], ['reports', 'Reports & Analytics'], ['archived', 'Archived Cases']].map(([key, label]) =>
        <button key={key} aria-current={view === key ? 'page' : undefined} onClick={() => setParams(key === 'kanban' ? {} : {view: key})}
          className={`rounded-lg px-4 py-2 text-sm font-medium ${view === key ? 'bg-indigo-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200'}`}>{label}</button>)}
    </nav>}
    {view === 'kanban' ? <CaseWorkflow /> : <Suspense fallback={<p role="status">Loading case reporting…</p>}><CaseRegister key={`${user?.id}:${view}`} mode={view as 'register' | 'reports' | 'archived'} /></Suspense>}
  </div>;
};
export default DisciplinaryCases;
