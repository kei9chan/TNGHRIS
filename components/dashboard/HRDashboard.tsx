import {usePhotoActions} from '../attendance/MoaPhotoReview';
import {usePayPackageReadinessAction} from './PayPackageReadinessAction';
import {parseLocalCalendarDate} from '../../utils/calendarDate';
import ApprovalWidget from './ApprovalWidget';
import ShiftVarianceInbox from './ShiftVarianceInbox';
// Phase A complete: mockDataCompat removed from HRDashboard

import React, { useMemo, useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import Card from '../ui/Card';
import { useAuth } from '../../hooks/useAuth';
import { usePermissions } from '../../hooks/usePermissions'; // Import added
import { supabase } from '../../services/supabaseClient';
import { formatEmployeeName } from '../../services/formatEmployeeName';
import { mergePanParticulars } from '../../services/panUtils';
import { resolveEmployeePosition } from '../../services/employeeProfile';
import { JobRequisitionStatus, JobRequisitionRole, JobRequisitionStepStatus, Role, NotificationType, ResignationStatus, Notification, TicketStatus, UserDocumentStatus, OnboardingTaskStatus, ChangeHistoryStatus, PANStatus, PANActionTaken, PANStepStatus, PAN, AssetAssignment, ManpowerRequest, ManpowerRequestStatus, OnboardingChecklist, OnboardingChecklistTemplate, COEDocumentData, COERequest, COERequestStatus, COETemplate, BenefitRequestStatus, IRStatus, IncidentReport, User, Evaluation, EvaluatorType, Memo, MemoAcknowledgement, OTRequest, OTStatus, BenefitRequest, EvaluationSubmission, JobRequisition, Resignation, LeaveRequest, LeaveRequestStatus, WFHRequest, WFHRequestStatus, isPendingCoeRequestStatus } from '../../types';
import {useEvaluationRemovalAction} from '../evaluation/ReviewRemoval';
import ActionItemCard from './ActionItemCard';
import QuickAnalyticsPreview from './QuickAnalyticsPreview';
import UpcomingEventsWidget from './UpcomingEventsWidget';
import UnassignedTicketsWidget from './UnassignedTicketsWidget';
import AssignedCasesWidget from './AssignedCasesWidget';
import MyRequestsWidget from './MyRequestsWidget';
import { isCentralizedApprovalActionItem } from '../../utils/approvalCenterRouting';
import { fetchMyPendingTimeApprovalAssignments } from '../../services/timeApprovalService';
import ManpowerRequestModal from '../payroll/ManpowerRequestModal';

import RequestCOEModal from '../employees/RequestCOEModal';
import COEQueue from './COEQueue';
import PrintableCOE from '../admin/PrintableCOE';
import COEApprovalReviewModal from '../admin/COEApprovalReviewModal';
import RejectReasonModal from '../feedback/RejectReasonModal';
import { logActivity } from '../../services/auditService';
import { createCoeRequest, rejectCoeRequest, returnCoeRequest, fetchCoeRequests, fetchActiveCoeTemplates } from '../../services/coeService';
import MemoViewModal from '../feedback/MemoViewModal';


const AcademicCapIcon: React.FC<{className?: string}> = ({className}) => <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M4.26 10.147a60.436 60.436 0 0 0-.491 6.347A48.627 48.627 0 0 1 12 20.904a48.627 48.627 0 0 1 8.232-4.41 60.46 60.46 0 0 0-.491-6.347m-15.482 0a50.57 50.57 0 0 0-2.658-.813A59.905 59.905 0 0 1 12 3.493a59.902 59.902 0 0 1 10.399 5.84c-.896.248-1.783.52-2.658.814m-15.482 0A50.697 50.697 0 0 1 12 13.489a50.702 50.702 0 0 1 7.74-3.342M6.75 15a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm0 0v-3.675A55.378 55.378 0 0 1 12 8.443m-7.007 11.55A5.981 5.981 0 0 0 6.75 15.75v-1.5" /></svg>;
const DocumentMagnifyingGlassIcon: React.FC<{className?: string}> = ({className}) => (<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m5.231 13.5h-8.021a1.125 1.125 0 0 1-1.125-1.125v-1.5A1.125 1.125 0 0 1 5.625 15h12.75a1.125 1.125 0 0 1 1.125 1.125v1.5a1.125 1.125 0 0 1-1.125 1.125H13.5m-3.031-1.125a3 3 0 1 0-5.962 0 3 3 0 0 0 5.962 0ZM15 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" /></svg>);
const UserMinusIcon: React.FC<{className?: string}> = ({className}) => (<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M22 10.5h-6m-2.25-4.125a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0ZM4 19.235v-.11a6.375 6.375 0 0 1 12.75 0v.109A12.318 12.318 0 0 1 10.5 21c-2.39 0-4.64-.666-6.5-1.765Z" /></svg>);
const DocumentTextIcon: React.FC<{ className?: string }> = ({ className }) => (<svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" /></svg>);
const TicketIcon: React.FC<{className?: string}> = ({className}) => (<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M16.5 6v.75m0 3v.75m0 3v.75m0 3V18m-9-12v.75m0 3v.75m0 3v.75m0 3V18m-3 .75h18A2.25 2.25 0 0021 16.5V7.5A2.25 2.25 0 0018.75 5.25H5.25A2.25 2.25 0 003 7.5v9A2.25 2.25 0 005.25 18.75h1.5M12 4.5v15" /></svg>);
const DocumentPlusIcon: React.FC<{className?: string}> = ({className}) => (<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m.75 12.375 3.375-3.375m0 0A2.25 2.25 0 0 1 12.75 12h3.375a2.25 2.25 0 0 1 2.25 2.25v3.375M12.75 12v3.375m0 0a2.25 2.25 0 0 0 2.25 2.25h3.375M12.75 12h-3.375a2.25 2.25 0 0 0-2.25 2.25v3.375m0 0a2.25 2.25 0 0 0 2.25 2.25h3.375M9 2.25h.375a9 9 0 0 1 9 9v.375M9 2.25A2.625 2.625 0 0 0 6.375 5.625v1.5c0 .621.504 1.125 1.125 1.125h1.5" /></svg>);
const PencilSquareIcon: React.FC<{className?: string}> = ({className}) => (<svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487Zm0 0L19.5 7.125" /></svg>);
const ClipboardCheckIcon: React.FC<{className?: string}> = ({className}) => (<svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M10.125 2.25h-4.5c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125v-9M10.125 2.25h.375a9 9 0 0 1 9 9v.375M10.125 2.25A3.375 3.375 0 0 1 13.5 5.625v1.5c0 .621.504 1.125 1.125 1.125h1.5a3.375 3.375 0 0 1 3.375 3.375M9 15l2.25 2.25L15 12" /></svg>);
const UserGroupIcon: React.FC<{className?: string}> = ({className}) => (<svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 0 0-5.356-1.857M17 20H7m10 0v-2c0-.653-.122-1.28-.356-1.857M7 20H2v-2a3 3 0 0 1 5.356-1.857M7 20v-2c0-.653.122-1.28.356-1.857m0 0a5.002 5.002 0 0 1 9.288 0M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0zm6 3a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM7 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0z" /></svg>);
const UserPlusIcon: React.FC<{className?: string}> = ({className}) => (<svg xmlns="http://www.w3.org/2000/svg" className={className || "h-6 w-6 text-white"} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2.25-4.125c0-.621.504-1.125 1.125-1.125h5.25c.621 0 1.125.504 1.125 1.125v6.75c0 .621-.504 1.125-1.125 1.125H9.75a1.125 1.125 0 0 1-1.125-1.125V9.75Z" /><path strokeLinecap="round" strokeLinejoin="round" d="M12 14v-2" /><path strokeLinecap="round" strokeLinejoin="round" d="M15 12h-3" /></svg>);
const UserCircleIcon: React.FC<{className?: string}> = ({className}) => (<svg xmlns="http://www.w3.org/2000/svg" className={className || "h-6 w-6 text-white"} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M17.982 18.725A7.488 7.488 0 0 0 12 15.75a7.488 7.488 0 0 0-5.982 2.975m11.963 0a9 9 0 1 0-11.963 0m11.963 0A8.966 8.966 0 0 1 12 21a8.966 8.966 0 0 1-5.982-2.275M15 9.75a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" /></svg>);
const TagIcon: React.FC<{className?: string}> = ({className}) => (<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3Z" /><path strokeLinecap="round" strokeLinejoin="round" d="M6 6h.008v.008H6V6Z" /></svg>);
const SunIcon = ({ className }: { className?: string }) => (<svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z" /></svg>);
const GiftIcon = ({ className }: { className?: string }) => (<svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M12 8v13m0-13V6a2 2 0 112 2h-2zm0 0V5.5A2.5 2.5 0 109.5 8H12zm-7 4h14M5 12a2 2 0 110-4h14a2 2 0 110 4M5 12v7a2 2 0 002 2h10a2 2 0 00-2-2v-7" /></svg>);
const ScaleIcon: React.FC<{className?: string}> = ({className}) => (<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M12 3v17.25m0 0c-1.472 0-2.882.265-4.185.75M12 20.25c1.472 0 2.882.265 4.185.75M18.75 4.97A48.416 48.416 0 0 0 12 4.5c-2.291 0-4.545.16-6.75.47m13.5 0c1.01.143 2.01.317 3 .52m-3-.52v16.5m-1.5-16.5v16.5m-3-16.5v16.5m-1.5-16.5v16.5m-3-16.5v16.5m-1.5-16.5v16.5m-3-16.5v16.5m-1.5-16.5v16.5m-3-16.5v16.5m-1.5-16.5v16.5" /></svg>);


const getActionType = (action: PANActionTaken) => {
    if (!action) return 'N/A';
    const actions = [];
    if (action.changeOfStatus) actions.push('Status Change');
    if (action.promotion) actions.push('Promotion');
    if (action.transfer) actions.push('Transfer');
    if (action.salaryIncrease) actions.push('Salary Increase');
    if (action.changeOfJobTitle) actions.push('Job Title Change');
    if (action.others) actions.push(action.others);
    return actions.join(', ') || 'Update';
};

const emptyActions: PANActionTaken = {
    changeOfStatus: false,
    promotion: false,
    transfer: false,
    salaryIncrease: false,
    changeOfJobTitle: false,
    others: ''
};

const mapPanRow = (p: any): PAN => {
    const baseParticulars = mergePanParticulars(p.particulars, p.salary_from);
    return {
        id: p.id,
        employeeId: p.employee_id,
        employeeName: p.employee_name,
        effectiveDate: p.effective_date ? new Date(p.effective_date) : new Date(),
        updatedAt: p.updated_at ? new Date(p.updated_at) : undefined,
        createdAt: p.created_at ? new Date(p.created_at) : undefined,
        status: p.status as PANStatus,
        actionTaken: p.action_taken || { ...emptyActions },
        particulars: baseParticulars,
        tenure: p.tenure || '',
        notes: p.notes || '',
        routingSteps: p.routing_steps || [],
        signedAt: p.signed_at ? new Date(p.signed_at) : undefined,
        signatureDataUrl: p.signature_data_url || undefined,
        signatureName: p.signature_name || undefined,
        logoUrl: p.logo_url || undefined,
        pdfHash: p.pdf_hash || undefined,
        preparerName: p.preparer_name || undefined,
        preparerSignatureUrl: p.preparer_signature_url || undefined,
    };
};

const extractMemoBody = (row: any) => {
    const candidates = ['body', 'content', 'html', 'memo_body', 'memoBody', 'body_text', 'bodyHtml'];
    for (const key of candidates) {
        const val = row?.[key];
        if (typeof val === 'string' && val.trim().length > 0) return val as string;
    }
    return '';
};

const normalizeMemoSignatures = (raw: any): MemoAcknowledgement[] => {
    if (!Array.isArray(raw)) return [];
    return raw
        .map((entry: any) => ({
            userId: entry?.userId || entry?.user_id || '',
            signatureDataUrl: entry?.signatureDataUrl || entry?.signature_data_url,
            acknowledgedAt: entry?.acknowledgedAt
                ? new Date(entry.acknowledgedAt)
                : entry?.acknowledged_at
                ? new Date(entry.acknowledged_at)
                : undefined,
        }))
        .filter((entry: MemoAcknowledgement) => entry.userId);
};

const normalizeMemoTracker = (raw: any): string[] => {
    if (!Array.isArray(raw)) return [];
    return raw
        .map((entry: any) => (typeof entry === 'string' ? entry : entry?.userId || entry?.user_id))
        .filter(Boolean);
};

const mapMemoRow = (row: any): Memo => ({
    id: row.id,
    title: row.title,
    body: extractMemoBody(row),
    effectiveDate: row.effective_date ? new Date(row.effective_date) : new Date(),
    targetDepartments: row.target_departments || [],
    targetBusinessUnits: row.target_business_units || [],
    targetEmployeeIds: row.target_employee_ids || [],
    memoNumber: row.memo_number || undefined,
    memoType: row.memo_type || undefined,
    publicationDate: row.publication_date ? new Date(row.publication_date) : undefined,
    notes: row.notes || undefined,
    acknowledgementRequired: row.acknowledgement_required ?? false,
    tags: row.tags || [],
    attachments: row.attachments || [],
    acknowledgementTracker: normalizeMemoTracker(row.acknowledgement_tracker),
    acknowledgementSignatures: normalizeMemoSignatures(row.acknowledgement_signatures),
    status: row.status || 'Draft',
});

const HRDashboard: React.FC<{ personalServiceAction?: React.ReactNode }> = ({ personalServiceAction }) => {
    const punchActions = usePhotoActions();
    const payPackageReadinessAction = usePayPackageReadinessAction();
    const { user } = useAuth();
    const removalAction = useEvaluationRemovalAction();
    const { isUserEligibleEvaluator, getCoeAccess } = usePermissions(); // Added hook
    const isHR = user && [Role.Admin, Role.HRManager, Role.HRStaff].includes(user.role);
    
    const [assignments, setAssignments] = useState<AssetAssignment[]>([]);
    const [useSupabaseAssignments, setUseSupabaseAssignments] = useState(false);
    const [checklists, setChecklists] = useState<OnboardingChecklist[]>([]);
    const [templates, setTemplates] = useState<OnboardingChecklistTemplate[]>([]);
    const [coeRequests, setCoeRequests] = useState<COERequest[]>([]);
    const [coeTemplates, setCoeTemplates] = useState<COETemplate[]>([]);
    const [benefitRequests, setBenefitRequests] = useState<BenefitRequest[]>([]);
    const [incidentReports, setIncidentReports] = useState<IncidentReport[]>([]);
    const [evaluationSubmissions, setEvaluationSubmissions] = useState<EvaluationSubmission[]>([]);
    const [assignedTickets, setAssignedTickets] = useState<Array<{ id: string; status: TicketStatus; category: string; priority: string; assignedAt?: Date; createdAt?: Date; requesterName?: string }>>([]);
    const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
    const [useSupabaseEvaluations, setUseSupabaseEvaluations] = useState(false);
    const [useSupabaseEvaluationSubmissions, setUseSupabaseEvaluationSubmissions] = useState(false);
    const [pans, setPans] = useState<PAN[]>([]);
    const [panApproverId, setPanApproverId] = useState<string | null>(null);
    const [memos, setMemos] = useState<Memo[]>([]);
    const [selectedMemo, setSelectedMemo] = useState<Memo | null>(null);
    const [isMemoViewOpen, setIsMemoViewOpen] = useState(false);
    const [memoUpdateKey, setMemoUpdateKey] = useState(0);
    const [resolvedUserId, setResolvedUserId] = useState<string | null>(null);
    // legacyUserId resolved via Supabase panApproverId lookup above
    const legacyUserId = panApproverId;
    const employeeProfileId = useMemo(() => panApproverId || user?.id || null, [panApproverId, user?.id]);

    const location = useLocation();
    const navigate = useNavigate();
    const [isManpowerModalOpen, setIsManpowerModalOpen] = useState(false);
    const [isRequestCOEModalOpen, setIsRequestCOEModalOpen] = useState(false);
    
    // COE Processing State
    const [coeToPrint, setCoeToPrint] = useState<COEDocumentData | null>(null);
    const [coeToReview, setCoeToReview] = useState<COERequest | null>(null);
    const [coeToReject, setCoeToReject] = useState<COERequest | null>(null);
    const [isRejectModalOpen, setIsRejectModalOpen] = useState(false);
    const [coeToReturn, setCoeToReturn] = useState<COERequest | null>(null);
    const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
    const [isLoadingCoe, setIsLoadingCoe] = useState(false);
    const [pendingOtApprovals, setPendingOtApprovals] = useState<OTRequest[]>([]);
    const [pendingLeaveApprovals, setPendingLeaveApprovals] = useState<LeaveRequest[]>([]);
    const [pendingWfhApprovals, setPendingWfhApprovals] = useState<WFHRequest[]>([]);
    const [pendingManpowerApprovals, setPendingManpowerApprovals] = useState<ManpowerRequest[]>([]);
    const [missingPayrollIds, setMissingPayrollIds] = useState<Array<{employeeId:string;employeeName:string;missing:string[]}>>([]);
    const [leaveTypes, setLeaveTypes] = useState<{ id: string; name: string }[]>([]);
    useEffect(() => {
        if (user?.role !== Role.HRManager && user?.role !== Role.Admin) { setMissingPayrollIds([]); return; }
        let active = true;
        const load = async () => {
            const {data,error} = await supabase.rpc('get_payroll_missing_government_ids');
            if (active && !error) setMissingPayrollIds(Array.isArray(data) ? data : []);
        };
        void load();
        window.addEventListener('focus', load);
        return () => { active = false; window.removeEventListener('focus', load); };
    }, [user?.role]);
    // Team approval modal state is now handled by the global ApprovalWidget

    useEffect(() => {
        if (location.state?.openManpowerModal) {
            setIsManpowerModalOpen(true);
            navigate(location.pathname, { replace: true, state: {} });
        }
        if (location.state?.openRequestCOE) {
            setIsRequestCOEModalOpen(true);
            navigate(location.pathname, { replace: true, state: {} });
        }
    }, [location.state, navigate]);

    // OT approvals handled at team/manager level (Manager dashboard), not HR/global.

    useEffect(() => {
        let active = true;
        const loadPanApproverId = async () => {
            if (!user) {
                if (active) setPanApproverId(null);
                return;
            }
            let resolvedId: string | null = null;
            if (user.authUserId) {
                const { data } = await supabase
                    .from('hris_users')
                    .select('id')
                    .eq('auth_user_id', user.authUserId)
                    .maybeSingle();
                resolvedId = data?.id ?? null;
            }
            if (!resolvedId && user.email) {
                const { data } = await supabase
                    .from('hris_users')
                    .select('id')
                    .eq('email', user.email)
                    .maybeSingle();
                resolvedId = data?.id ?? null;
            }
            if (active) setPanApproverId(resolvedId || user.id || null);
        };
        loadPanApproverId();
        return () => {
            active = false;
        };
    }, [user]);

    useEffect(() => {
        if (!user?.id) {
            setPendingOtApprovals([]);
            return;
        }
        let active = true;
        const loadOtApprovals = async () => {
            try {
                const assignedRows = await fetchMyPendingTimeApprovalAssignments(user.id);
                const assignedOtIds = (assignedRows || [])
                    .filter((row: any) => row.request_type === 'overtime')
                    .map((row: any) => row.request_id)
                    .filter(Boolean);
                if (assignedOtIds.length === 0) {
                    if (active) setPendingOtApprovals([]);
                    return;
                }
                let query = supabase
                    .from('ot_requests')
                    .select('id, employee_id, employee_name, date, start_time, end_time, reason, status, submitted_at, approved_hours, manager_note, history_log, attachment_url')
                    .order('submitted_at', { ascending: false });
                query = query.in('id', assignedOtIds);

                const { data, error } = await query;
                if (error) throw error;
                if (!active) return;
                setPendingOtApprovals(
                    (data || []).map((row: any) => ({
                        id: row.id,
                        employeeId: row.employee_id,
                        employeeName: row.employee_name,
                        date: row.date ? new Date(row.date) : new Date(),
                        startTime: row.start_time,
                        endTime: row.end_time,
                        reason: row.reason,
                        status: row.status as OTStatus,
                        submittedAt: row.submitted_at ? new Date(row.submitted_at) : undefined,
                        approvedHours: row.approved_hours ?? undefined,
                        managerNote: row.manager_note ?? undefined,
                        historyLog: row.history_log || [],
                        attachmentUrl: row.attachment_url ?? undefined,
                    }))
                );
            } catch (err) {
                console.error('Failed to load OT approvals', err);
                if (active) setPendingOtApprovals([]);
            }
        };
        loadOtApprovals();
        const interval = setInterval(() => {
            if (document.visibilityState === 'visible') void loadOtApprovals();
        }, 20000);
        return () => {
            active = false;
            clearInterval(interval);
        };
    }, [user?.id]);

    // Fetch leave types for the LeaveRequestModal
    useEffect(() => {
        const loadLeaveTypes = async () => {
            const { data, error } = await supabase
                .from('leave_types')
                .select('id, name')
                .order('name');
            if (!error && data) {
                setLeaveTypes(data.map((row: any) => ({ id: row.id, name: row.name })));
            }
        };
        loadLeaveTypes();
    }, []);

    // Fetch ALL pending Leave, WFH, and Manpower approvals (HR sees all employees)
    useEffect(() => {
        if (!isHR) {
            setPendingLeaveApprovals([]);
            setPendingWfhApprovals([]);
            setPendingManpowerApprovals([]);
            return;
        }
        let active = true;
        const loadTeamApprovals = async () => {
            const normalizeLeaveStatus = (status: string | null | undefined): LeaveRequestStatus => {
                const key = (status || '').toString().trim().toLowerCase();
                switch (key) {
                    case 'approved': return LeaveRequestStatus.Approved;
                    case 'rejected': return LeaveRequestStatus.Rejected;
                    case 'cancelled': case 'canceled': return LeaveRequestStatus.Cancelled;
                    case 'draft': return LeaveRequestStatus.Draft;
                    default: return LeaveRequestStatus.Pending;
                }
            };

            const emptyResult = { data: [], error: null };
            const [leaveRes, wfhRes, manpowerRes] = await Promise.all([
                Promise.resolve(emptyResult),
                Promise.resolve(emptyResult),
                supabase
                    .from('manpower_requests')
                    .select('id, business_unit_id, business_unit_name, department_id, requester_id, requester_name, date_needed, forecasted_pax, general_note, items, grand_total, status, created_at, approved_by, approved_at, rejection_reason, approval_stage, approval_issue, approval_history')
                    .eq('status', ManpowerRequestStatus.Pending)
                    .order('created_at', { ascending: false }),
            ]);

            if (!active) return;

            if (!leaveRes.error && leaveRes.data) {
                const mapped = leaveRes.data.map((row: any) => ({
                    id: row.id,
                    employeeId: row.employee_id,
                    employeeName: row.employee_name,
                    leaveTypeId: row.leave_type_id,
                    startDate: parseLocalCalendarDate(row.start_date),
                    endDate: parseLocalCalendarDate(row.end_date),
                    startTime: row.start_time || undefined,
                    endTime: row.end_time || undefined,
                    durationDays: Number(row.duration_days),
                    reason: row.reason,
                    status: normalizeLeaveStatus(row.status),
                    historyLog: row.history_log || [],
                    attachmentUrl: row.attachment_url || undefined,
                    approverId: row.approver_id || undefined,
                    businessUnitId: row.business_unit_id || undefined,
                    departmentId: row.department_id || undefined,
                }));
                setPendingLeaveApprovals(mapped.filter(r => r.status === LeaveRequestStatus.Pending));
            } else {
                setPendingLeaveApprovals([]);
            }

            if (!wfhRes.error && wfhRes.data) {
                const mapped = wfhRes.data.map((row: any) => ({
                    id: row.id,
                    employeeId: row.employee_id,
                    employeeName: row.employee_name,
                    date: row.date ? new Date(row.date) : new Date(),
                    reason: row.reason,
                    status: row.status as WFHRequestStatus,
                    reportLink: row.report_link || undefined,
                    approvedBy: row.approved_by || undefined,
                    approvedAt: row.approved_at ? new Date(row.approved_at) : undefined,
                    rejectionReason: row.rejection_reason || undefined,
                    createdAt: row.created_at ? new Date(row.created_at) : new Date(),
                }));
                setPendingWfhApprovals(mapped.filter(r => r.status === WFHRequestStatus.PendingDeptHead || r.status === WFHRequestStatus.PendingBOD));
            } else {
                setPendingWfhApprovals([]);
            }

            if (!manpowerRes.error && manpowerRes.data) {
                setPendingManpowerApprovals(
                    manpowerRes.data.map((row: any) => ({
                        id: row.id,
                        businessUnitId: row.business_unit_id || '',
                        departmentId: row.department_id || undefined,
                        businessUnitName: row.business_unit_name || 'Unknown BU',
                        requestedBy: row.requester_id,
                        requesterName: row.requester_name,
                        date: row.date_needed ? new Date(row.date_needed) : new Date(),
                        forecastedPax: row.forecasted_pax || 0,
                        generalNote: row.general_note || '',
                        items: Array.isArray(row.items) ? row.items : (row.items ? JSON.parse(row.items) : []),
                        grandTotal: row.grand_total || 0,
                        status: row.status as ManpowerRequestStatus,
                        approvalStage: row.approval_stage || undefined,
                        approvalIssue: row.approval_issue || undefined,
                        approvalTrail: Array.isArray(row.approval_history) ? row.approval_history : [],
                        createdAt: row.created_at ? new Date(row.created_at) : new Date(),
                        approvedBy: row.approved_by || undefined,
                        approvedAt: row.approved_at ? new Date(row.approved_at) : undefined,
                        rejectionReason: row.rejection_reason || undefined,
                    }))
                );
            } else {
                setPendingManpowerApprovals([]);
            }
        };

        loadTeamApprovals();
        return () => { active = false; };
    }, [isHR]);

    useEffect(() => {
        const loadPans = async () => {
            try {
                const { data, error } = await supabase
                    .from('pans')
                    .select('*')
                    .order('updated_at', { ascending: false });
                if (error) throw error;
                setPans((data || []).map(mapPanRow));
            } catch (err) {
                console.error('Failed to load PANs', err);
                // No mock fallback — pans remain empty on error
            }
        };
        loadPans();
    }, []);

    useEffect(() => {
        let active = true;
        const loadCoeData = async () => {
            setIsLoadingCoe(true);
            try {
                const [requests, templates] = await Promise.all([
                    fetchCoeRequests(),
                    fetchActiveCoeTemplates()
                ]);
                if (!active) return;
                setCoeRequests(requests);
                setCoeTemplates(templates);
            } catch (error: any) {
                console.error('Failed to load COE data', error);
                if (active) console.warn(error?.message || 'Failed to load COE data.');
            } finally {
                if (active) setIsLoadingCoe(false);
            }
        };
        void loadCoeData();
        const interval = setInterval(() => {
            if (document.visibilityState === 'visible') void loadCoeData();
        }, 15000);
        return () => {
            active = false;
            clearInterval(interval);
        };
    }, []);

    useEffect(() => {
        if (!employeeProfileId) return;
        let active = true;
        const loadAssignments = async () => {
            try {
                const { data, error } = await supabase
                    .from('asset_assignments')
                    .select('id, asset_id, employee_id, condition_on_assign, is_acknowledged, date_assigned, date_returned, acknowledged_at, signed_document_url')
                    .eq('employee_id', employeeProfileId)
                    .order('date_assigned', { ascending: false });
                if (error) throw error;
                if (!active) return;
                const mapped =
                    (data || []).map((row: any) => ({
                        id: row.id,
                        assetId: row.asset_id,
                        employeeId: row.employee_id,
                        conditionOnAssign: row.condition_on_assign || '',
                        isAcknowledged: !!row.is_acknowledged,
                        dateAssigned: row.date_assigned ? new Date(row.date_assigned) : new Date(),
                        dateReturned: row.date_returned ? new Date(row.date_returned) : undefined,
                        acknowledgedAt: row.acknowledged_at ? new Date(row.acknowledged_at) : undefined,
                        signedDocumentUrl: row.signed_document_url || undefined,
                    })) || [];
                setAssignments(mapped);
                setUseSupabaseAssignments(true);
            } catch (err) {
                console.error('Failed to load asset assignments for HR dashboard', err);
            }
        };
        loadAssignments();
        return () => {
            active = false;
        };
    }, [employeeProfileId]);

    useEffect(() => {
        const profileId = employeeProfileId || user?.id;
        if (!profileId) {
            setAssignedTickets([]);
            return;
        }
        let isMounted = true;
        const loadAssignedTickets = async () => {
            const { data, error } = await supabase
                .from('tickets')
                .select('id, status, category, priority, assigned_at, created_at, requester_name')
                .eq('assigned_to_id', profileId)
                .in('status', [TicketStatus.Assigned, TicketStatus.InProgress, TicketStatus.PendingResolution])
                .order('assigned_at', { ascending: false });
            if (!isMounted) return;
            if (error || !data) {
                setAssignedTickets([]);
                return;
            }
            setAssignedTickets(data.map((row: any) => ({
                id: row.id,
                status: row.status as TicketStatus,
                category: row.category,
                priority: row.priority,
                assignedAt: row.assigned_at ? new Date(row.assigned_at) : undefined,
                createdAt: row.created_at ? new Date(row.created_at) : undefined,
                requesterName: row.requester_name || undefined,
            })));
        };
        loadAssignedTickets();
        const interval = setInterval(() => {
            if (document.visibilityState === 'visible') void loadAssignedTickets();
        }, 20000);
        return () => {
            isMounted = false;
            clearInterval(interval);
        };
    }, [employeeProfileId, user?.id]);

    useEffect(() => {
        if (!user) return;
        let active = true;
        const loadMemos = async () => {
            try {
                const { data, error } = await supabase
                    .from('memos')
                    .select('*')
                    .order('effective_date', { ascending: false });
                if (!active) return;
                if (error) throw error;
                setMemos((data || []).map(mapMemoRow));
            } catch (err) {
                console.error('Failed to load memos', err);
            }
        };
        loadMemos();
        return () => {
            active = false;
        };
    }, [user?.id, memoUpdateKey]);

    useEffect(() => {
        let active = true;
        const loadEvaluations = async () => {
            try {
                const [{ data: evalRows, error: evalErr }, { data: evalers, error: evalerErr }] = await Promise.all([
                    supabase.from('evaluations').select('*').order('created_at', { ascending: false }),
                    supabase.from('evaluation_evaluators').select('*'),
                ]);
                if (evalErr) throw evalErr;
                if (evalerErr) throw evalerErr;

                const evalerMap = new Map<string, any[]>();
                (evalers || []).forEach((row: any) => {
                    if (!evalerMap.has(row.evaluation_id)) evalerMap.set(row.evaluation_id, []);
                    evalerMap.get(row.evaluation_id)!.push(row);
                });

                    const mappedEvaluations: Evaluation[] =
                        (evalRows || []).map((e: any) => {
                            const rows = evalerMap.get(e.id) || [];
                            const evaluators = rows.map((row: any, index: number) => {
                                const normalizedType = String(row.type || '').toLowerCase();
                                return {
                                    id: row.id || `${e.id}-${row.user_id || 'group'}-${index}`,
                                type: normalizedType === 'group' ? EvaluatorType.Group : EvaluatorType.Individual,
                                weight: row.weight || 0,
                                userId: row.user_id || undefined,
                                groupFilter: row.business_unit_id || row.department_id ? {
                                    businessUnitId: row.business_unit_id || undefined,
                                    departmentId: row.department_id || undefined,
                                } : undefined,
                                isAnonymous: !!row.is_anonymous,
                                excludeSubject: row.exclude_subject ?? true,
                            };
                        });
                        const updatedAt = e.updated_at
                            ? new Date(e.updated_at)
                            : (e.last_modified_at ? new Date(e.last_modified_at) : undefined);
                        return {
                            id: e.id,
                            name: e.name,
                            timelineId: e.timeline_id || '',
                            targetBusinessUnitIds: e.target_business_unit_ids || [],
                            targetEmployeeIds: e.target_employee_ids || [],
                            questionSetIds: e.question_set_ids || [],
                            evaluators,
                            status: e.status || 'InProgress',
                            createdAt: e.created_at ? new Date(e.created_at) : new Date(),
                            updatedAt,
                            dueDate: e.due_date ? new Date(e.due_date) : undefined,
                            isEmployeeVisible: !!e.is_employee_visible,
                            acknowledgedBy: e.acknowledged_by || [],
                        } as Evaluation;
                    }) || [];

                if (!active) return;
                setEvaluations(mappedEvaluations);
                setUseSupabaseEvaluations(true);
            } catch (err) {
                console.error('Failed to load evaluations for HR dashboard', err);
            }
        };
        loadEvaluations();
        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        if (!employeeProfileId) return;
        let active = true;
        const loadSubmissions = async () => {
            try {
                const { data, error } = await supabase
                    .from('evaluation_submissions')
                    .select('*')
                    .eq('rater_id', employeeProfileId);
                if (error) throw error;
                if (!active) return;
                const mapped =
                    (data || []).map((row: any) => ({
                        id: row.id,
                        evaluationId: row.evaluation_id,
                        subjectEmployeeId: row.subject_employee_id,
                        raterId: row.rater_id,
                        raterGroup: row.rater_group,
                        scores: row.scores || [],
                        submittedAt: row.submitted_at ? new Date(row.submitted_at) : new Date(),
                    })) || [];
                setEvaluationSubmissions(mapped);
                setUseSupabaseEvaluationSubmissions(true);
            } catch (err) {
                console.error('Failed to load evaluation submissions for HR dashboard', err);
            }
        };
        loadSubmissions();
        return () => {
            active = false;
        };
    }, [employeeProfileId]);

    // Polling interval removed: all state is populated from Supabase useEffects above

    // These lists will be populated by dedicated Supabase fetches in a future phase;
    // returning empty arrays removes the mock dependency without breaking the UI.
    const pendingHrRequisitions: JobRequisition[] = [];
    const pendingResignations: Resignation[] = [];
    const pendingProfileChanges: string[] = [];
    const pendingUserRegistrations: User[] = [];
    
    const coeAccess = getCoeAccess();
    const scopedCOE = useMemo(() => coeAccess.filterRequests(coeRequests), [coeRequests, coeAccess]);
    const pendingCOE = useMemo(() => {
        return scopedCOE.filter(r => isPendingCoeRequestStatus(r.status));
    }, [scopedCOE]);

    const pendingBenefitRequests = useMemo(() => {
        return benefitRequests.filter(r => r.status === BenefitRequestStatus.PendingHR);
    }, [benefitRequests]);

    const handleCloseManpowerModal = () => {
        setIsManpowerModalOpen(false);
        navigate('/payroll/manpower-planning');
    };

    const handleSaveManpowerRequest = (request: ManpowerRequest) => {
        // Request is persisted via the service; no local mock array mutation needed
        if (user) {
            logActivity(user, 'CREATE', 'ManpowerRequest', request.id, `Created On-Call Request for ${request.date}`);
        }
        alert("Request submitted for approval.");
        handleCloseManpowerModal();
    };
    
    const handleSaveCOERequest = async (request: Partial<COERequest>) => {
        if (!user) {
            alert('You must be signed in to submit a request.');
            return;
        }
        try {
            const saved = await createCoeRequest(request, user);
            setCoeRequests(prev => [saved, ...prev]);
            logActivity(user, 'CREATE', 'COERequest', saved.id, `Requested COE for ${saved.purpose}`);
            alert("Certificate of Employment request submitted.");
        } catch (error: any) {
            alert(error?.message || 'Failed to submit COE request.');
        } finally {
            setIsRequestCOEModalOpen(false);
        }
    };

    // --- COE Approval Logic ---
    const handleApproveCOE = (request: COERequest) => {
        if (!user) return;
        if (!coeAccess.canActOn(request)) {
            alert('You do not have permission to approve this request.');
            return;
        }
        setCoeToReview(request);
    };

    const handleCOEApproved = (documentData: COEDocumentData) => {
        setCoeRequests(prev => prev.map(item => item.id === documentData.request.id ? documentData.request : item));
        if (user) {
            logActivity(user, 'APPROVE', 'COERequest', documentData.request.id, `Approved and sent COE request for ${documentData.request.employeeName}`);
        }
        setCoeToReview(null);
        setCoeToPrint(documentData);
    };

    const handleRejectCOE = (request: COERequest) => {
        if (!coeAccess.canActOn(request)) {
            alert('You do not have permission to reject this request.');
            return;
        }
        setCoeToReject(request);
        setIsRejectModalOpen(true);
    };

    const confirmRejectCOE = async (reason: string) => {
        if (!user || !coeToReject) return;
        
        try {
            const updated = await rejectCoeRequest(coeToReject.id, user.id, reason);
            setCoeRequests(prev => prev.map(r => r.id === updated.id ? updated : r));

            logActivity(user, 'REJECT', 'COERequest', coeToReject.id, `Rejected COE request. Reason: ${reason}`);
        } catch (error: any) {
            alert(error?.message || 'Failed to reject COE request.');
        }
        
        setIsRejectModalOpen(false);
        setCoeToReject(null);
    };

    const handleReturnCOE = (request: COERequest) => {
        if (!coeAccess.canReturnOn(request)) {
            alert('You do not have permission to return this request.');
            return;
        }
        setCoeToReturn(request);
        setIsReturnModalOpen(true);
    };

    const confirmReturnCOE = async (reason: string) => {
        if (!user || !coeToReturn) return;

        try {
            const updated = await returnCoeRequest(coeToReturn.id, user.id, reason);
            setCoeRequests(prev => prev.map(r => r.id === updated.id ? updated : r));
            logActivity(user, 'UPDATE', 'COERequest', coeToReturn.id, `Returned COE request for revision. Reason: ${reason}`);
        } catch (error: any) {
            alert(error?.message || 'Failed to return COE request.');
        }

        setIsReturnModalOpen(false);
        setCoeToReturn(null);
    };

    // Team approval handlers are now in the global ApprovalWidget

    const handleViewMemo = (memo: Memo) => {
        setSelectedMemo(memo);
        setIsMemoViewOpen(true);
    };

    const handleAcknowledgeMemo = async (memoId: string, signatureDataUrl: string) => {
        if (!user) return;
        const memo = memos.find(m => m.id === memoId);
        if (!memo) return;
        const tracker = (memo.acknowledgementTracker || [])
            .map(entry => (typeof entry === 'string' ? entry : (entry as MemoAcknowledgement).userId))
            .filter(Boolean);
        if (tracker.includes(user.id)) return;

        const newTracker = [...tracker, user.id];
        const newSignatures = [
            ...(memo.acknowledgementSignatures || []),
            { userId: user.id, signatureDataUrl, acknowledgedAt: new Date() },
        ];

        try {
            const { error } = await supabase
                .from('memos')
                .update({
                    acknowledgement_tracker: newTracker,
                    acknowledgement_signatures: newSignatures.map(sig => ({
                        userId: sig.userId,
                        signatureDataUrl: sig.signatureDataUrl,
                        acknowledgedAt: sig.acknowledgedAt ? new Date(sig.acknowledgedAt).toISOString() : undefined,
                    })),
                })
                .eq('id', memoId);
            if (error) throw error;

            setMemos(prev =>
                prev.map(m =>
                    m.id === memoId
                        ? {
                              ...m,
                              acknowledgementTracker: newTracker,
                              acknowledgementSignatures: newSignatures,
                          }
                        : m
                )
            );
            setSelectedMemo(prev =>
                prev && prev.id === memoId
                    ? {
                          ...prev,
                          acknowledgementTracker: newTracker,
                          acknowledgementSignatures: newSignatures,
                      }
                    : prev
            );
            setMemoUpdateKey(prev => prev + 1);
        } catch (err) {
            console.error('Failed to acknowledge memo', err);
            alert('Failed to acknowledge the memo. Please try again.');
        }
    };


    useEffect(() => {
        const resolveUserId = async () => {
            if (!user?.email) {
                setResolvedUserId(user?.id || null);
                return;
            }
            try {
                const { data } = await supabase
                    .from('hris_users')
                    .select('id')
                    .eq('email', user.email)
                    .maybeSingle();
                setResolvedUserId(data?.id || user.id);
            } catch {
                setResolvedUserId(user.id);
            }
        };
        resolveUserId();
    }, [user]);

    const actionItems = useMemo(() => {
        if (!user) return [];

        const allItems: any[] = [];
        const iconProps = { className: "h-6 w-6 text-white" };
        const notificationUserIds = new Set([user.id, user.authUserId, panApproverId, legacyUserId, resolvedUserId].filter(Boolean));

        // Retrieve ALL active checklists (Onboarding/Offboarding) assigned to the user
        // Use state variable 'checklists' instead of mock directly for reactivity
        const myChecklists = checklists.filter(c => c.employeeId === user.id && c.status === 'InProgress');
        
        myChecklists.forEach(checklist => {
            const template = templates.find(t => t.id === checklist.templateId);
            const templateType = template?.templateType || 'Onboarding';
            const taskLabel = templateType === 'Offboarding' ? 'Offboarding Task' : 'Onboarding Task';
            
            // Find the first pending task to show as the "Next Step"
            const pendingTasks = checklist.tasks
                .filter(t => t.status === OnboardingTaskStatus.Pending)
                .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime()); // Sort by due date

            if (pendingTasks.length > 0) {
                const nextTask = pendingTasks[0];
                allItems.push({
                    id: `checklist-task-${nextTask.id}`,
                    icon: <ClipboardCheckIcon {...iconProps} />,
                    title: `${taskLabel}: ${template?.name || 'Checklist'}`,
                    subtitle: `Pending Task: "${nextTask.name}"`,
                    date: new Date(nextTask.dueDate).toLocaleDateString(),
                    sortDate: nextTask.dueDate,
                    link: `/employees/onboarding/task/${nextTask.id}`,
                    colorClass: templateType === 'Offboarding' ? 'bg-orange-500' : 'bg-cyan-500',
                    priority: 1
                });
            }
        });

        const hasAcknowledgedMemo = (memo: Memo) => {
            const tracker = memo.acknowledgementTracker || [];
            const tracked = tracker.some(entry => {
                if (typeof entry === 'string') return entry === user.id;
                if (entry && typeof entry === 'object') return (entry as MemoAcknowledgement).userId === user.id;
                return false;
            });
            if (tracked) return true;
            return (memo.acknowledgementSignatures || []).some(sig => sig.userId === user.id);
        };

        const isMemoTargeted = (memo: Memo) => {
            const buTargets = memo.targetBusinessUnits || [];
            const deptTargets = memo.targetDepartments || [];
            const employeeTargets = memo.targetEmployeeIds || [];
            const buOk = buTargets.length === 0 || buTargets.includes('All') || (user.businessUnit && buTargets.includes(user.businessUnit));
            const deptOk = deptTargets.length === 0 || deptTargets.includes('All') || (user.department && deptTargets.includes(user.department));
            const employeeOk = employeeTargets.length === 0 || employeeTargets.includes(user.id) || (!!employeeProfileId && employeeTargets.includes(employeeProfileId));
            return buOk && deptOk && employeeOk;
        };

        const pendingMemos = memos.filter(
            memo =>
                memo.status === 'Published' &&
                memo.acknowledgementRequired &&
                isMemoTargeted(memo) &&
                !hasAcknowledgedMemo(memo)
        );

        pendingMemos.forEach(memo => {
            allItems.push({
                id: `memo-ack-${memo.id}`,
                icon: <DocumentTextIcon {...iconProps} />,
                title: "Memo Acknowledgement Required",
                subtitle: memo.title,
                date: new Date(memo.effectiveDate).toLocaleDateString(),
                sortDate: memo.effectiveDate || memo.updatedAt || memo.createdAt,
                link: '#',
                colorClass: 'bg-indigo-500',
                priority: 0,
                onClick: () => handleViewMemo(memo)
            });
        });

        // Pending Asset Acceptance for HR
        const pendingAssetAcceptance = assignments.filter(a => a.employeeId === (employeeProfileId || user.id) && !a.isAcknowledged && !a.dateReturned);
        pendingAssetAcceptance.forEach(assignment => {
            allItems.push({
                id: `asset-accept-${assignment.id}`,
                icon: <TagIcon {...iconProps} />,
                title: 'Pending Asset Acceptance',
                subtitle: `You have been assigned an asset that requires your acknowledgment.`,
                date: new Date(assignment.dateAssigned).toLocaleDateString(),
                sortDate: assignment.dateAssigned || assignment.updatedAt || assignment.createdAt,
                link: `/my-profile?acceptAssetAssignmentId=${assignment.id}`, 
                colorClass: 'bg-indigo-500',
                priority: 0 // High priority
            });
        });

        // Check for PANs needing acknowledgement (shows up regardless of role)
        const pendingPANsForAcknowledgement = pans.filter(p => p.employeeId === user.id && p.status === PANStatus.PendingEmployee);
        pendingPANsForAcknowledgement.forEach(pan => {
            const panSortDate = pan.updatedAt || pan.effectiveDate || pan.createdAt;
            allItems.push({
                id: `pan-ack-${pan.id}`,
                icon: <DocumentTextIcon {...iconProps} />,
                title: 'PAN for Acknowledgement',
                subtitle: `Action: ${getActionType(pan.actionTaken)}`,
                date: new Date(pan.effectiveDate).toLocaleDateString(),
                sortDate: panSortDate,
                link: '/employees/pan',
                colorClass: 'bg-purple-500',
                priority: 1
            });
        });

        const approverIds = new Set([user.id, panApproverId].filter(Boolean));
        const pendingPansForApproval = pans.filter(pan =>
            [PANStatus.PendingApproval, PANStatus.PendingEndorser, PANStatus.PendingRecommender].includes(pan.status) &&
            pan.routingSteps.some(step => approverIds.has(step.userId) && step.status === PANStepStatus.Pending)
        );
        pendingPansForApproval.forEach(pan => {
            const panSortDate = pan.updatedAt || pan.effectiveDate || pan.createdAt;
            allItems.push({
                id: `pan-approve-${pan.id}`,
                icon: <DocumentTextIcon {...iconProps} />,
                title: 'PAN for Approval',
                subtitle: `For ${pan.employeeName}, effective ${new Date(pan.effectiveDate).toLocaleDateString()}`,
                date: new Date(pan.effectiveDate).toLocaleDateString(),
                sortDate: panSortDate,
                link: '/employees/pan',
                colorClass: 'bg-purple-500',
                priority: 1
            });
        });
        
        // Disciplinary Cases assigned to me
        const myAssignedCases = incidentReports.filter(ir => 
            ir.assignedToId === user.id && 
            ir.status !== IRStatus.Closed && 
            ir.status !== IRStatus.NoAction && 
            ir.status !== IRStatus.Converted
        );
        
        myAssignedCases.forEach(ir => {
            let title = "Assigned Case Review";
            let colorClass = "bg-red-500";
            let subtitle = `${ir.category}: ${ir.involvedEmployeeNames.join(', ')}`;

            if (ir.pipelineStage === 'ir-review') {
                title = "New Incident Review";
                colorClass = "bg-red-500";
            } else if (ir.pipelineStage === 'nte-for-approval') {
                title = "NTE Review Required";
                colorClass = "bg-orange-500";
            } else if (ir.pipelineStage === 'hr-review-response') {
                title = "Review Employee Response";
                colorClass = "bg-purple-500";
            } else if (ir.pipelineStage === 'nte-sent') {
                title = "Awaiting NTE Response";
                colorClass = "bg-blue-500";
            }

             allItems.push({
                id: `case-action-${ir.id}`,
                icon: <ScaleIcon {...iconProps} />,
                title: title,
                subtitle: subtitle,
                date: new Date(ir.dateTime).toLocaleDateString(),
                sortDate: ir.dateTime || ir.updatedAt || ir.createdAt,
                link: '/feedback/cases', // Ideally link to specific case details
                colorClass: colorClass,
                priority: 0
            });
        });

        // HR Manager & Admin: Cases pending assignment
        if (user.role === Role.HRManager || user.role === Role.Admin) {
            const unassignedCases = incidentReports.filter(ir =>
                ir.status === IRStatus.Submitted &&
                ir.pipelineStage === 'ir-review' &&
                !ir.assignedToId 
            );

            unassignedCases.forEach(ir => {
                allItems.push({
                    id: `case-assign-${ir.id}`,
                    icon: <ScaleIcon {...iconProps} />,
                    title: "New Case - Needs Assignment",
                    subtitle: `${ir.category}: ${ir.involvedEmployeeNames.join(', ')}`,
                    date: new Date(ir.dateTime).toLocaleDateString(),
                    sortDate: ir.dateTime || ir.updatedAt || ir.createdAt,
                    link: '/feedback/cases', 
                    colorClass: "bg-red-500",
                    priority: 0
                });
            });
        }

        // Pending OT Approvals
        pendingOtApprovals.forEach(req => {
            const sortDate = req.submittedAt || req.date;
            allItems.push({
                id: `ot-approve-${req.id}`,
                icon: <ClipboardCheckIcon {...iconProps} />,
                title: "Overtime Request",
                subtitle: `From ${req.employeeName} for ${new Date(req.date).toLocaleDateString()}`,
                date: new Date(sortDate).toLocaleDateString(),
                sortDate: sortDate,
                link: '/payroll/overtime-requests',
                colorClass: "bg-blue-500",
                priority: 1
            });
        });

        // Pending Leave Approvals
        pendingLeaveApprovals.forEach(req => {
            const sortDate = req.startDate;
            allItems.push({
                id: `leave-approve-${req.id}`,
                icon: <ClipboardCheckIcon {...iconProps} />,
                title: "Leave Request",
                subtitle: `From ${req.employeeName} for ${new Date(req.startDate).toLocaleDateString()}`,
                date: new Date(sortDate).toLocaleDateString(),
                sortDate: sortDate,
                link: '/payroll/leave',
                colorClass: "bg-blue-500",
                priority: 1
            });
        });

        // Pending WFH Approvals
        pendingWfhApprovals.forEach(req => {
            const sortDate = req.date;
            allItems.push({
                id: `wfh-approve-${req.id}`,
                icon: <ClipboardCheckIcon {...iconProps} />,
                title: "WFH Request",
                subtitle: `From ${req.employeeName} for ${new Date(req.date).toLocaleDateString()}`,
                date: new Date(sortDate).toLocaleDateString(),
                sortDate: sortDate,
                link: '/payroll/wfh',
                colorClass: "bg-blue-500",
                priority: 1
            });
        });

        // Pending Manpower Approvals
        pendingManpowerApprovals.forEach(req => {
            const sortDate = req.createdAt || req.dateNeeded;
            allItems.push({
                id: `manpower-approve-${req.id}`,
                icon: <ClipboardCheckIcon {...iconProps} />,
                title: "Manpower Request",
                subtitle: `From ${req.requesterName} (Needed: ${new Date(req.date).toLocaleDateString()})`,
                date: new Date(sortDate).toLocaleDateString(),
                sortDate: sortDate,
                link: `/payroll/manpower-planning?requestId=${encodeURIComponent(req.id)}`,
                colorClass: "bg-blue-500",
                priority: 1
            });
        });

        const getNotificationDetails = (notification: Notification) => {
            switch(notification.type) {
                case NotificationType.ResignationSubmitted:
                    return {
                        icon: <UserMinusIcon {...iconProps} />,
                        title: "Resignation Submitted",
                        colorClass: "bg-orange-500"
                    };
                case NotificationType.TICKET_ASSIGNED_TO_YOU:
                    return {
                        icon: <TicketIcon {...iconProps} />,
                        title: "New Ticket Assigned",
                        colorClass: 'bg-cyan-500'
                    };
                case NotificationType.TICKET_UPDATE_REQUESTER:
                    return {
                        icon: <TicketIcon {...iconProps} />,
                        title: "Ticket Update",
                        colorClass: 'bg-cyan-500'
                    };
                case NotificationType.CASE_ASSIGNED:
                    return {
                        icon: <ScaleIcon {...iconProps} />,
                        title: "Case Assigned",
                        colorClass: 'bg-rose-500'
                    };
                case NotificationType.NTE_RESPONSE_SUBMITTED:
                    return {
                        icon: <ClipboardCheckIcon className="h-5 w-5" />,
                        title: "NTE Response",
                        colorClass: 'bg-red-500'
                    };
                case NotificationType.BENEFIT_REQUEST_SUBMITTED:
                    return {
                        icon: <GiftIcon {...iconProps} />,
                        title: "Benefit Approval Required",
                        colorClass: "bg-emerald-500"
                    };
                case NotificationType.ASSET_ASSIGNED:
                     // We handle this explicitly above as an Action Item, but we can also show it as a notification
                     if (allItems.some((i: any) => i.id === `asset-accept-${notification.relatedEntityId}`)) return null;
                    return { 
                        icon: <TagIcon {...iconProps} />, 
                        title: "Asset Assigned", 
                        colorClass: "bg-indigo-500" 
                    };
                case NotificationType.LEAVE_REQUEST:
                    return { 
                        icon: <SunIcon {...iconProps} />, 
                        title: "Leave Request", 
                        colorClass: "bg-yellow-500" 
                    };
                case NotificationType.LEAVE_DECISION:
                    return { 
                        icon: <SunIcon {...iconProps} />, 
                        title: "Leave Update", 
                        colorClass: "bg-blue-500" 
                    };
                case NotificationType.PAN_UPDATE:
                    return {
                        icon: <DocumentTextIcon {...iconProps} />,
                        title: "PAN Approved",
                        colorClass: "bg-green-500"
                    };
                case NotificationType.PAN_APPROVAL_REQUEST:
                    return {
                        icon: <DocumentTextIcon {...iconProps} />,
                        title: "PAN Approval Required",
                        colorClass: "bg-amber-500"
                    };
                case NotificationType.ONBOARDING_ASSIGNED:
                    return {
                        icon: <ClipboardCheckIcon {...iconProps} />,
                        title: "Onboarding Assigned",
                        colorClass: "bg-cyan-500"
                    };
                case NotificationType.OFFBOARDING_ASSIGNED:
                    return {
                        icon: <ClipboardCheckIcon {...iconProps} />,
                        title: "Offboarding Assigned",
                        colorClass: "bg-orange-500"
                    };
                case NotificationType.EVALUATION_ASSIGNED:
                    return {
                        icon: <AcademicCapIcon {...iconProps} />,
                        title: notification.title || "Evaluation Assigned",
                        colorClass: "bg-teal-500"
                    };
                case NotificationType.PULSE_SURVEY_REMINDER:
                    return {
                        icon: <ClipboardCheckIcon {...iconProps} />,
                        title: notification.title || "Pulse Survey Reminder",
                        colorClass: "bg-blue-500"
                    };
                case NotificationType.PROFILE_CHANGE_APPROVED:
                    return {
                        icon: <UserCircleIcon {...iconProps} />,
                        title: notification.title || "Profile Update Approved",
                        colorClass: "bg-green-500"
                    };
                case NotificationType.CONTRACT_SIGNATURE_REQUEST:
                    return {
                        icon: <PencilSquareIcon {...iconProps} />,
                        title: "Contract Signature Required",
                        colorClass: "bg-orange-500"
                    };
                case NotificationType.CONTRACT_APPROVAL_REQUEST:
                    return {
                        icon: <PencilSquareIcon {...iconProps} />,
                        title: "Contract Approval Required",
                        colorClass: "bg-pink-500"
                    };
                case NotificationType.MANPOWER_REQUEST_SUBMITTED:
                    return {
                        icon: <UserGroupIcon {...iconProps} />,
                        title: "On-Call Request Approval",
                        colorClass: "bg-pink-500"
                    };
                case NotificationType.MANPOWER_REQUEST_APPROVED:
                    return {
                        icon: <UserGroupIcon {...iconProps} />,
                        title: "On-Call Approved",
                        colorClass: "bg-green-500"
                    };
                case NotificationType.MANPOWER_REQUEST_REJECTED:
                    return {
                        icon: <UserGroupIcon {...iconProps} />,
                        title: "On-Call Rejected",
                        colorClass: "bg-red-500"
                    };
                default:
                     return {
                        icon: <DocumentTextIcon {...iconProps} />,
                        title: notification.type.replace(/_/g, ' '),
                        colorClass: "bg-gray-500"
                    };
            }
        }
        
        const notificationItems: any[] = [];
        
        allItems.push(...notificationItems);
        
        if (isHR) {
            if (user?.role === Role.HRManager || user?.role === Role.Admin) {
                missingPayrollIds.forEach(row => allItems.push({
                    id: 'payroll-government-ids-' + row.employeeId,
                    icon: <ClipboardCheckIcon {...iconProps} />,
                    title: 'Update government IDs for payroll',
                    subtitle: row.employeeName + ' · ' + row.missing.join(', ') + '. Enter verified numbers in the employee profile before remittance.',
                    date: 'Payroll follow-up',
                    sortDate: new Date(),
                    link: '/employees/view/' + row.employeeId,
                    colorClass: 'bg-amber-500',
                    priority: 1,
                }));
            }

            pendingBenefitRequests.forEach(req => {
                allItems.push({
                    id: `ben-hr-${req.id}`,
                    icon: <GiftIcon {...iconProps} />,
                    title: "Benefit Review",
                    subtitle: `${req.employeeName} - ${req.benefitTypeName}`,
                    date: new Date(req.submissionDate).toLocaleDateString(),
                    sortDate: req.submissionDate || req.updatedAt || req.createdAt,
                    link: '/employees/benefits?tab=approvals',
                    colorClass: 'bg-pink-500'
                });
            });

            pendingHrRequisitions.forEach(req => {
                allItems.push({
                    id: `req-hr-${req.id}`,
                    icon: <DocumentMagnifyingGlassIcon {...iconProps} />,
                    title: "Requisition for HR Approval",
                    subtitle: `${req.title} for ${req.headcount} position(s)`,
                    date: new Date(req.createdAt).toLocaleDateString(),
                    sortDate: req.updatedAt || req.createdAt,
                    link: '/recruitment/requisitions',
                    colorClass: 'bg-purple-500'
                });
            });

            pendingResignations.forEach(res => {
                allItems.push({
                    id: `res-hr-${res.id}`,
                    icon: <UserMinusIcon {...iconProps} />,
                    title: "Resignation for Review",
                    subtitle: `From ${res.employeeName}, last day ${new Date(res.lastWorkingDay).toLocaleDateString()}`,
                    date: new Date(res.submissionDate).toLocaleDateString(),
                    sortDate: res.submissionDate,
                    link: '/employees/onboarding',
                    colorClass: 'bg-orange-500'
                });
            });

            const pendingDocs: any[] = [];
            pendingDocs.forEach(doc => {
                const employee: User | undefined = undefined;
                const docTitle = doc.documentType === 'Others' ? doc.customDocumentType : doc.documentType;
                allItems.push({
                    id: `doc-review-${doc.id}`,
                    icon: <DocumentPlusIcon {...iconProps} />,
                    title: "Document for Review",
                    subtitle: `${docTitle} from ${employee?.name || 'Unknown'}`,
                    date: new Date(doc.submittedAt).toLocaleDateString(),
                    sortDate: doc.submittedAt || doc.updatedAt || doc.createdAt,
                    link: '/employees/list?tab=review',
                    colorClass: 'bg-cyan-500'
                });
            });

            pendingProfileChanges.forEach(submissionId => {
                 const change: any = undefined;
                 const employeeName = 'Unknown';
                 
                 allItems.push({
                    id: `profile-review-${submissionId}`,
                    icon: <UserCircleIcon {...iconProps} />,
                    title: "Profile Change Request",
                    subtitle: `Review changes submitted by ${employeeName}`,
                    date: new Date(change?.timestamp || Date.now()).toLocaleDateString(),
                    sortDate: change?.timestamp || Date.now(),
                    link: '/employees/list?tab=review',
                    colorClass: 'bg-blue-500'
                 });
            });
            
            pendingUserRegistrations.forEach(userReg => {
                 allItems.push({
                    id: `user-reg-${userReg.id}`,
                    icon: <UserPlusIcon {...iconProps} />,
                    title: "New User Registration",
                    subtitle: `Approve account for ${userReg.name}`,
                    date: new Date(userReg.dateHired).toLocaleDateString(),
                    sortDate: userReg.dateHired,
                    link: '/employees/list?tab=review',
                    colorClass: 'bg-green-500'
                 });
            });
        }


        // UPDATED: Evaluation Logic using shared helper
        const evaluatorUser = { ...user, id: employeeProfileId || user.id };
        const mySubmissions = evaluationSubmissions.filter(sub => sub.raterId === (employeeProfileId || user.id));
        const evaluationsToPerform = (useSupabaseEvaluations ? evaluations : []).filter(e => e.status === 'InProgress');

        const evaluationItems = evaluationsToPerform.map(evaluation => {
            // Find who this user needs to evaluate for this evaluation cycle
            const eligibleTargets = evaluation.targetEmployeeIds.filter(targetId => 
                isUserEligibleEvaluator(evaluatorUser, evaluation, targetId)
            );

            // Count how many of these have already been submitted
            const submittedTargets = mySubmissions
                .filter(s => s.evaluationId === evaluation.id && eligibleTargets.includes(s.subjectEmployeeId))
                .map(s => s.subjectEmployeeId);
            
            const remainingCount = eligibleTargets.length - submittedTargets.length;

            if (remainingCount > 0) {
                const sortDate = evaluation.updatedAt || evaluation.dueDate || evaluation.createdAt;
                return {
                    id: `eval-perform-${evaluation.id}`,
                    icon: <AcademicCapIcon {...iconProps} />,
                    title: "Evaluation Pending",
                    subtitle: `You have ${remainingCount} submission(s) to complete for "${evaluation.name}".`,
                    date: new Date(sortDate).toLocaleDateString(),
                    sortDate,
                    link: `/evaluation/perform/${evaluation.id}`,
                    colorClass: 'bg-purple-500'
                };
            }
            return null;
        }).filter(Boolean);

        allItems.push(...evaluationItems);
        evaluationsToPerform
            .filter(evaluation => evaluation.targetEmployeeIds.includes(employeeProfileId || user.id))
            .forEach(evaluation => {
                const deadline = evaluation.dueDate || evaluation.createdAt;
                allItems.push({
                    id: `eval-subject-${evaluation.id}`,
                    icon: <AcademicCapIcon {...iconProps} />,
                    title: 'My Evaluation Pending',
                    subtitle: `"${evaluation.name}" is awaiting completion.`,
                    date: `Due: ${new Date(deadline).toLocaleDateString()}`,
                    sortDate: deadline,
                    link: '/evaluation/reviews',
                    colorClass: 'bg-indigo-500',
                });
            });

        assignedTickets.forEach(ticket => {
            const sortDate = ticket.assignedAt || ticket.createdAt;
            const statusLabel = ticket.status === TicketStatus.PendingResolution ? 'Ticket Resolution Pending' : 'Assigned Ticket';
            allItems.push({
                id: `ticket-assigned-${ticket.id}`,
                icon: <TicketIcon {...iconProps} />,
                title: statusLabel,
                subtitle: `${ticket.category} • ${ticket.priority}${ticket.requesterName ? ` • ${ticket.requesterName}` : ''}`,
                date: new Date(sortDate || new Date()).toLocaleDateString(),
                sortDate,
                link: `/helpdesk/tickets?ticketId=${ticket.id}`,
                colorClass: 'bg-cyan-500'
            });
        });

        const myTickets: any[] = [];

        myTickets.forEach(ticket => {
            allItems.push({
                id: `ticket-${ticket.id}`,
                icon: <TicketIcon {...iconProps} />,
                title: `Ticket Assigned: ${ticket.id}`,
                subtitle: `From ${ticket.requesterName}: ${ticket.description}`,
                date: new Date(ticket.createdAt).toLocaleDateString(),
                sortDate: ticket.updatedAt || ticket.createdAt,
                link: '/helpdesk/tickets',
                colorClass: 'bg-cyan-500'
            });
        });
        
        const parseDateValue = (value: any): Date | null => {
            if (!value) return null;
            if (value instanceof Date) {
                return Number.isNaN(value.getTime()) ? null : value;
            }
            if (typeof value === 'number') {
                const parsed = new Date(value);
                return Number.isNaN(parsed.getTime()) ? null : parsed;
            }
            if (typeof value === 'string') {
                const trimmed = value.trim();
                if (!trimmed || trimmed.toLowerCase() === 'invalid date') return null;
                const prefixMatch = trimmed.match(/^(Due|Deadline|Effective|Assigned|Date|On)\s*:\s*(.+)$/i);
                const raw = prefixMatch ? prefixMatch[2] : trimmed;
                const parsed = new Date(raw);
                return Number.isNaN(parsed.getTime()) ? null : parsed;
            }
            return null;
        };

        const normalizedItems = allItems.map(item => {
            const sortDate = parseDateValue(
                item.sortDate ??
                item.updatedAt ??
                item.lastModifiedAt ??
                item.modifiedAt ??
                item.updated_at ??
                item.last_modified_at ??
                item.createdAt ??
                item.insertedAt ??
                item.created_at ??
                item.inserted_at ??
                item.date
            );
            return { ...item, sortDate, date: sortDate ? sortDate.toLocaleString() : '—' };
        });

        return normalizedItems.filter(item => !isCentralizedApprovalActionItem(item)).sort((a, b) => {
            const aTime = a.sortDate ? a.sortDate.getTime() : 0;
            const bTime = b.sortDate ? b.sortDate.getTime() : 0;
            if (bTime !== aTime) return bTime - aTime;
            const priorityDiff = (a.priority ?? 99) - (b.priority ?? 99);
            if (priorityDiff !== 0) return priorityDiff;
            return String(a.id).localeCompare(String(b.id));
        });

    }, [user, isHR, memos, memoUpdateKey, pendingHrRequisitions, pendingResignations, pendingProfileChanges, pendingUserRegistrations, assignments, assignedTickets, checklists, templates, pendingBenefitRequests, incidentReports, evaluationSubmissions, evaluations, useSupabaseEvaluations, isUserEligibleEvaluator, pans, panApproverId, employeeProfileId, missingPayrollIds]);

    return (
        <div className="space-y-6">
            <ShiftVarianceInbox />
            <ApprovalWidget />

            {(removalAction || punchActions || payPackageReadinessAction || personalServiceAction || actionItems.length > 0) ? (
                <Card title="Action Items">
                    <div className="space-y-4">
                        {removalAction}
                        {punchActions}
                        {payPackageReadinessAction}
                        {personalServiceAction}
                        {actionItems.map(itemProps => (
                            <ActionItemCard
                                key={itemProps.id}
                                {...itemProps}
                                date={itemProps.date} // Already stringified
                            />
                        ))}
                    </div>
                </Card>
            ) : (
                <Card>
                    <div className="text-center py-8">
                        <h3 className="text-lg font-medium text-gray-900 dark:text-white">No other action items</h3>
                        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Approval requests requiring review are shown in the approval queue above.</p>
                    </div>
                </Card>
            )}

            {isHR && (
                <Card title="Pending COE Requests">
                    <COEQueue
                        requests={pendingCOE}
                        onApprove={handleApproveCOE}
                        onReject={handleRejectCOE}
                        onReturn={handleReturnCOE}
                        canAct={coeAccess.canApprove}
                        canActOn={coeAccess.canActOn}
                        canReturn={coeAccess.canReturn}
                        canReturnOn={coeAccess.canReturnOn}
                    />
                </Card>
            )}

            <MyRequestsWidget />
            <UpcomingEventsWidget />

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {isHR && <UnassignedTicketsWidget />}
                {isHR && <AssignedCasesWidget userId={resolvedUserId || user?.id} />}
                {isHR && <QuickAnalyticsPreview />}
            </div>

            <MemoViewModal
                isOpen={isMemoViewOpen}
                onClose={() => setIsMemoViewOpen(false)}
                memo={selectedMemo}
                onAcknowledge={handleAcknowledgeMemo}
                user={user}
            />

            <ManpowerRequestModal
                isOpen={isManpowerModalOpen}
                onClose={handleCloseManpowerModal}
                onSave={handleSaveManpowerRequest}
            />
            
             <RequestCOEModal
                isOpen={isRequestCOEModalOpen}
                onClose={() => setIsRequestCOEModalOpen(false)}
                onSave={handleSaveCOERequest}
            />

            <COEApprovalReviewModal
                isOpen={Boolean(coeToReview)}
                request={coeToReview}
                onClose={() => setCoeToReview(null)}
                onApproved={handleCOEApproved}
            />
            
            {coeToPrint && createPortal(
                <PrintableCOE 
                    documentData={coeToPrint}
                    onClose={() => setCoeToPrint(null)}
                />,
                document.body
            )}

            <RejectReasonModal
                isOpen={isRejectModalOpen}
                onClose={() => setIsRejectModalOpen(false)}
                onSubmit={confirmRejectCOE}
                title="Reject COE Request"
                prompt="Please provide a reason for rejecting this request."
            />

            <RejectReasonModal
                isOpen={isReturnModalOpen}
                onClose={() => setIsReturnModalOpen(false)}
                onSubmit={confirmReturnCOE}
                title="Return COE Request"
                prompt="Please provide revision notes for the employee."
                submitText="Return for Revision"
                submitVariant="primary"
            />

            {/* Leave/WFH/OT/Manpower review modals are now handled by the global ApprovalWidget */}
        </div>
    );
};
export default HRDashboard;

