const CaseQuestionsPage = React.lazy(() => import('./modules/caseQuestions'));
import { GateRejectionNotice } from './modules/acknowledgments/Gate';
const EmployeeAcknowledgments = React.lazy(() => import('./modules/acknowledgments/EmployeePage'));
const AcknowledgmentAdmin = React.lazy(() => import('./modules/acknowledgments/AdminPage'));
const ScheduleCompliance = React.lazy(() => import('./modules/scheduleCompliance'));










import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { SettingsProvider } from './context/SettingsContext';
import { ThemeProvider } from './context/ThemeContext';
import { useAuth } from './hooks/useAuth';
import { usePermissions } from './hooks/usePermissions';
import { usePermissionsContext } from './context/PermissionsContext';
import { NavLink, Permission, Resource } from './types';
import { hasEvaluationOversightAccess } from './utils/evaluationAccess';
import { isBod } from './modules/employeeSnapshot/model';
const EmployeeSnapshotPage = React.lazy(() => import('./modules/employeeSnapshot/EmployeeSnapshotPage'));
import Layout from './components/layout/Layout';
import AssignedPanAccess from './components/auth/AssignedPanAccess';
import DirectReportScheduleAccess from './components/auth/DirectReportScheduleAccess';
import { isPayrollAccessRoute, isStaffPayrollRoute } from './modules/payroll/routes';
const PayrollOverview = React.lazy(() => import('./modules/payroll/PayrollOverview'));
const PayrollAccessPage = React.lazy(() => import('./modules/payroll/PayrollAccessPage'));
const PayPackagesPage = React.lazy(() => import('./modules/payroll/PayPackagesPage'));
const GrossPayPage = React.lazy(() => import('./modules/payroll/GrossPayPage'));
const NetPayPage = React.lazy(() => import('./modules/payroll/NetPayPage'));
const PayrollPilotPage = React.lazy(() => import('./modules/payroll/PilotPage'));
const PayrollPaymentsPage = React.lazy(() => import('./modules/payroll/PaymentsPage'));
const PayrollApprovalsPage = React.lazy(() => import('./modules/payroll/ApprovalsPage'));
const ServiceChargeSetupPage = React.lazy(() => import('./modules/payroll/ServiceChargeSetupPage'));
const MyPayrollIssuesPage = React.lazy(() => import('./modules/payroll/MyPayrollIssuesPage'));
const MyPayrollPayslipsPage = React.lazy(() => import('./modules/payroll/MyPayslipsPage'));
const SpecialPayPage = React.lazy(() => import('./modules/payroll/SpecialPayPage'));
const AttendanceReadinessPage = React.lazy(() => import('./modules/payroll/AttendanceReadinessPage'));
const Login = React.lazy(() => import('./pages/Login'));
const SignUp = React.lazy(() => import('./pages/SignUp'));
const RegistrationSuccess = React.lazy(() => import('./pages/RegistrationSuccess'));
const ForgotPassword = React.lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = React.lazy(() => import('./pages/ResetPassword'));
const DeliverablesPage = React.lazy(() => import('./modules/deliverables/DeliverablesPage'));
const Dashboard = React.lazy(() => import('./pages/Dashboard'));
const OfficialBusinessPage = React.lazy(() => import('./modules/official-business/OfficialBusinessPage'));
import { preloadApprovalPage } from './services/approvalPageLoader';
const ApprovalCenter = React.lazy(preloadApprovalPage);
const GuestCard = React.lazy(() => import("./pages/GuestPulse").then(m=>({default:m.GuestCard})));
const OperationsStation = React.lazy(() => import('./pages/OperationsStation'));
const MyInventoryCharges = React.lazy(() => import('./pages/MyInventoryCharges'));
const MyRequests = React.lazy(() => import('./pages/MyRequests'));
const NotFound = React.lazy(() => import('./pages/NotFound'));
const Notifications = React.lazy(() => import('./pages/Notifications'));
const Integrations = React.lazy(() => import('./pages/Integrations'));

