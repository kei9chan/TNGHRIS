
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { hasMyInventoryCharge } from '../../modules/inventory/charges';
import { theftReportPath } from '../../utils/theftClaim';
import { theftMenuLabel } from '../../modules/operations/navigation';
import { useAuth } from '../../hooks/useAuth';
import { usePermissions } from '../../hooks/usePermissions';
import { Permission, Resource } from '../../types';

// Icons
const UserCircleIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-indigo-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M5.121 17.804A13.937 13.937 0 0112 16c2.5 0 4.847.655 6.879 1.804M15 10a3 3 0 11-6 0 3 3 0 016 0zm6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>;
const CalendarIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>;
const DocumentTextIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-blue-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>;
const TicketIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-yellow-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 00-2-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z" /></svg>;
const ExclamationTriangleIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>;
const CalendarDaysIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-cyan-500" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0h18" /></svg>;
const ClockIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-orange-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>;
const DocumentDuplicateIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-gray-500" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 0 1-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 0 1 1.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 0 0-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 0 1-1.125-1.125v-9.25m9.75 11.625-3.375-3.375" /></svg>;
const TagIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-violet-500" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3Z" /><path strokeLinecap="round" strokeLinejoin="round" d="M6 6h.008v.008H6V6Z" /></svg>;
const HomeIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" /></svg>;

// Updated Icons
const UserPlusIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-teal-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M19 7.5v3m0 0v3m0-3h3m-3 0h-3m-2.25-4.125a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0ZM4 19.235v-.11a6.375 6.375 0 0 1 12.75 0v.109A12.318 12.318 0 0 1 10.5 21c-2.39 0-4.64-.666-6.5-1.765Z" /></svg>;
const MegaphoneIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-purple-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M10.5 6a7.5 7.5 0 1 0 7.5 7.5h-7.5V6Z" /><path strokeLinecap="round" strokeLinejoin="round" d="M13.5 10.5H21A7.5 7.5 0 0 0 13.5 3v7.5Z" /></svg>;
const StarIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M11.48 3.499a.562.562 0 0 1 1.04 0l2.125 5.111a.563.563 0 0 0 .475.345l5.518.442c.54.043.757.733.364 1.093l-4.086 3.633a.563.563 0 0 0-.162.54l1.205 5.25c.105.458-.427.836-.848.567l-4.83-2.91a.563.563 0 0 0-.582 0l-4.83 2.91c-.421.269-.953-.109-.848-.567l1.205-5.25a.563.563 0 0 0-.162-.54l-4.086-3.633c-.393-.36-.176-1.05.364-1.093l5.518-.442a.563.563 0 0 0 .475-.345L11.48 3.5Z" /></svg>;
const UserGroupIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-pink-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.653-.122-1.28-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.653.122-1.28.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" /></svg>;


interface QuickLinkCardProps {
  name: string;
  path: string;
  state?: object;
  icon: React.ReactNode;
}

const QuickLinkCard: React.FC<QuickLinkCardProps> = ({ name, path, state, icon }) => (
  <Link to={path} state={state} className="block hover:no-underline group">
    <div className="h-full bg-white dark:bg-slate-800 shadow-md rounded-lg p-3 transition-all duration-200 ease-in-out group-hover:shadow-xl group-hover:-translate-y-1">
      <div className="flex flex-col items-center text-center">
        {icon}
        <h3 className="mt-2 text-sm font-semibold text-gray-700 dark:text-gray-300">{name}</h3>
      </div>
    </div>
  </Link>
);


