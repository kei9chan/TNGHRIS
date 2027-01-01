import DocumentLink from '../modules/documents/DocumentLink';
import {isUnitManager} from '../services/unitSchedules';
import {StaffWeek} from '../components/dashboard/StaffWeek';
import { PayTracker } from '../modules/compensation/Readouts';
import DeliverablesCard from '../modules/deliverables/Card';
import {ScheduleHelpCard} from '../modules/schedule-help';
import LoanAcknowledgments from '../modules/payroll/LoanAcknowledgments';
import OperationsTasksCard from '../components/dashboard/OperationsTasksCard';
import {CaseFollowups} from '../modules/caseQuestions';
import ApprovalFollowupCard from '../components/dashboard/ApprovalFollowupCard';
import AttendanceFollowups from '../components/dashboard/AttendanceFollowups';
import BodScheduleWorkflow from '../components/dashboard/BodScheduleWorkflow';
import React from 'react';
import AttendanceMission from '../components/attendance/AttendanceClock';
import { useAuth } from '../hooks/useAuth';
const HRDashboard = React.lazy(() => import('../components/dashboard/HRDashboard'));
const ManagerDashboard = React.lazy(() => import('../components/dashboard/ManagerDashboard'));
// FIX: Changed to a named import as the default export was not being resolved correctly, likely due to syntax errors in the imported file.
const EmployeeDashboard = React.lazy(() => import('../components/dashboard/EmployeeDashboard'));
import {usePayrollOverviewAction} from '../modules/payroll/PayrollOverviewAction';
import PayrollApprovalNotice from '../modules/payroll/PayrollApprovalNotice';
import { Link } from 'react-router-dom';
import AlertBanner from '../components/dashboard/AlertBanner';
import AttendancePulse from '../components/dashboard/AttendancePulse';
import QuickLinks from '../components/dashboard/QuickLinks';
import PhoneInstallOffer from '../components/notifications/PhoneInstallOffer';
import PersonalNTECard from '../components/dashboard/PersonalNTECard';
import { useNteMonitoring } from '../components/dashboard/nte/Dashboard';

import {isBod} from '../modules/employeeSnapshot/model';
import {operationsRpc} from '../modules/operations/service';

function BoardReportAlert() {
  type Summary = {count:number; thefts:number; unit:string; report:string};
  const [pending,setPending] = React.useState<Summary|null>(null);
  React.useEffect(() => {
    let active = true, loading = false;
    const refresh = async () => {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const result = await operationsRpc<Summary>('theft_pending_summary',{});
        if (active) setPending(result);
      } catch {
        if (active) setPending(null);
      } finally { loading = false; }
    };
    void refresh();
    const timer = window.setInterval(refresh,60000);
    document.addEventListener('visibilitychange',refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[]);
  if (!pending?.count) return null;
  return <Link to={`/operations?view=BOD%20Report%20Inbox&unit=${pending.unit}&report=${pending.report}`}
      className="mb-4 flex items-center gap-3 rounded-xl border border-red-300 bg-red-50 p-4 text-red-950">
    <span className="rounded-full bg-red-700 px-3 py-1 font-bold text-white">{pending.count}</span>
    <span aria-live="polite">{pending.thefts===pending.count?'Theft':pending.thefts===0?'Food or drink':'BOD'} report{pending.count===1?'':'s'} awaiting acknowledgment{pending.thefts>0 && pending.thefts<pending.count && ` · ${pending.thefts} for suspected theft`}</span>
    <span className="ml-auto font-semibold underline">Review oldest</span>
  </Link>;
}

const Dashboard: React.FC = () => {
  const { user } = useAuth();
  const nte = useNteMonitoring();
  const payroll = usePayrollOverviewAction();
  const personalService = payroll.action ? <>{payroll.action}{nte}</> : nte;
  const greetingName = (user?.name?.includes(',') ? user.name.split(',')[1] : user?.name)?.trim().split(/\s+/)[0];

  const renderDashboard = () => {
    switch (user?.dashboardType) {
      case 'hr':
        return <HRDashboard personalServiceAction={personalService} />;
      case 'executive':
      case 'admin':
      case 'admin_it':
      case 'manager':
        return <ManagerDashboard personalServiceAction={personalService} />;
      case 'employee':
        return <EmployeeDashboard personalServiceAction={personalService} />;
    }
    return <div>Welcome! Your authorized dashboard configuration is being prepared.</div>;
  };

  return (
    <div className="mx-auto w-full max-w-7xl">
        <h1 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-white mb-3">Welcome back{greetingName ? `, ${greetingName}` : ''}!</h1>
        {user?.id && isBod(user) && <BoardReportAlert key={'BoardReportAlert:' + user.id}/> }
        <AttendanceMission />
        {user?.id && <DeliverablesCard key={'DeliverablesCard:' + user.id} />}
        {user?.id&&<OperationsTasksCard key={'OperationsTasksCard:' + user.id} userId={user.id}/>}
        <PersonalNTECard />
        {user?.id && <DocumentLink key={user.id} />}
        {user?.id&&<LoanAcknowledgments key={'LoanAcknowledgments:' + user.id}/>}
        <QuickLinks />
        {user?.id && <StaffWeek key={'StaffWeek:' + user.id} viewer={user.id} showUnit={isUnitManager(user)} />}
        {user?.id && <PayTracker compact />}
        <PhoneInstallOffer />
        <AttendancePulse />
        <BodScheduleWorkflow />
        <ScheduleHelpCard />
        <CaseFollowups />
        <AttendanceFollowups />
        <AlertBanner />
        <PayrollApprovalNotice key={'PayrollApprovalNotice:' + user?.id} onQueue={payroll.update} boardLinks={payroll.boardLinks} />
        <ApprovalFollowupCard />
        <React.Suspense fallback={<p role="status" className="p-4">Loading your dashboard…</p>}>
          {renderDashboard()}
        </React.Suspense>
    </div>
  );
};

export default Dashboard;