// New Employee Pages
const EmployeeIdGenerator = React.lazy(() => import('./components/employeeId/Generator'));
const EmployeeList = React.lazy(() => import('./pages/employees/EmployeeList'));
const MyDocuments = React.lazy(() => import('./modules/documents/MyDocuments'));
const DocumentCenter = React.lazy(() => import("./modules/documents/DocumentCenter"));
const EmployeeProfile = React.lazy(() => import('./pages/employees/EmployeeProfile'));
const PersonnelActionNotice = React.lazy(() => import('./pages/employees/PersonnelActionNotice'));
const OnboardingChecklist = React.lazy(() => import('./pages/employees/OnboardingChecklist'));
const OnboardingPreviewPage = React.lazy(() => import('./pages/employees/OnboardingPreviewPage'));
const OnboardingTaskPage = React.lazy(() => import('./pages/employees/OnboardingTaskPage'));
const OnboardingSignPage = React.lazy(() => import('./pages/employees/OnboardingSignPage'));
const OnboardingViewPage = React.lazy(() => import('./pages/employees/OnboardingViewPage'));
const Contracts = React.lazy(() => import('./pages/employees/Contracts'));
const Benefits = React.lazy(() => import('./pages/employees/Benefits'));
import { F_CLOCK_ADMIN_AUDIT_UI, NAV_LINKS } from './constants';
const DisciplinaryCases = React.lazy(() => import('./pages/feedback/DisciplinaryCases'));
const NTEDetail = React.lazy(() => import('./pages/feedback/NTEDetail'));
const CoachingLog = React.lazy(() => import('./pages/feedback/CoachingLog'));
const MemoLibrary = React.lazy(() => import('./pages/feedback/MemoLibrary'));
const CodeOfDiscipline = React.lazy(() => import('./pages/feedback/CodeOfDiscipline'));
const Pipeline = React.lazy(() => import('./pages/feedback/Pipeline'));
const MyIncidentReports = React.lazy(() => import('./pages/feedback/MyIncidentReports'));
const MyNTEs = React.lazy(() => import('./pages/feedback/MyNTEs'));
const PayrollHome = React.lazy(() => import('./modules/payroll/PayrollHome'));
const ReadyForPayroll = React.lazy(() => import('./modules/payroll/ReadyForPayroll'));
const RunPayroll = React.lazy(() => import('./modules/payroll/RunPayroll'));
const ActualAttendancePage = React.lazy(() => import('./modules/payroll/ActualAttendancePage'));
const PayrollInputImport = React.lazy(() => import('./modules/payroll/PayrollInputImport'));
const UnitSchedules = React.lazy(() => import('./pages/payroll/UnitSchedules'));
const MySchedule = React.lazy(() => import('./pages/payroll/MySchedule'));
const Timekeeping = React.lazy(() => import('./pages/payroll/ScheduleEntry'));
const ClockInOut = React.lazy(() => import('./pages/payroll/ClockInOut'));
const ClockLog = React.lazy(() => import('./pages/payroll/ClockLog'));
const OvertimeRequests = React.lazy(() => import('./pages/payroll/OvertimeRequests'));
const WFHRequests = React.lazy(() => import('./pages/payroll/WFHRequests'));
const Leave = React.lazy(() => import('./pages/payroll/Leave'));
const LeaveCredits = React.lazy(() => import('./pages/payroll/LeaveCredits'));
const LeaveBalanceImport = React.lazy(() => import('./pages/payroll/LeaveBalanceImport'));
const Loans = React.lazy(() => import('./pages/payroll/Loans'));
const AttendanceExceptions = React.lazy(() => import('./pages/payroll/AttendanceExceptions'));
const AttendanceDevices = React.lazy(() => import('./pages/payroll/AttendanceDevices'));
const AttendanceKiosk = React.lazy(() => import('./pages/payroll/AttendanceKiosk'));
const MissedPunches = React.lazy(() => import('./pages/payroll/MissedPunches'));
const AttendancePulsePage = React.lazy(() => import('./pages/payroll/AttendancePulse'));
const ScheduleHelpPage = React.lazy(() => import('./modules/schedule-help'));
const AttendanceRequests = React.lazy(() => import('./pages/payroll/AttendanceRequests'));
const AttendanceReview = React.lazy(() => import('./pages/payroll/AttendanceReview'));
const ClockingExceptions = React.lazy(() => import('./pages/payroll/ClockingExceptions'));
const PayrollReports = React.lazy(() => import('./pages/payroll/PayrollReports'));
const DailyTimeSummary = React.lazy(() => import('./pages/payroll/reports/DailyTimeSummary'));
const ExceptionsReport = React.lazy(() => import('./pages/payroll/reports/ExceptionsReport'));
const Evaluations = React.lazy(() => import('./pages/evaluation/Evaluations'));
const NewEvaluation = React.lazy(() => import('./pages/evaluation/NewEvaluation'));
const QuestionBank = React.lazy(() => import('./pages/evaluation/QuestionBank'));
const QuestionSetDetail = React.lazy(() => import('./pages/evaluation/QuestionSetDetail'));
const PerformEvaluation = React.lazy(() => import('./pages/evaluation/PerformEvaluation'));
const EvaluationResult = React.lazy(() => import('./pages/evaluation/EvaluationResult'));
const Timelines = React.lazy(() => import('./pages/evaluation/Timelines'));
import { recognitionLetterDestination } from './services/recognitionLetterLinks';
const LoanAcknowledgmentForm = React.lazy(() => import('./modules/payroll/LoanAcknowledgmentForm'));
const RecognitionLetter = React.lazy(() => import('./pages/evaluation/RecognitionLetter'));
const Awards = React.lazy(() => import('./pages/evaluation/Awards'));
const EvaluationReports = React.lazy(() => import('./pages/evaluation/EvaluationReports'));
const PulseSurveys = React.lazy(() => import('./pages/evaluation/PulseSurveys'));
const PulseSurveyBuilder = React.lazy(() => import('./pages/evaluation/PulseSurveyBuilder'));
const PulseSurveyResults = React.lazy(() => import('./pages/evaluation/PulseSurveyResults'));
const TakePulseSurvey = React.lazy(() => import('./pages/evaluation/TakePulseSurvey'));
const Settings = React.lazy(() => import('./pages/admin/Settings'));
const AuditLog = React.lazy(() => import('./pages/admin/AuditLog'));
const RolesPermissions = React.lazy(() => import('./pages/admin/RolesPermissions'));
const UserManagement = React.lazy(() => import('./pages/admin/UserManagement'));
const HRReviewQueue = React.lazy(() => import('./pages/admin/HRReviewQueue'));
const LeavePolicies = React.lazy(() => import('./pages/admin/LeavePolicies'));
const SiteManagement = React.lazy(() => import('./pages/admin/SiteManagement'));
const Tickets = React.lazy(() => import('./pages/helpdesk/Tickets'));
const Announcements = React.lazy(() => import('./pages/helpdesk/Announcements'));
const Calendar = React.lazy(() => import('./pages/helpdesk/Calendar'));
const OrgChart = React.lazy(() => import('./pages/helpdesk/OrgChart'));
const EnvelopeDetail = React.lazy(() => import('./pages/employees/EnvelopeDetail'));
const SubmitResignation = React.lazy(() => import('./pages/employees/SubmitResignation'));
const KnowledgeBase = React.lazy(() => import('./pages/helpdesk/KnowledgeBase'));
const AssetManagement = React.lazy(() => import('./pages/employees/AssetManagement'));
const AssetRequests = React.lazy(() => import('./pages/employees/AssetRequests'));
const DailyTimeReview = React.lazy(() => import('./pages/payroll/DailyTimeReview'));
const Holidays = React.lazy(() => import('./pages/admin/Holidays'));
const WorkforcePlanning = React.lazy(() => import('./pages/admin/WorkforcePlanning'));
const ManpowerPlanning = React.lazy(() => import('./pages/payroll/ManpowerPlanning'));
const OnCallManpowerCost = React.lazy(() => import('./pages/payroll/OnCallManpowerCost'));
import COETemplates from './pages/admin/COETemplates'; // NEW
import COERequests from './pages/admin/COERequests'; // NEW