function MyInventoryChargeLink() {
  const [hasCharge, setHasCharge] = useState(false);
  useEffect(() => {
    let version = 0;
    const refresh = () => {
      const request = ++version;
      hasMyInventoryCharge().then(value => {
        if (request === version) setHasCharge(value);
      }).catch(() => { /* Retry on the next visit or when the employee returns to the tab. */ });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { version++; window.removeEventListener('focus', refresh); };
  }, []);
  return hasCharge ? <QuickLinkCard name="My Inventory Charges" path="/my-inventory-charges" icon={<DocumentTextIcon />} /> : null;
}

type QuickLinkId =
  | 'attendance-issue'
  | 'family-visits'
  | 'ntes'
  | 'acknowledgments'
  | 'official-business'
  | 'approvals'
  | 'profile'
  | 'payslips'
  | 'oncall'
  | 'wfh'
  | 'coe'
  | 'schedule'
  | 'leave'
  | 'overtime'
  | 'ticket'
  | 'asset'
  | 'ir'
  | 'jobreq'
  | 'announcements'
  | 'achievements';

interface QuickLinksProps {
    hideCOE?: boolean;
}

const QuickLinks: React.FC<QuickLinksProps> = ({ hideCOE = false }) => {
    const { user } = useAuth();
    const { can, workflowCan, getIrAccess } = usePermissions();
    const irAccess = useMemo(() => getIrAccess(), [getIrAccess]);

    const visibleLinks = useMemo(() => {
        const allQuickLinks: (QuickLinkCardProps & { id: QuickLinkId; allowed: boolean })[] = [
            { id: 'attendance-issue', name: 'Schedule and attendance help', path: '/payroll/clock-in-out?help=1', icon: <CalendarDaysIcon />, allowed: Boolean(user) },
            { id: 'family-visits', name: 'My Benefits', path: '/employees/benefits?tab=my_benefits', icon: <TicketIcon />, allowed: Boolean(user) },
            // Keep access available even after the last assigned request is processed.
            // The center itself only loads the signed-in user's authorized queues.
            { id: 'ntes', name: 'NTEs', path: '/feedback/my-ntes', icon: <DocumentTextIcon />, allowed: Boolean(user) },
            { id: 'acknowledgments', name: 'Pending Acknowledgments', path: '/acknowledgments', icon: <DocumentTextIcon />, allowed: Boolean(user) },
            { id: 'official-business', name: 'Official Business (OB)', path: '/official-business', icon: <DocumentTextIcon />, allowed: Boolean(user) },
            { id: 'approvals', name: 'Approval Center', path: '/approvals', icon: <DocumentTextIcon />, allowed: Boolean(user) },
            { id: 'profile', name: 'My Profile', path: '/my-profile', icon: <UserCircleIcon />, allowed: Boolean(user) },
            { id: 'payslips', name: 'My Payslips', path: '/payroll/payslips', icon: <DocumentTextIcon />, allowed: Boolean(user) },
            { id: 'oncall', name: 'Request On-Call', path: '/dashboard', state: { openManpowerModal: true }, icon: <UserGroupIcon />, allowed: can('Manpower', Permission.Create) && workflowCan('Manpower', Permission.Submit) },
            { id: 'wfh', name: 'Request WFH', path: '/payroll/wfh-requests', state: { openNewModal: true }, icon: <HomeIcon />, allowed: workflowCan('WFH', Permission.Submit) },
            { id: 'coe', name: 'Request COE', path: '/dashboard', state: { openRequestCOE: true }, icon: <DocumentDuplicateIcon />, allowed: !hideCOE && workflowCan('COE', Permission.Submit) },
            { id: 'schedule', name: 'View Schedule', path: '/payroll/my-schedule', icon: <CalendarDaysIcon />, allowed: can('Timekeeping', Permission.View) },
            { id: 'leave', name: 'Request Leave', path: '/payroll/leave', icon: <CalendarIcon />, allowed: workflowCan('Leave', Permission.Submit) },
            { id: 'overtime', name: 'Request Overtime', path: '/payroll/overtime-requests', state: { openNewOTModal: true }, icon: <ClockIcon />, allowed: workflowCan('Overtime', Permission.Submit) },
            { id: 'ticket', name: 'Submit a Ticket', path: '/helpdesk/tickets', state: { openNewTicketModal: true }, icon: <TicketIcon />, allowed: can('Helpdesk', Permission.Create) || can('Helpdesk', Permission.Submit) },
            { id: 'asset', name: 'Request Asset', path: '/employees/asset-management/asset-requests', state: { openRequestAsset: true }, icon: <TagIcon />, allowed: workflowCan('AssetRequests', Permission.Submit) },
            { id: 'ir', name: 'File New IR', path: '/feedback/cases', state: { openNewIrModal: true }, icon: <ExclamationTriangleIcon />, allowed: irAccess.canCreate },
            { id: 'jobreq', name: 'Job Requisition', path: '/recruitment/requisitions', state: { openNewReqModal: true }, icon: <UserPlusIcon />, allowed: can('JobRequisitions' as Resource, Permission.View) && workflowCan('JobRequisitions', Permission.Submit) },
            { id: 'announcements', name: 'View Announcements', path: '/helpdesk/announcements', icon: <MegaphoneIcon />, allowed: can('Announcements', Permission.View) },
            { id: 'achievements', name: 'View Achievements', path: '/my-profile#achievements', icon: <StarIcon />, allowed: can('Awards' as Resource, Permission.View) },
        ];

        if (!user) return [];
        return allQuickLinks.filter(link => link.allowed);

    }, [user, irAccess, can, workflowCan, hideCOE]);

    if (!user) return null;

    return (
        <div className="mb-6">
        <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-3">Quick Links</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            <a href={theftReportPath(user.businessUnitId)} referrerPolicy="no-referrer" rel="noreferrer"
              className="flex flex-col items-center justify-center rounded-lg border-2 border-amber-500 bg-amber-50 p-3 text-center text-amber-950 shadow-sm hover:bg-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 dark:border-amber-400 dark:bg-amber-950 dark:text-amber-100 dark:hover:bg-amber-900">
              <StarIcon /><h3 className="mt-2 text-sm font-bold">{theftMenuLabel}</h3>
              <span className="mt-1 text-xs">Report anonymously</span>
            </a>
            <MyInventoryChargeLink key={user.id} />
            {visibleLinks.map(link => (
            <QuickLinkCard key={link.id} {...link} />
            ))}
        </div>
        </div>
    );
};

export default QuickLinks;