// Recruitment Pages
const Requisitions = React.lazy(() => import('./pages/recruitment/Requisitions'));
const JobPosts = React.lazy(() => import('./pages/recruitment/JobPosts'));
const JobPostTemplates = React.lazy(() => import('./pages/recruitment/JobPostTemplates'));
const SavedJobPosts = React.lazy(() => import('./pages/recruitment/SavedJobPosts'));
const JobSocialMediaPostGenerator = React.lazy(() => import('./pages/recruitment/JobSocialMediaPostGenerator'));
const Applicants = React.lazy(() => import('./pages/recruitment/Applicants'));
const Candidates = React.lazy(() => import('./pages/recruitment/Candidates'));
const Interviews = React.lazy(() => import('./pages/recruitment/Interviews'));
const InterviewTemplates = React.lazy(() => import('./pages/recruitment/InterviewTemplates'));
const InterviewRatingPage = React.lazy(() => import('./pages/recruitment/InterviewRatingPage'));
const Offers = React.lazy(() => import('./pages/recruitment/Offers'));
const OfferTemplates = React.lazy(() => import('./pages/recruitment/OfferTemplates'));
const FeedbackTemplates = React.lazy(() => import('./pages/feedback/FeedbackTemplates'));
const Apply = React.lazy(() => import('./pages/Apply'));
const ThankYou = React.lazy(() => import('./pages/ThankYou'));
const OfferResponse = React.lazy(() => import('./pages/OfferResponse'));
const Departments = React.lazy(() => import('./pages/admin/Departments'));
const ApplicationPages = React.lazy(() => import('./pages/recruitment/ApplicationPages'));
const CareerPagePreview = React.lazy(() => import('./components/recruitment/CareerPagePreview'));
const OpenRolesPage = React.lazy(() => import('./components/recruitment/OpenRolesPage'));
const CareerRolePage = React.lazy(() => import('./components/recruitment/CareerRolePage'));
const CareerApplicationPage = React.lazy(() => import('./components/recruitment/CareerApplicationPage'));
const UserProfile = React.lazy(() => import('./pages/users/UserProfile'));

// Analytics Pages
const RecruitmentAnalytics = React.lazy(() => import('./pages/analytics/RecruitmentAnalytics'));
const EmployeeAnalytics = React.lazy(() => import('./pages/analytics/EmployeeAnalytics'));
const DisciplineAnalytics = React.lazy(() => import('./pages/analytics/DisciplineAnalytics'));

// Workflows
import { autoCelebrateBirthdays } from './services/workflows';
import { getApprovalRequestId, getApprovalReviewUrl } from './services/approvalDeepLinks';

const flattenRoutePermissions = (links: NavLink[]): Array<[string, Resource, Permission]> =>
  links.flatMap(link => [
    [link.path, link.requiredPermission.resource, link.requiredPermission.permission] as [string, Resource, Permission],
    ...(link.children ? flattenRoutePermissions(link.children) : []),
  ]);

// Keep route enforcement sourced from the same permission map used to render
// navigation. Longest paths are checked first so a specific child wins over a
// broader parent route.
const routePermissions: Array<[string, Resource, Permission]> = [
  ...flattenRoutePermissions(NAV_LINKS),
  ['/deliverables', 'Dashboard', Permission.View] as [string, Resource, Permission],
  ['/official-business', 'Dashboard', Permission.View] as [string, Resource, Permission],
  ['/approvals', 'Dashboard', Permission.View] as [string, Resource, Permission],
  ['/my-requests', 'Dashboard', Permission.View] as [string, Resource, Permission],
  ['/payroll/attendance-pulse', 'Dashboard', Permission.View] as [string, Resource, Permission],
  ['/payroll/attendance-requests', 'Dashboard', Permission.View] as [string, Resource, Permission],
].sort(([leftPath], [rightPath]) => rightPath.length - leftPath.length);

const ProtectedRoute: React.FC<{ children: React.ReactElement }> = ({ children }) => {
  const { user, loading, authError, retryAuth } = useAuth();
  const { can } = usePermissions();
  const { effectiveRbac, loadingPermissions, authorizationError, authorizationTransient, refreshPermissions } = usePermissionsContext();
  const location = useLocation();

  const legacyRequestId = getApprovalRequestId(location.search);
  const legacyApprovalKind = location.pathname === '/payroll/wfh-requests'
    ? 'wfh'
    : location.pathname === '/payroll/leave'
      ? 'leave'
      : location.pathname === '/payroll/overtime-requests'
        ? 'overtime'
        : null;

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="animate-spin rounded-full h-32 w-32 border-t-2 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  if (!user) {
    if (authError) return <div className="flex min-h-screen items-center justify-center p-6">
      <div role="alert" className="w-full max-w-lg rounded-xl border bg-white p-6 dark:bg-slate-900 dark:text-white">
        <h1 className="text-xl font-bold">Connection interrupted</h1>
        <p className="mt-3">{authError}</p>
        <button className="mt-5 rounded bg-indigo-600 px-5 py-3 font-semibold text-white" onClick={retryAuth}>Retry connection</button>
        <a className="ml-4 underline" href="/login">Back to sign in</a>
      </div>
    </div>;
    return <Navigate to="/login" replace state={{from: location.pathname + location.search}} />;
  }

  // Old emails and notifications used payroll module URLs. Assigned approvers
  // must enter through the centralized review route, where record-level
  // authorization is enforced independently of dashboard/module visibility.
  if (legacyRequestId && legacyApprovalKind) {
    return <Navigate to={getApprovalReviewUrl(legacyApprovalKind, legacyRequestId)} replace />;
  }

  if (loadingPermissions) {
    return (
      <div className="flex h-screen items-center justify-center" aria-label="Loading authorization">
        <div className="h-16 w-16 animate-spin rounded-full border-b-2 border-t-2 border-indigo-500"></div>
      </div>
    );
  }

  if (authorizationTransient) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-100 p-6 dark:bg-slate-950">
        <div className="max-w-lg rounded-xl border border-amber-200 bg-white p-6 shadow-lg dark:border-amber-900 dark:bg-slate-900">
          <h1 className="text-xl font-bold text-amber-700 dark:text-amber-300">Connection interrupted</h1>
          <p className="mt-2 text-gray-700 dark:text-slate-200">
            {authorizationError || 'The authorization service could not be reached.'}
          </p>
          <p className="mt-3 text-sm text-gray-500 dark:text-slate-400">
            Your role has not been changed. Access remains blocked until authorization can be verified.
          </p>
          <button type="button" className="mt-4 font-semibold text-indigo-600 dark:text-indigo-300" onClick={() => void refreshPermissions()}>
            Retry connection
          </button>
        </div>
      </div>
    );
  }

  if (authorizationError || !effectiveRbac?.authorized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-100 p-6 dark:bg-slate-950">
        <div className="max-w-lg rounded-xl border border-red-200 bg-white p-6 shadow-lg dark:border-red-900 dark:bg-slate-900">
          <h1 className="text-xl font-bold text-red-700 dark:text-red-300">Authorization unavailable</h1>
          <p className="mt-2 text-gray-700 dark:text-slate-200">
            {authorizationError || effectiveRbac?.diagnostic || 'No active approved role assignment was found.'}
          </p>
          <p className="mt-3 text-sm text-gray-500 dark:text-slate-400">
            Access is fail-closed. Contact an administrator and provide this message.
          </p>
        </div>
      </div>
    );
  }

  const letterDestination = recognitionLetterDestination(location.pathname + location.search);
  if (letterDestination) {
    if (location.pathname !== letterDestination) return <Navigate to={letterDestination} replace />;
    // Only the dedicated recipient route mounts here. The letter query and PDF
    // download run as the signed-in user and retain their database policies.
    return children;
  }

  if (location.pathname === '/case-questions') return children; // RPCs enforce participant and reviewer scope.

  if (location.pathname === '/employee-snapshot') return isBod(user) ? children : <p role="alert">Access denied. Employee Snapshot requires the BOD role.</p>;

  // This module has independent database permissions. Legacy money prototypes
  // never mount; clock/leave/OT/WFH continue through their existing guards.
  if (isPayrollAccessRoute(location.pathname) || isStaffPayrollRoute(location.pathname)) return children;

  const required = routePermissions.find(([prefix]) => location.pathname.startsWith(prefix));
  const isEvaluationReadRoute = location.pathname === '/evaluation/reviews'
    || location.pathname.startsWith('/evaluation/report/')
    || location.pathname.startsWith('/evaluation/perform/');
  const canReadEvaluationAsOversight = isEvaluationReadRoute && hasEvaluationOversightAccess(user);

  if (required && !can(required[1], required[2]) && !canReadEvaluationAsOversight) {
    if (location.pathname === '/payroll/timekeeping') {
      return <DirectReportScheduleAccess key={user.id} userId={user.id}>{children}</DirectReportScheduleAccess>;
    }
    if (location.pathname === '/employees/pan') {
      return <AssignedPanAccess key={`${user.id}:${legacyRequestId || ''}`} userId={user.id} requestId={legacyRequestId}>{children}</AssignedPanAccess>;
    }
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-6">
        <div className="max-w-lg rounded-xl border border-amber-200 bg-white p-6 text-center shadow dark:border-amber-900 dark:bg-slate-900">
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">Access denied</h1>
          <p className="mt-2 text-gray-600 dark:text-slate-300">
            You do not have {required[2]} access to {required[1]}.
          </p>
          <button
            type="button"
            className="mt-4 font-semibold text-indigo-600 dark:text-indigo-300"
            onClick={() => window.history.back()}
          >
            Go back
          </button>
        </div>
      </div>
    );
  }

  return children;
};

const AppRoutes: React.FC = () => {
  return (
    <React.Suspense fallback={<div className="flex items-center justify-center h-screen"><div className="animate-spin rounded-full h-32 w-32 border-t-2 border-b-2 border-blue-500"></div></div>}>
      <Routes>
        <Route path="/attendance-kiosk" element={<AttendanceKiosk />} />
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<SignUp />} />
      <Route path="/registration-success" element={<RegistrationSuccess />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/apply" element={<Apply />} />
      <Route path="/apply/:jobPostId/:jobSlug?" element={<Apply />} />
        <Route path="/thank-you" element={<ThankYou />} />
        <Route path="/guest-pulse/:code" element={<GuestCard />} />
        <Route path="/offer/:token" element={<OfferResponse />} />
        {/* Public Career Pages */}
        <Route path="/careers/:slug/apply/:roleSlug" element={<CareerApplicationPage />} />
        <Route path="/careers/:slug/apply" element={<CareerApplicationPage />} />
        <Route path="/careers/:slug/roles/:roleSlug" element={<CareerRolePage />} />
        <Route path="/careers/:slug/:subpage" element={<OpenRolesPage />} />
        <Route path="/careers/:slug" element={<CareerPagePreview isPublic={true} />} />
      
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="loan-acknowledgments/:id" element={<LoanAcknowledgmentForm />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="deliverables" element={<ProtectedRoute><DeliverablesPage /></ProtectedRoute>} />
        <Route path="case-questions" element={<ProtectedRoute><CaseQuestionsPage /></ProtectedRoute>} />
        <Route path="payments" element={<ProtectedRoute><PayrollPaymentsPage /></ProtectedRoute>} />
            <Route path="acknowledgments" element={<ProtectedRoute><EmployeeAcknowledgments /></ProtectedRoute>} />
            <Route path="acknowledgments/manage" element={<ProtectedRoute><AcknowledgmentAdmin /></ProtectedRoute>} />
            <Route path="official-business" element={<ProtectedRoute><OfficialBusinessPage /></ProtectedRoute>} />
            <Route path="approvals" element={<ProtectedRoute><React.Suspense fallback={<section id="pending-approvals" className="space-y-3" aria-busy="true"><h1 className="text-2xl font-bold">Pending approvals</h1><p role="status">Loading pending requests…</p></section>}><ApprovalCenter /></React.Suspense></ProtectedRoute>} />
            <Route path="employee-snapshot" element={<ProtectedRoute><EmployeeSnapshotPage /></ProtectedRoute>} />
        <Route path="operations" element={<ProtectedRoute><OperationsStation /></ProtectedRoute>} />
        <Route path="my-requests" element={<ProtectedRoute><MyRequests /></ProtectedRoute>} />
        <Route path="my-inventory-charges" element={<ProtectedRoute><MyInventoryCharges /></ProtectedRoute>} />
        <Route path="my-profile" element={<ProtectedRoute><EmployeeProfile/></ProtectedRoute>} />
        <Route path="my-recognition/letters/:awardId" element={<ProtectedRoute><RecognitionLetter /></ProtectedRoute>} />
        <Route path="notifications" element={<ProtectedRoute><Notifications /></ProtectedRoute>} />
        <Route path="integrations" element={<ProtectedRoute><Integrations /></ProtectedRoute>} />
        <Route path="users/:userId" element={<ProtectedRoute><UserProfile /></ProtectedRoute>} />
        <Route path="submit-resignation" element={<ProtectedRoute><SubmitResignation /></ProtectedRoute>} />
        
        <Route path="my-documents" element={<ProtectedRoute><MyDocuments/></ProtectedRoute>} />
        <Route path="employees" element={<Outlet />}>
            <Route index element={<Navigate to="list" replace />} />
            <Route path="id-generator" element={<ProtectedRoute><EmployeeIdGenerator/></ProtectedRoute>} />
            <Route path="list" element={<ProtectedRoute><EmployeeList/></ProtectedRoute>} />
            <Route path="documents" element={<ProtectedRoute><DocumentCenter/></ProtectedRoute>} />
            <Route path="view/:employeeId" element={<ProtectedRoute><EmployeeProfile/></ProtectedRoute>} />
            <Route path="pan" element={<ProtectedRoute><PersonnelActionNotice/></ProtectedRoute>} />
            <Route path="onboarding" element={<ProtectedRoute><OnboardingChecklist/></ProtectedRoute>} />
            <Route path="onboarding/preview/:templateId" element={<ProtectedRoute><OnboardingPreviewPage/></ProtectedRoute>} />
            <Route path="onboarding/task/:taskId" element={<ProtectedRoute><OnboardingTaskPage/></ProtectedRoute>} />
            <Route path="onboarding/sign/:checklistId" element={<ProtectedRoute><OnboardingSignPage /></ProtectedRoute>} />
            <Route path="onboarding/view/:checklistId" element={<ProtectedRoute><OnboardingViewPage /></ProtectedRoute>} />
            <Route path="contracts" element={<ProtectedRoute><Contracts/></ProtectedRoute>} />
            <Route path="contracts/:envelopeId" element={<ProtectedRoute><EnvelopeDetail /></ProtectedRoute>} />
            <Route path="benefits" element={<ProtectedRoute><Benefits /></ProtectedRoute>} />
            
            {/* NEW COE SUBMENU */}
            <Route path="coe" element={<Outlet />}>
                 <Route index element={<Navigate to="requests" replace />} />
                 <Route path="requests" element={<ProtectedRoute><COERequests /></ProtectedRoute>} />
                 <Route path="templates" element={<ProtectedRoute><COETemplates /></ProtectedRoute>} />
            </Route>

            <Route path="asset-management" element={<Outlet />}>
                <Route index element={<Navigate to="assets" replace />} />
                <Route path="assets" element={<ProtectedRoute><AssetManagement /></ProtectedRoute>} />
                <Route path="asset-requests" element={<ProtectedRoute><AssetRequests /></ProtectedRoute>} />
            </Route>
            <Route path="analytics" element={<Outlet />}>
              <Route index element={<Navigate to="recruitment" replace />} />
              <Route path="recruitment" element={<ProtectedRoute><RecruitmentAnalytics /></ProtectedRoute>} />
              <Route path="employee" element={<ProtectedRoute><EmployeeAnalytics /></ProtectedRoute>} />
              <Route path="discipline" element={<ProtectedRoute><DisciplineAnalytics /></ProtectedRoute>} />
            </Route>
        </Route>

        {/* Feedback Section */}
        <Route path="feedback" element={<Outlet />}>
             <Route index element={<Navigate to="cases" replace />} />
             <Route path="cases" element={<ProtectedRoute><DisciplinaryCases /></ProtectedRoute>} />
             <Route path="coaching" element={<ProtectedRoute><CoachingLog /></ProtectedRoute>} />
             <Route path="nte/:nteId" element={<ProtectedRoute><NTEDetail /></ProtectedRoute>} />
             <Route path="memos" element={<ProtectedRoute><MemoLibrary /></ProtectedRoute>} />
             <Route path="discipline" element={<ProtectedRoute><CodeOfDiscipline /></ProtectedRoute>} />
             <Route path="templates" element={<ProtectedRoute><FeedbackTemplates /></ProtectedRoute>} />
             <Route path="pipeline" element={<ProtectedRoute><Pipeline /></ProtectedRoute>} />
             <Route path="my-irs" element={<ProtectedRoute><MyIncidentReports /></ProtectedRoute>} />
             <Route path="my-ntes" element={<ProtectedRoute><MyNTEs /></ProtectedRoute>} />
        </Route>

        {/* Payroll Section */}
        <Route path="payroll" element={<Outlet />}>
            <Route path="overview" element={<ProtectedRoute><PayrollOverview /></ProtectedRoute>} />
            <Route path="access" element={<ProtectedRoute><PayrollAccessPage /></ProtectedRoute>} />
            <Route path="pay-packages" element={<ProtectedRoute><PayPackagesPage /></ProtectedRoute>} />
            <Route path="gross-pay" element={<ProtectedRoute><GrossPayPage /></ProtectedRoute>} />
            <Route path="net-pay" element={<ProtectedRoute><NetPayPage /></ProtectedRoute>} />
            <Route path="attendance-readiness" element={<ProtectedRoute><AttendanceReadinessPage /></ProtectedRoute>} />
            <Route index element={<Navigate to="run" replace />} />
            <Route path="historical-attendance" element={<Navigate to="/payroll/run" replace />} />
            <Route path="historical-reconciliation" element={<Navigate to="/payroll/run" replace />} />
            <Route path="historical-corrections" element={<Navigate to="/payroll/run" replace />} />
            <Route path="home" element={<Navigate to="/payroll/run" replace />} />
            <Route path="ready" element={<ProtectedRoute><ReadyForPayroll /></ProtectedRoute>} />
            <Route path="run" element={<ProtectedRoute><RunPayroll /></ProtectedRoute>} />
            <Route path="import-attendance" element={<ProtectedRoute><ActualAttendancePage /></ProtectedRoute>} />
            <Route path="import/:kind" element={<ProtectedRoute><PayrollInputImport /></ProtectedRoute>} />
            <Route path="unit-schedules" element={<ProtectedRoute><UnitSchedules /></ProtectedRoute>} />
            <Route path="my-schedule" element={<ProtectedRoute><MySchedule /></ProtectedRoute>} />
            <Route path="timekeeping" element={<ProtectedRoute><Timekeeping /></ProtectedRoute>} />
            <Route path="schedule-compliance" element={<ProtectedRoute><ScheduleCompliance /></ProtectedRoute>} />
            <Route path="manpower-planning" element={<ProtectedRoute><ManpowerPlanning /></ProtectedRoute>} />
            <Route path="on-call-manpower-cost" element={<ProtectedRoute><OnCallManpowerCost /></ProtectedRoute>} />
            <Route path="workforce-planning" element={<ProtectedRoute><WorkforcePlanning /></ProtectedRoute>} />
             <Route path="daily-review" element={<ProtectedRoute><DailyTimeReview /></ProtectedRoute>} />
            <Route path="clock-in-out" element={<ProtectedRoute><ClockInOut /></ProtectedRoute>} />
            <Route path="clock-log" element={<ProtectedRoute><ClockLog /></ProtectedRoute>} />
            <Route path="overtime-requests" element={<ProtectedRoute><OvertimeRequests /></ProtectedRoute>} />
            {/* Redirect legacy notification links that used the old path */}
            <Route path="overtime" element={<Navigate to="/payroll/overtime-requests" replace />} />
            <Route path="wfh-requests" element={<ProtectedRoute><WFHRequests /></ProtectedRoute>} /> {/* NEW */}
            <Route path="leave" element={<ProtectedRoute><Leave /></ProtectedRoute>} />
            <Route path="leave-credits" element={<ProtectedRoute><LeaveCredits /></ProtectedRoute>} />
            <Route path="leave-balances/import" element={<ProtectedRoute><LeaveBalanceImport /></ProtectedRoute>} />
            <Route path="loans" element={<ProtectedRoute><Loans /></ProtectedRoute>} />
            <Route path="service-charge" element={<ProtectedRoute><ServiceChargeSetupPage /></ProtectedRoute>} />
            <Route path="payroll-prep" element={<ProtectedRoute><PayrollAccessPage staffOnly /></ProtectedRoute>} />
            <Route path="exceptions" element={<ProtectedRoute><AttendanceExceptions /></ProtectedRoute>} />
            <Route path="punch-station" element={<ProtectedRoute><AttendanceDevices station="settings" /></ProtectedRoute>} />
            <Route path="punch-review" element={<ProtectedRoute><AttendanceDevices station="review" /></ProtectedRoute>} />
            <Route path="attendance-devices" element={<ProtectedRoute><AttendanceDevices /></ProtectedRoute>} />
            <Route path="missed-punches" element={<ProtectedRoute><MissedPunches /></ProtectedRoute>} />
            <Route path="attendance-pulse" element={<ProtectedRoute><AttendancePulsePage /></ProtectedRoute>} />
            <Route path="schedule-requests" element={<ProtectedRoute><ScheduleHelpPage /></ProtectedRoute>} />
            <Route path="attendance-requests" element={<ProtectedRoute><AttendanceRequests /></ProtectedRoute>} />
            <Route path="attendance-review" element={<ProtectedRoute><AttendanceReview /></ProtectedRoute>} />
            <Route path="clocking-exceptions" element={<ProtectedRoute><ClockingExceptions /></ProtectedRoute>} />
            <Route path="reports" element={<ProtectedRoute><PayrollReports /></ProtectedRoute>} />
            <Route path="reports/time-summary" element={<ProtectedRoute><DailyTimeSummary /></ProtectedRoute>} />
            <Route path="reports/exceptions" element={<ProtectedRoute><ExceptionsReport /></ProtectedRoute>} />
            <Route path="staging" element={<ProtectedRoute><PayrollAccessPage staffOnly /></ProtectedRoute>} />
            <Route path="my-issues" element={<ProtectedRoute><MyPayrollIssuesPage /></ProtectedRoute>} />
            <Route path="payslips" element={<ProtectedRoute><MyPayrollPayslipsPage /></ProtectedRoute>} />
            <Route path="payments" element={<ProtectedRoute><PayrollPaymentsPage /></ProtectedRoute>} />
            <Route path="approvals" element={<ProtectedRoute><PayrollApprovalsPage /></ProtectedRoute>} />
            <Route path="pilot" element={<ProtectedRoute><PayrollPilotPage /></ProtectedRoute>} />
            <Route path="government-reports" element={<ProtectedRoute><PayrollPaymentsPage /></ProtectedRoute>} />
            <Route path="government-reports/:reportId" element={<ProtectedRoute><PayrollAccessPage staffOnly /></ProtectedRoute>} />
            <Route path="report-templates" element={<ProtectedRoute><PayrollAccessPage staffOnly /></ProtectedRoute>} />
            <Route path="final-pay" element={<ProtectedRoute><SpecialPayPage /></ProtectedRoute>} />
            <Route path="special-pay" element={<ProtectedRoute><SpecialPayPage /></ProtectedRoute>} />
            <Route path="configuration" element={<ProtectedRoute><PayrollAccessPage staffOnly /></ProtectedRoute>} />
        </Route>

        {/* Evaluation Section */}
        <Route path="evaluation" element={<Outlet />}>
             <Route index element={<Navigate to="reviews" replace />} />
             <Route path="reviews" element={<ProtectedRoute><Evaluations /></ProtectedRoute>} />
             <Route path="pulse" element={<ProtectedRoute><PulseSurveys /></ProtectedRoute>} />
             <Route path="pulse/new" element={<ProtectedRoute><PulseSurveyBuilder /></ProtectedRoute>} />
             <Route path="pulse/edit/:surveyId" element={<ProtectedRoute><PulseSurveyBuilder /></ProtectedRoute>} />
             <Route path="pulse/results/:surveyId" element={<ProtectedRoute><PulseSurveyResults /></ProtectedRoute>} />
             <Route path="pulse/take/:surveyId" element={<ProtectedRoute><TakePulseSurvey /></ProtectedRoute>} />
             <Route path="new" element={<ProtectedRoute><NewEvaluation /></ProtectedRoute>} />
             <Route path="question-bank" element={<ProtectedRoute><QuestionBank /></ProtectedRoute>} />
             <Route path="question-bank/:setId" element={<ProtectedRoute><QuestionSetDetail /></ProtectedRoute>} />
             <Route path="perform/:evaluationId" element={<ProtectedRoute><PerformEvaluation /></ProtectedRoute>} />
             <Route path="report/:evaluationId" element={<ProtectedRoute><EvaluationResult /></ProtectedRoute>} />
             <Route path="timelines" element={<ProtectedRoute><Timelines /></ProtectedRoute>} />
             <Route path="awards" element={<ProtectedRoute><Awards /></ProtectedRoute>} />
             <Route path="reports" element={<ProtectedRoute><EvaluationReports /></ProtectedRoute>} />
        </Route>

        {/* Admin Section */}
        <Route path="admin" element={<Outlet />}>
             <Route index element={<Navigate to="roles" replace />} />
             <Route path="roles" element={<ProtectedRoute><RolesPermissions /></ProtectedRoute>} />
             <Route path="users" element={<ProtectedRoute><UserManagement /></ProtectedRoute>} />
             <Route path="departments" element={<ProtectedRoute><Departments /></ProtectedRoute>} />
             <Route path="sites" element={<ProtectedRoute><SiteManagement /></ProtectedRoute>} />
             <Route path="leave-policies" element={<ProtectedRoute><LeavePolicies /></ProtectedRoute>} />
             <Route path="holidays" element={<ProtectedRoute><Holidays /></ProtectedRoute>} />
             <Route path="audit-log" element={<ProtectedRoute><AuditLog /></ProtectedRoute>} />
             <Route path="settings" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
        </Route>

        {/* Helpdesk Section */}
        <Route path="helpdesk" element={<Outlet />}>
             <Route index element={<Navigate to="tickets" replace />} />
             <Route path="tickets" element={<ProtectedRoute><Tickets /></ProtectedRoute>} />
             <Route path="announcements" element={<ProtectedRoute><Announcements /></ProtectedRoute>} />
             <Route path="calendar" element={<ProtectedRoute><Calendar /></ProtectedRoute>} />
             <Route path="org-chart" element={<ProtectedRoute><OrgChart /></ProtectedRoute>} />
             <Route path="knowledge-base" element={<ProtectedRoute><KnowledgeBase /></ProtectedRoute>} />
        </Route>
        
        {/* Recruitment Section */}
        <Route path="recruitment" element={<Outlet />}>
             <Route index element={<Navigate to="requisitions" replace />} />
             <Route path="requisitions" element={<ProtectedRoute><Requisitions /></ProtectedRoute>} />
             <Route path="job-posts" element={<ProtectedRoute><JobPosts /></ProtectedRoute>} />
             <Route path="job-post-templates" element={<ProtectedRoute><JobPostTemplates /></ProtectedRoute>} />
             <Route path="saved-job-posts" element={<ProtectedRoute><SavedJobPosts /></ProtectedRoute>} />
             <Route path="job-social-media-generator" element={<ProtectedRoute><JobSocialMediaPostGenerator /></ProtectedRoute>} />
             <Route path="application-pages" element={<ProtectedRoute><ApplicationPages /></ProtectedRoute>} />
             <Route path="applicants" element={<ProtectedRoute><Applicants /></ProtectedRoute>} />
             <Route path="candidates" element={<ProtectedRoute><Candidates /></ProtectedRoute>} />
             <Route path="interviews" element={<ProtectedRoute><Interviews /></ProtectedRoute>} />
             <Route path="interview-templates" element={<ProtectedRoute><InterviewTemplates /></ProtectedRoute>} />
             <Route path="interview-ratings/:ratingId" element={<ProtectedRoute><InterviewRatingPage /></ProtectedRoute>} />
             <Route path="offers" element={<ProtectedRoute><Offers /></ProtectedRoute>} />
             <Route path="offer-templates" element={<ProtectedRoute><OfferTemplates /></ProtectedRoute>} />
        </Route>

      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
    </React.Suspense>
  );
};

import { PermissionsProvider } from './context/PermissionsContext';

const OffboardingAccessPortal = React.lazy(() => import('./pages/employees/OffboardingAccessPortal'));
const InstallHris = React.lazy(() => import('./pages/InstallHris'));
const App: React.FC = () => {
  if (window.location.pathname.replace(/\/$/,'') === '/install') return <React.Suspense fallback={<p>Loading installation steps…</p>}><InstallHris /></React.Suspense>;
  if (window.location.pathname.replace(/\/$/,'') === '/punch-station') {
    // Fallback for hosts that use the HRIS catch-all before the station entry.
    window.location.replace('/punch-station/index.html');
    return <p>Opening Punch Station…</p>;
  }
  if (window.location.pathname === '/offboarding-access') return <React.Suspense fallback={<p>Loading offboarding…</p>}><OffboardingAccessPortal /></React.Suspense>;
  return (
    <ThemeProvider>
      <AuthProvider>
        <SettingsProvider>
          <PermissionsProvider>
            <BrowserRouter>
              <GateRejectionNotice />
              <AppRoutes />
            </BrowserRouter>
          </PermissionsProvider>
        </SettingsProvider>
      </AuthProvider>
    </ThemeProvider>
  );
};

export default App;

