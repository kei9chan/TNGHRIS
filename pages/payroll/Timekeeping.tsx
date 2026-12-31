import {StaffingCoverage} from '../../components/payroll/StaffingCoverage';
import {HolidayPlanning} from '../../components/payroll/HolidayPlanning';
import {ApprovedContext,useApprovedTime} from '../../components/payroll/ApprovedTime';
import {loadBuilder,saveBuilderShift,mapBuilderAssignment,EmployeeScope} from '../../services/scheduleBuilderService';
import {CompensableWorkPanel} from '../../modules/payroll/ConfirmedPolicyPanels';
import {ScheduleTask} from '../../modules/scheduleCompliance';
import {Link,useSearchParams} from 'react-router-dom';
import {DayStatus,DayTag,dateKey,getDayStatuses,setDayStatus,statusPresets,leaveForDay} from '../../services/scheduleStatuses';
import {mapShiftTemplate} from '../../services/shiftService';
import {scheduleLabel} from '../../services/schedulePolicy';
import {reviewScheduleWeek,reviewScheduleOverride} from '../../services/schedulePublicationService';
import type {SchedulePublication} from '../../services/schedulePublicationService';
import {schedulePublicationSummary} from '../../services/schedulePublicationSummary';
import SchedulePublishReview from '../../components/payroll/SchedulePublishReview';
import SchedulePublicationStatus from '../../components/payroll/SchedulePublicationStatus';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import {isUnitManager} from '../../services/unitSchedules';
import { useAuth } from '../../hooks/useAuth';
import { ShiftTemplate, ShiftAssignment, User, LeaveRequest, LeaveRequestStatus, Permission, OperatingHours, Role, DayTypeTier, StaffingRequirement, ServiceArea } from '../../types';
import { usePermissions } from '../../hooks/usePermissions';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import ShiftDetailModal, { EnrichedAssignmentDetail } from '../../components/payroll/ShiftDetailModal';
import ShiftTemplateModal from '../../components/payroll/ShiftTemplateModal';
import ShiftAssignmentDrawer from '../../components/payroll/ShiftAssignmentDrawer';
import OperatingHoursModal from '../../components/payroll/OperatingHoursModal';
import Toast from '../../components/ui/Toast';
import RoleViewTable from '../../components/payroll/RoleViewTable';
import TimelineView from '../../components/payroll/TimelineView';
import LiveShiftStatusDashboard from '../../components/payroll/LiveShiftStatusDashboard';
import { logActivity } from '../../services/auditService';
import { supabase } from '../../services/supabaseClient';
import { formatEmployeeName } from '../../services/formatEmployeeName';
import {canImportActualAttendance,canViewAllScheduleUnits,presetBusinessUnitId,scopeBusinessUnitId,scopeLabel} from '../../modules/payroll/scheduleScope';

// --- Helper Types ---
interface Gap {
    date: Date;
    role: string;
    areaId: string;
    areaName: string;
    required: number;
    scheduled: number;
    missing: number;
    dayType: DayTypeTier;
    shiftTime?: { start: string; end: string };
}

const manilaToday=()=>new Date(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())+'T00:00:00');

const getStartOfWeek = (date: Date): Date => {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1); // adjust when day is sunday
  d.setHours(0, 0, 0, 0);
  return new Date(d.setDate(diff));
};

const addDays = (date: Date, days: number): Date => {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
};

const dayKeys = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const formatDateRange = (start: Date, end: Date): string => {
    const startMonth = start.toLocaleString('default', { month: 'short' });
    const endMonth = end.toLocaleString('default', { month: 'short' });
    const startDay = start.getDate();
    const endDay = end.getDate();
    const year = start.getFullYear();

    if (startMonth === endMonth) {
        return `${startMonth} ${startDay}-${endDay}, ${year}`;
    } else {
        return `${startMonth} ${startDay} - ${endMonth} ${endDay}, ${year}`;
    }
};

// Mock Demand Logic (Phase 2 Simulation)
const getDayType = (date: Date): DayTypeTier => {
    const day = date.getDay(); // 0 = Sun, 6 = Sat
    if (day === 6) return DayTypeTier.SuperPeak; // Saturday
    if (day === 0 || day === 5) return DayTypeTier.Peak; // Sun, Fri
    return DayTypeTier.OffPeak; // Mon-Thu
};

const PencilIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.5L15.232 5.232z" /></svg>;
const TrashIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>;
const WarningIcon: React.FC<{ tooltip: string }> = ({ tooltip }) => (
    <div className="relative group">
        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-yellow-500" viewBox="0 0 20 20" fill="currentColor">
            <path fillRule="evenodd" d="M8.257 3.099c.763-1.36 2.724-1.36 3.486 0l5.58 9.92c.763 1.36-.217 3.03-1.742 3.03H4.42c-1.525 0-2.505-1.67-1.742-3.03l5.58-9.92zM10 13a1 1 0 110-2 1 1 0 010 2zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clipRule="evenodd" />
        </svg>
        <div className="absolute bottom-full mb-2 w-max max-w-xs bg-gray-800 text-white text-xs rounded py-1 px-2 opacity-0 group-hover:opacity-100 transition-opacity z-10 -translate-x-1/2 left-1/2">
            {tooltip}
        </div>
    </div>
);
const ChevronDownIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" /></svg>;
const ViewGridIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" /></svg>;
const ViewListIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M8.25 6.75h12M8.25 12h12M8.25 17.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 17.25h.007v.008H3.75v-2.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" /></svg>;
const ChartBarIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z" /></svg>;
const SparklesIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09ZM18.259 8.715 18 9.75l-.259-1.035a3.375 3.375 0 0 0-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 0 0 2.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 0 0 2.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 0 0-2.456 2.456ZM16.894 20.567 16.5 21.75l-.394-1.183a2.25 2.25 0 0 0-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 0 0 1.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 0 0 1.423 1.423l1.183.394-1.183.394a2.25 2.25 0 0 0-1.423 1.423Z" /></svg>;
const RectangleGroupIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 7.125C2.25 6.504 2.754 6 3.375 6h6c.621 0 1.125.504 1.125 1.125v3.75c0 .621-.504 1.125-1.125 1.125h-6a1.125 1.125 0 0 1-1.125-1.125v-3.75ZM14.25 8.625c0-.621.504-1.125 1.125-1.125h5.25c.621 0 1.125.504 1.125 1.125v8.25c0 .621-.504 1.125-1.125 1.125h-5.25a1.125 1.125 0 0 1-1.125-1.125v-8.25ZM3.75 16.125c0-.621.504-1.125 1.125-1.125h5.25c.621 0 1.125.504 1.125 1.125v2.25c0 .621-.504 1.125-1.125 1.125h-5.25a1.125 1.125 0 0 1-1.125-1.125v-2.25Z" /></svg>;
const ClipboardIcon = () => <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01" /></svg>;

const Timekeeping: React.FC = () => {
    const [scheduleParams] = useSearchParams();
    const complianceManager = scheduleParams.get('manager') || undefined;
    const requestedWeek = scheduleParams.get('week');
    const requestedEmployee = scheduleParams.get('employee') || undefined;
    const fromReadiness = scheduleParams.get('source') === 'readiness';
    const requestedEmployeeOpened = useRef(false);
    const { user } = useAuth();
    const { can, isSuperAdmin, getAccessibleBusinessUnits } = usePermissions();
    
    const [assignments, commitAssignments] = useState<ShiftAssignment[]>([]);
    const scheduleMutation = useRef(0);
    const setAssignments: React.Dispatch<React.SetStateAction<ShiftAssignment[]>> = value => {
        scheduleMutation.current++;
        commitAssignments(value);
    };
    const savingShift = useRef(false);
    const [shiftSaveError, setShiftSaveError] = useState('');
    const [shiftBusy,setShiftBusy]=useState(false);
    const [builderLoading,setBuilderLoading]=useState(true);
    const [builderError,setBuilderError]=useState('');
    const operationRetry=useRef<null|(()=>Promise<void>)>(null);
    const [failedEmployees,setFailedEmployees]=useState<string[]>([]);
    const [builderRefresh,setBuilderRefresh]=useState(0);
    const [builderPeople,setBuilderPeople]=useState<(User & {canEdit:boolean})[]>([]);
    const [builderContext,setBuilderContext]=useState('');
    const [employeeScope,setEmployeeScope]=useState<EmployeeScope>(()=>{
        if(requestedEmployee)return 'direct';
        try{const saved=sessionStorage.getItem(`schedule-scope:${user?.id}`);return saved==='all'||saved==='direct'||saved?.startsWith('business_unit:')?saved as EmployeeScope:'direct';}catch{return 'direct';}
    });
    useEffect(()=>{try{sessionStorage.setItem(`schedule-scope:${user?.id}`,employeeScope);}catch{}},[employeeScope,user?.id]);
    const [retryShift, setRetryShift] = useState<{employeeId:string;date:Date;templateId:string;scope?:EmployeeScope;week?:string}|null>(null);
    useEffect(()=>{
        if(!retryShift)return;
        const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
        const navigate=(event:MouseEvent)=>{const anchor=(event.target as Element)?.closest?.('a[href]');if(anchor&&!window.confirm('A shift has not been saved. Leave without retrying?')){event.preventDefault();event.stopPropagation();}};
        window.addEventListener('beforeunload',warn);document.addEventListener('click',navigate,true);
        return()=>{window.removeEventListener('beforeunload',warn);document.removeEventListener('click',navigate,true);};
    },[retryShift]);
    const [templates, setTemplates] = useState<ShiftTemplate[]>([]);
    const [flaggedEmployees,setFlaggedEmployees]=useState<string[]>([]);
    const [dayStatuses,setDayStatuses]=useState<DayStatus[]>([]);
    const [selectedStatus,setSelectedStatus]=useState<DayTag|null>(null);
    const [statusRefresh,setStatusRefresh]=useState(0);

    const [businessUnits, setBusinessUnits] = useState<{ id: string; name?: string; code?: string; color?: string }[]>([]);
    const [departments, setDepartments] = useState<{ id: string; name: string; businessUnitId: string }[]>([]);
    const [employees, setEmployees] = useState<User[]>([]);
    const [clockingExemptEmployeeIds, setClockingExemptEmployeeIds] = useState<string[]>([]);
    const [serviceAreas, setServiceAreas] = useState<ServiceArea[]>([]);
    const [staffingRequirements, setStaffingRequirements] = useState<StaffingRequirement[]>([]);
    
    const [viewDate, setViewDate] = useState(() => requestedWeek && /^\d{4}-\d{2}-\d{2}$/.test(requestedWeek) && !Number.isNaN(Date.parse(requestedWeek)) ? new Date(requestedWeek+'T00:00:00') : manilaToday());
    useEffect(()=>{if(requestedWeek&&/^\d{4}-\d{2}-\d{2}$/.test(requestedWeek)&&!Number.isNaN(Date.parse(requestedWeek)))setViewDate(new Date(requestedWeek+'T00:00:00'));},[requestedWeek]);
    const [view, setView] = useState<'grid' | 'role' | 'area' | 'timeline'>('grid');
    const [publicationRows,setPublicationRows]=useState<SchedulePublication[]>([]);
    const [publicationContext,setPublicationContext]=useState('');
    const [reviewIds,setReviewIds]=useState<string[]|null>(null);
    const [publicationLoading,setPublicationLoading]=useState(false);
    const [publicationError,setPublicationError]=useState('');
    const [publicationReason,setPublicationReason]=useState('');
    const [publicationBusy,setPublicationBusy]=useState(false);
    const [publicationRefresh,setPublicationRefresh]=useState(0);
    const [toastInfo, setToastInfo] = useState<{ show: boolean; message: string }>({ show: false, message: '' });

    useEffect(() => {
        const loadReferenceData = async () => {
            const [buRes, deptRes, usersRes, teamRes] = await Promise.all([
                supabase.from('business_units').select('id, name, code, color'),
                supabase.from('departments').select('id, name, business_unit_id'),
                supabase.from('hris_users').select('id, full_name, email, role, status, business_unit, business_unit_id, department, department_id, position, date_hired, reports_to'),
                supabase.rpc('get_schedule_roster_people'),
            ]);

            if (!buRes.error && buRes.data) {
                setBusinessUnits(buRes.data.map((row: any) => ({
                    id: row.id,
                    name: row.name || row.code || row.id,
                    code: row.code || undefined,
                    color: row.color || undefined,
                })));
            }

            if (!deptRes.error && deptRes.data) {
                setDepartments(deptRes.data.map((row: any) => ({
                    id: row.id,
                    name: row.name,
                    businessUnitId: row.business_unit_id,
                })));
            }

            if (teamRes.error) setToastInfo({show:true,message:teamRes.error.message});
            const rosterPeople = Array.from(new Map([...(usersRes.data || []), ...(teamRes.data || [])].map((row:any) => [row.id,row])).values());
            if (rosterPeople.length) {
                setEmployees(rosterPeople.map((row: any) => ({
                    id: row.id,
                    name: formatEmployeeName(row.full_name || row.email || 'Unknown'),
                    email: row.email || '',
                    role: row.role || Role.Employee,
                    department: row.department || '',
                    businessUnit: row.business_unit || '',
                    departmentId: row.department_id || undefined,
                    businessUnitId: row.business_unit_id || undefined,
                    reportsTo: row.reports_to || undefined,
                    status: String(row.status).toLowerCase() === 'active' ? 'Active' : 'Inactive',
                    isPhotoEnrolled: false,
                    dateHired: row.date_hired ? new Date(row.date_hired) : new Date(),
                    position: row.position || '',
                } as User)));
            }


        };

        loadReferenceData();
    }, [user?.id, user?.role]);

    // --- Permission Logic ---
    const isHrPresetEditor = !!user && [user.role, ...(user.roles ?? [])].some(role => role === Role.Admin || role === Role.HRStaff || role === Role.HRManager);
    const hasGlobalScheduleView=canViewAllScheduleUnits(user);
    const accessibleBus = useMemo(() => {
        if (hasGlobalScheduleView) return businessUnits;
        const existing = getAccessibleBusinessUnits(businessUnits as any);
        if (!user) return existing;
        const teamBus = new Set(employees.filter(e => e.reportsTo === user.id || e.id === user.id).map(e => e.businessUnitId));
        return businessUnits.filter(b => existing.some(x => x.id === b.id) || teamBus.has(b.id));
    }, [user, hasGlobalScheduleView, getAccessibleBusinessUnits, businessUnits, employees]);
    const [selectedBuId, setSelectedBuId] = useState<string>('all');
    const payrollUnitApplied=useRef('');
    useEffect(()=>{
        const requested=scheduleParams.get('businessUnit');
        if(scheduleParams.get('source')!=='payroll'||!requested||payrollUnitApplied.current===requested)return;
        const matches=accessibleBus.filter(b=>b.name===requested);
        if(matches.length!==1)return;
        payrollUnitApplied.current=requested;
        setEmployeeScope(`business_unit:${matches[0].id}`);
        setSelectedBuId(matches[0].id);
    },[scheduleParams,accessibleBus]);
    const [departmentFilter, setDepartmentFilter] = useState<string>('all');

    useEffect(()=>{
        if(!requestedEmployee)return;
        const target=employees.find(employee=>employee.id===requestedEmployee);
        if(!target)return;
        if(target.businessUnitId)setEmployeeScope(`business_unit:${target.businessUnitId}`);
        setDepartmentFilter('all');
        if(target.businessUnitId)setSelectedBuId(target.businessUnitId);
    },[requestedEmployee,employees]);

    const canView = useMemo(() => can('Timekeeping', Permission.View), [can]);

    useEffect(() => {
        if (accessibleBus.length === 0) {
            return;
        }
        if (selectedBuId === 'all') {
            return;
        }
        if (!accessibleBus.find(b => b.id === selectedBuId)) {
            // Default to the first accessible BU if current selection is invalid or empty
            setSelectedBuId(accessibleBus[0].id);
        }
    }, [accessibleBus, selectedBuId]);

    useEffect(() => {
        const loadWorkforcePlanningData = async () => {
            if (!selectedBuId) return;
            const areaQuery = supabase
                .from('service_areas')
                .select('id, business_unit_id, name, capacity, description');
            const reqQuery = supabase
                .from('staffing_requirements')
                .select('id, area_id, business_unit_id, day_type_tier, role, min_count, start_time, end_time');

            if (selectedBuId !== 'all') {
                areaQuery.eq('business_unit_id', selectedBuId);
                reqQuery.eq('business_unit_id', selectedBuId);
            }

            const [areaRes, reqRes] = await Promise.all([areaQuery, reqQuery]);

            if (!areaRes.error && areaRes.data) {
                setServiceAreas(areaRes.data.map((row: any) => ({
                    id: row.id,
                    businessUnitId: row.business_unit_id,
                    name: row.name,
                    capacity: row.capacity ?? 0,
                    description: row.description || undefined,
                })));
            } else {
                setServiceAreas([]);
            }

            if (!reqRes.error && reqRes.data) {
                setStaffingRequirements(reqRes.data.map((row: any) => ({
                    id: row.id,
                    areaId: row.area_id,
                    role: row.role,
                    dayTypeTier: row.day_type_tier as DayTypeTier,
                    minCount: row.min_count ?? 1,
                    startTime: row.start_time || undefined,
                    endTime: row.end_time || undefined,
                })));
            } else {
                setStaffingRequirements([]);
            }
        };

        loadWorkforcePlanningData();
    }, [selectedBuId]);

    const canEditOwnBU = useMemo(() => user ? user.role === Role.BusinessUnitManager : false, [user]);
    const userBu = useMemo(() => {
        if (!user) return undefined;
        return businessUnits.find(bu => bu.id === user.businessUnitId) ?? businessUnits.find(bu => bu.name === user.businessUnit);
    }, [user, businessUnits]);
    const userBuId = useMemo(() => userBu?.id, [userBu]);
    const [chosenPresetUnit,setChosenPresetUnit]=useState('');
    const presetUnitId=presetBusinessUnitId(selectedBuId,chosenPresetUnit,userBuId,accessibleBus);

    // Team Manager Logic
    const isTeamManager = useMemo(() => {
        if (!user) return false;
        return user.role === Role.Manager || employees.some(e => e.status === 'Active' && e.reportsTo === user.id);
    }, [user, employees]);

    const isScheduleEditable = useMemo(() => {
        if (!user) return false;
        if (isSuperAdmin() || can('Timekeeping', Permission.Edit)) return true;
        // Fallback for BUM who might not have generic 'Edit' perm on global Timekeeping but owns their BU
        if (canEditOwnBU && selectedBuId === userBuId) return true;
        // Allow team managers to edit
        if (isTeamManager) return true;
        return false;
    }, [user, userBuId, canEditOwnBU, selectedBuId, can, isSuperAdmin, isTeamManager]);
    const isPresetEditable = isHrPresetEditor || isScheduleEditable;
    // --- End Permission Logic ---

    // Business Hours state
    const [operatingHours, setOperatingHours] = useState<OperatingHours | null>(null);
    const [isHoursModalOpen, setIsHoursModalOpen] = useState(false);

    const toDateOnly = (d: Date) => {
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };


    // Drawer for assigning shifts
    const [drawerState, setDrawerState] = useState<{ open: boolean; employee: User | null; date: Date | null }>({ open: false, employee: null, date: null });
    // Modal for viewing assigned shift details
    const [detailModalState, setDetailModalState] = useState<{ open: boolean; assignment: ShiftAssignment | null }>({ open: false, assignment: null });
    // Modal for editing/creating shift templates (presets)
    const [templateModalState, setTemplateModalState] = useState<{ open: boolean; template: ShiftTemplate | null }>({ open: false, template: null });

    const [suggestedAssignments, setSuggestedAssignments] = useState<ShiftAssignment[]>([]);
    
    const weekStart = useMemo(() => getStartOfWeek(viewDate), [viewDate]);
    const weekDates = Array.from({ length: 7 }).map((_, i) => addDays(weekStart, i));

    // Clocking exemptions that cover the complete displayed week also do not
    // require a schedule in the weekly roster. Keep this as a scoped RPC so
    // managers never need direct read access to exemption records.
    useEffect(() => {
        let active = true;
        const ids = employees.map(employee => employee.id);
        if (!ids.length) {
            setClockingExemptEmployeeIds([]);
            return () => { active = false; };
        }
        supabase.rpc('get_schedule_clocking_exemptions', {
            p_employees: ids,
            p_week: toDateOnly(weekStart),
        }).then(({ data, error }) => {
            if (!active) return;
            if (error) {
                setClockingExemptEmployeeIds([]);
                setToastInfo({ show: true, message: error.message });
                return;
            }
            setClockingExemptEmployeeIds(Array.isArray(data) ? data.filter((id): id is string => typeof id === 'string') : []);
        });
        return () => { active = false; };
    }, [employees, weekStart, user?.id]);

    // Fetch operating hours for the selected BU
    useEffect(() => {
        if (!selectedBuId || selectedBuId === 'all') {
            setOperatingHours(null);
            return;
        }

        const loadHours = async () => {
            const { data, error } = await supabase
                .from('operating_hours')
                .select('day_of_week, open_time, close_time')
                .eq('business_unit_id', selectedBuId);

            if (error || !data) {
                setOperatingHours(null);
                return;
            }

            const hours: OperatingHours['hours'] = {};
            dayKeys.forEach((day) => {
                hours[day] = { open: '00:00', close: '00:00' };
            });

            data.forEach((row: any) => {
                const key = dayKeys[row.day_of_week];
                if (key) {
                    hours[key] = {
                        open: (row.open_time || '00:00').toString().slice(0, 5),
                        close: (row.close_time || '00:00').toString().slice(0, 5),
                    };
                }
            });

            setOperatingHours({ businessUnitId: selectedBuId, hours });
        };

        loadHours();
    }, [selectedBuId]);

    useEffect(() => {
        if (!selectedBuId) {
            setAssignments([]);

            return;
        }

        let active = true;
        let inFlight = false;
        let lastLoaded = 0;
        const loadScheduleData = async () => {
            if (savingShift.current || inFlight) return;
            inFlight = true;
            const mutation = scheduleMutation.current;
            try {
            const assignmentRes=await loadBuilder(employeeScope,toDateOnly(weekStart)).then(data=>({data,error:null})).catch(error=>({data:null,error}));
            if (!active || mutation !== scheduleMutation.current || savingShift.current) return;
            lastLoaded=Date.now();
            setBuilderLoading(false);
            if(assignmentRes.error){setBuilderError(assignmentRes.error.message);}
            else if(assignmentRes.data){
                const snapshot=assignmentRes.data;
                if(!operationRetry.current)setBuilderError('');
                setBuilderContext(`${user?.id}:${employeeScope}:${toDateOnly(weekStart)}`);
                setBuilderPeople(snapshot.people.map((row:any)=>({id:row.id,name:formatEmployeeName(row.full_name||'Employee'),role:row.role,status:row.status==='Active'?'Active':'Inactive',dateHired:row.date_hired?new Date(`${row.date_hired}T00:00:00`):undefined,endDate:row.end_date?new Date(`${row.end_date}T00:00:00`):undefined,businessUnitId:row.business_unit_id,businessUnit:row.business_unit,departmentId:row.department_id,department:row.department,position:row.position,reportsTo:row.reports_to,canEdit:row.can_edit===true} as User & {canEdit:boolean})));
                setAssignments(snapshot.assignments.map(mapBuilderAssignment));
                setDayStatuses(snapshot.statuses);
                if (Array.isArray(snapshot.templates)) setTemplates(snapshot.templates.map(mapShiftTemplate));
            }
            } finally { inFlight=false; }
        };

        if(!savingShift.current){setBuilderLoading(true);void loadScheduleData();}
        const refreshOnReturn=()=>{if(document.visibilityState==='visible'&&Date.now()-lastLoaded>60_000)void loadScheduleData();};
        const timer=setInterval(()=>{if(document.visibilityState==='visible')void loadScheduleData();},120000);
        document.addEventListener('visibilitychange',refreshOnReturn);
        return()=>{active=false;clearInterval(timer);document.removeEventListener('visibilitychange',refreshOnReturn);};
    }, [weekStart,employeeScope,builderRefresh,statusRefresh,user?.id]);

    const {leaves,badges,notice:approvalNotice}=useApprovedTime(user?.id||'',selectedBuId?employeeScope:'',toDateOnly(weekStart),builderRefresh+':'+statusRefresh);

    // --- GAP ANALYSIS ENGINE (New in Phase 3) ---
    const gaps = useMemo<Gap[]>(() => {
        if (!selectedBuId || selectedBuId === 'all') return [];

        const calculatedGaps: Gap[] = [];
        
        weekDates.forEach(date => {
            const dayType = getDayType(date);
            
            // Filter requirements for this day type & BU
            const requirements = staffingRequirements.filter(r => {
                const area = serviceAreas.find(a => a.id === r.areaId);
                return area?.businessUnitId === selectedBuId && r.dayTypeTier === dayType;
            });

            requirements.forEach(req => {
                const area = serviceAreas.find(a => a.id === req.areaId);
                if (!area) return;

                // Count assigned staff for this role/date
                const scheduledCount = assignments.filter(a => {
                    const emp = employees.find(u => u.id === a.employeeId);
                    const isDate = new Date(a.date).toDateString() === date.toDateString();
                    // Simple matching by role name. In real app, map position IDs
                    const isRole = emp?.position === req.role;
                    // Check if assignment is linked to area (or assume if role matches it counts)
                    // For strictness: a.assignedAreaId === req.areaId. For MVP: role match.
                    return isDate && isRole && (templates.find(t=>t.id===a.shiftTemplateId)?.scheduleKind??'work')==='work';
                }).length;

                if (scheduledCount < req.minCount) {
                    calculatedGaps.push({
                        date: date,
                        role: req.role,
                        areaId: req.areaId,
                        areaName: area.name,
                        required: req.minCount,
                        scheduled: scheduledCount,
                        missing: req.minCount - scheduledCount,
                        dayType: dayType,
                        shiftTime: { start: req.startTime || '10:00', end: req.endTime || '19:00' }
                    });
                }
            });
        });

        return calculatedGaps;
    }, [selectedBuId, weekDates, assignments, staffingRequirements, serviceAreas, employees, templates]);


    // Smart Carry-Over Logic
    const isSuggested = useMemo(() => {
        const currentWeekKey = weekStart.toISOString().split('T')[0];
        return suggestedAssignments.some(sa => getStartOfWeek(new Date(sa.date)).toISOString().split('T')[0] === currentWeekKey);
    }, [suggestedAssignments, weekStart]);

    useEffect(() => {
        if (!isScheduleEditable) return; 
        const hasAssignmentsThisWeek = assignments.some(a => {
            const assignmentWeekStart = getStartOfWeek(new Date(a.date));
            return assignmentWeekStart.getTime() === weekStart.getTime();
        });

        if (!hasAssignmentsThisWeek && !isSuggested) {
            const prevWeekStart = addDays(weekStart, -7);
            const prevWeekEnd = addDays(prevWeekStart, 6);

            const prevWeekAssignments = assignments.filter(a => {
                const assignmentDate = new Date(a.date);
                return assignmentDate >= prevWeekStart && assignmentDate <= prevWeekEnd;
            });

            if (prevWeekAssignments.length > 0) {
                const newSuggestions = prevWeekAssignments.map(a => ({
                    ...a,
                    id: `suggested-${a.id}-${Date.now()}`,
                    date: addDays(new Date(a.date), 7),
                }));
                setSuggestedAssignments(prev => [...prev, ...newSuggestions]);
            }
        }
    }, [weekStart, assignments, isSuggested, isScheduleEditable]);
    
    const departmentsInSelectedBu = useMemo(() => {
        if (selectedBuId === 'all') {
            return departments;
        }
        return departments.filter(d => d.businessUnitId === selectedBuId);
    }, [selectedBuId, departments]);

    useEffect(() => {
        setDepartmentFilter('all');
    }, [selectedBuId]);

    const scopedEmployees = useMemo(() => {
        if (complianceManager) return employees.filter(u=>u.status==='Active'&&u.reportsTo===complianceManager).sort((a,b)=>a.name.localeCompare(b.name));
        let filtered = selectedBuId === 'all'
            ? employees.filter(u => u.status === 'Active')
            : employees.filter(u => u.businessUnitId === selectedBuId && u.status === 'Active');

        if (departmentFilter !== 'all') {
            filtered = filtered.filter(u => u.departmentId === departmentFilter);
        }
        if (user) {
            const broadViewRoles = new Set<Role>([
                Role.Admin,
                Role.HRManager,
                Role.HRStaff,
                Role.BOD,
                Role.GeneralManager,
                Role.OperationsDirector,
                Role.BusinessUnitManager,
            ]);

            if (user.role === Role.BusinessUnitManager) {
                filtered = filtered.filter(u => u.businessUnitId === user.businessUnitId || u.reportsTo === user.id);
            } else if (user.role === Role.Manager) {
                filtered = filtered.filter(u => u.id === user.id || u.reportsTo === user.id);
            } else if (user.role === Role.Employee) {
                filtered = filtered.filter(u => u.id === user.id || u.reportsTo === user.id);
            } else if (!broadViewRoles.has(user.role)) {
                // Safety fallback for unknown roles: show only self.
                filtered = filtered.filter(u => u.id === user.id || u.reportsTo === user.id);
            }
        }
        return filtered.sort((a,b) => a.name.localeCompare(b.name));
    }, [selectedBuId, departmentFilter, employees, user, complianceManager]);

    const builderIsCurrent=builderContext===`${user?.id}:${employeeScope}:${toDateOnly(weekStart)}`;
    const employeesInBU=useMemo(()=>!builderIsCurrent?[]:builderPeople.filter(e=>
      (selectedBuId==='all'||e.businessUnitId===selectedBuId)&&
      (departmentFilter==='all'||e.departmentId===departmentFilter)&&
      (!requestedEmployee||e.id===requestedEmployee)&&
      !clockingExemptEmployeeIds.includes(e.id)),[builderIsCurrent,builderPeople,employeeScope,selectedBuId,departmentFilter,requestedEmployee,clockingExemptEmployeeIds]);
    const canEditEmployee=(id:string)=>builderIsCurrent&&!builderLoading&&!shiftBusy&&builderPeople.some(e=>e.id===id&&e.canEdit);
    // Use the server's roster permission, not a transient loading/busy flag.
    // The bulk copy button handles loading separately so it never sends [].
    const editableEmployees=employeesInBU.filter(e=>e.canEdit);
    const displayAssignments=retryShift&&shiftSaveError?[...assignments.filter(a=>!(a.employeeId===retryShift.employeeId&&toDateOnly(new Date(a.date))===toDateOnly(retryShift.date))),{id:'unsaved-selection',employeeId:retryShift.employeeId,date:retryShift.date,shiftTemplateId:retryShift.templateId,locationId:'OFFICE-MAIN'}]:assignments;
    const employeeStates=Object.fromEntries(employeesInBU.map(e=>{
      const row=publicationRows.find(r=>r.employeeId===e.id);
      const saved=assignments.some(a=>a.employeeId===e.id&&toDateOnly(new Date(a.date))>=toDateOnly(weekStart)&&toDateOnly(new Date(a.date))<=toDateOnly(addDays(weekStart,6)))||dayStatuses.some(d=>d.employee_id===e.id&&d.work_date>=toDateOnly(weekStart)&&d.work_date<=toDateOnly(addDays(weekStart,6)));
      const failed=shiftSaveError&&retryShift?.employeeId===e.id&&toDateOnly(retryShift.date)>=toDateOnly(weekStart)&&toDateOnly(retryShift.date)<=toDateOnly(addDays(weekStart,6));
      const state=failed||failedEmployees.includes(e.id)?'Save failed — Retry':!builderIsCurrent||builderLoading||publicationLoading?'Checking saved schedule…':row?.pending?'Submitted':row?.published?'Published':(row as any)?.ready?'Ready for review':saved?'Draft saved':'Missing schedule';
      return [e.id,e.status==='Inactive'?`Separated · ${state}`:state];
    }));

    const publicationDataKey=JSON.stringify([assignments.map(a=>[a.id,a.shiftTemplateId]),dayStatuses.map(d=>[d.id,d.revision])]);
    const publicationEmployeeKey=employeesInBU.map(e=>e.id).sort().join(',');
    const publicationTemplateKey=JSON.stringify(templates.map(t=>[t.id,t.name,t.startTime,t.endTime,t.isFlexible,t.minHoursPerDay]));
    const publicationRequestKey=JSON.stringify([user?.id,publicationEmployeeKey,publicationDataKey,publicationTemplateKey,toDateOnly(weekStart),publicationRefresh,builderRefresh]);
    const publicationSummary=schedulePublicationSummary(publicationRows,employeesInBU.length);
    const publicationChecking=publicationLoading||!builderIsCurrent||publicationContext!==publicationRequestKey;
    useEffect(()=>{let active=true;setPublicationRows([]);setPublicationError('');setPublicationLoading(true);
      const ids=publicationEmployeeKey?publicationEmployeeKey.split(','):[];
      reviewScheduleWeek(ids,toDateOnly(weekStart)).then(rows=>{if(active){setPublicationRows(rows);setPublicationContext(publicationRequestKey);}}).catch(e=>{if(active){setPublicationError(e.message);setPublicationContext(publicationRequestKey);}}).finally(()=>{if(active)setPublicationLoading(false);});return()=>{active=false;};
    },[publicationEmployeeKey,publicationDataKey,weekStart,templates,publicationRefresh,builderRefresh,user?.id]);
    useEffect(()=>{setReviewIds(null);},[publicationEmployeeKey,weekStart]);
    const handleReviewSchedule=async(id:string,approve:boolean)=>{
      if(publicationReason.trim().length<3){setToastInfo({show:true,message:'Enter an override review note in Advanced schedule versions.'});return;}
      setPublicationBusy(true);try{await reviewScheduleOverride(id,approve,publicationReason);setPublicationRefresh(v=>v+1);setToastInfo({show:true,message:approve?'Override approved. HR must submit the linked timekeeping version.':'Override rejected; the effective version is retained.'});}catch(e){setToastInfo({show:true,message:(e as Error).message});}finally{setPublicationBusy(false);}
    };

     const employeesByRole = useMemo(() => {
      const grouped: Record<string, User[]> = {};
      employeesInBU.forEach(employee => {
        const role = employee.position || 'Uncategorized';
        if (!grouped[role]) {
          grouped[role] = [];
        }
        grouped[role].push(employee);
      });
      return grouped;
    }, [employeesInBU]);

    // Map employees to areas for the 'area' view
    const employeesByArea = useMemo(() => {
        const grouped: Record<string, User[]> = {};
        // Map Position -> Area Name
        const roleToArea = new Map<string, string>();
        
        // Filter requirements for current BU first to ensure correct mapping context
        const buRequirements = staffingRequirements.filter(r => {
             const area = serviceAreas.find(a => a.id === r.areaId);
             return area?.businessUnitId === selectedBuId;
        });

        buRequirements.forEach(req => {
            const area = serviceAreas.find(a => a.id === req.areaId);
            if (area) roleToArea.set(req.role, area.name);
        });

        employeesInBU.forEach(employee => {
            const role = employee.position || 'Uncategorized';
            const areaName = roleToArea.get(role) || 'General / Unassigned';
            
            if (!grouped[areaName]) {
                grouped[areaName] = [];
            }
            grouped[areaName].push(employee);
        });
        
        return grouped;
    }, [employeesInBU, selectedBuId, staffingRequirements, serviceAreas]);
    
    const validationStatus = useMemo(() => {
        if (!operatingHours) return {};
        const status: Record<string, { opening: boolean; closing: boolean; tooltip: string }> = {};

        weekDates.forEach(date => {
            const dayKey = date.toLocaleDateString('en-US', { weekday: 'short' });
            const dayHours = operatingHours.hours[dayKey];
            if (!dayHours || (dayHours.open === '00:00' && dayHours.close === '00:00')) {
                status[dayKey] = { opening: true, closing: true, tooltip: '' };
                return;
            }

            const assignmentsForDay = assignments.filter(a => new Date(a.date).toDateString() === date.toDateString());
            const shiftsForDay = assignmentsForDay.map(a => templates.find(t => t.id === a.shiftTemplateId)).filter(Boolean) as ShiftTemplate[];
            
            const isOpeningCovered = shiftsForDay.some(s => s.startTime === dayHours.open);
            const isClosingCovered = shiftsForDay.some(s => s.endTime === dayHours.close);

            let tooltips: string[] = [];
            if (!isOpeningCovered) tooltips.push('Missing opening shift coverage.');
            if (!isClosingCovered) tooltips.push('Missing closing shift coverage.');

            status[dayKey] = {
                opening: isOpeningCovered,
                closing: isClosingCovered,
                tooltip: tooltips.join(' ')
            };
        });
        return status;
    }, [operatingHours, weekDates, assignments, templates]);


    const runScheduleOperation=async(label:string,ids:string[],operation:()=>Promise<void|false>)=>{
        if(savingShift.current||retryShift)return;
        if(ids.some(id=>!canEditEmployee(id))){setBuilderError('You cannot edit these employees in the selected scope.');return;}
        const retry=()=>runScheduleOperation(label,ids,operation);
        operationRetry.current=retry;savingShift.current=true;setShiftBusy(true);scheduleMutation.current++;
        setBuilderError('');setFailedEmployees([]);
        try{
            if(await operation()===false){operationRetry.current=null;return;}
            const snapshot=await loadBuilder(employeeScope,toDateOnly(weekStart));
            setAssignments(snapshot.assignments.map(mapBuilderAssignment));setDayStatuses(snapshot.statuses);
            setPublicationRefresh(v=>v+1);operationRetry.current=null;
            setToastInfo({show:true,message:label});handleCloseDrawer();handleCloseDetailModal();
        }catch(e){setBuilderError((e as Error).message||'Schedule was not saved. Please retry.');setFailedEmployees(ids);}
        finally{savingShift.current=false;setShiftBusy(false);scheduleMutation.current++;}
    };
    const applyDayStatus=async(employee:User,date:Date,tag:DayTag|null)=>{
      if(!canEditEmployee(employee.id)||savingShift.current)return;
      const suspension=tag==='suspended'||dayStatuses.some(s=>s.employee_id===employee.id&&s.work_date===toDateOnly(date)&&s.tag==='suspended');
      const reason=suspension?window.prompt('Reason for this suspension status change (at least 3 characters):'):undefined;
      if(suspension&&(!reason||reason.trim().length<3))return;
      await runScheduleOperation('Schedule saved',[employee.id],async()=>{
        const saved=await getDayStatuses([employee.id],toDateOnly(date),toDateOnly(date));
        if((saved.find(s=>s.work_date===toDateOnly(date))?.tag??null)!==tag)await setDayStatus(employee.id,toDateOnly(date),tag,reason||undefined);
      });
    };
    useEffect(()=>{let active=true;const load=async()=>{const {data}=await supabase.rpc('get_attendance_review');if(active&&data)setFlaggedEmployees([...new Set<string>((data.flags??[]).filter((f:any)=>f.status==='review').map((f:any)=>f.employee_id))]);};void load();const t=setInterval(()=>{if(document.visibilityState==='visible')void load();},60000);return()=>{active=false;clearInterval(t);};},[user?.id]);
    const handleOpenDrawer = (employee: User, date: Date) => {
        if (!canEditEmployee(employee.id)||retryShift) return;
        if ((employee.dateHired&&toDateOnly(date)<toDateOnly(employee.dateHired))||(employee.endDate&&toDateOnly(date)>toDateOnly(employee.endDate))) return;
        if(selectedStatus){void applyDayStatus(employee,date,selectedStatus);return;}
        // Special Check: If user is a manager (and lacks global edit rights), they can only edit their own team
        if (isTeamManager && !can('Timekeeping', Permission.Edit) && user && employee.department !== user.department && employee.reportsTo !== user.id) {
            setToastInfo({ show: true, message: `You can only manage schedules for your direct team or department.` });
            return;
        }

        setDrawerState({
            open: true,
            employee,
            date,
        });
    };

    useEffect(()=>{
        if(requestedEmployeeOpened.current||!requestedEmployee||!requestedWeek||builderLoading||!builderIsCurrent)return;
        const employee=employeesInBU.find(item=>item.id===requestedEmployee);
        if(!employee||!canEditEmployee(employee.id))return;
        requestedEmployeeOpened.current=true;
        handleOpenDrawer(employee,new Date(`${requestedWeek}T12:00:00`));
    },[requestedEmployee,requestedWeek,builderLoading,builderIsCurrent,employeesInBU]);
    
    const handleCloseDrawer = () => setDrawerState({ open: false, employee: null, date: null });

    const resolveAssignmentBuId = (employeeId: string) => {
        const employee = builderPeople.find(e => e.id === employeeId);
        return employee?.businessUnitId || null;
    };

    const hasScopedPreset = (employeeId: string, templateId: string) => {
        const buId = builderPeople.find(e => e.id === employeeId)?.businessUnitId;
        return !!buId && templates.some(t => t.id === templateId && t.canUse !== false && t.businessUnitId === buId);
    };

    const handleSaveShift = async (employeeId: string, date: Date, templateId: string) => {
        if(savingShift.current)return;
        if(!canEditEmployee(employeeId)){setShiftSaveError('You cannot edit this employee in the current scope.');return;}
        const scope=retryShift?.scope??employeeScope;
        const week=retryShift?.week??toDateOnly(weekStart);
        savingShift.current=true;setShiftBusy(true);scheduleMutation.current++;
        setShiftSaveError('');setRetryShift({employeeId,date,templateId,scope,week});
        try{
            const leave=leaveForDay(leaves,employeeId,date);
            if(leave&&leave.durationDays!==0.5&&!leave.startTime&&!leave.endTime)throw new Error('Approved leave covers this day. Use the existing leave workflow to change it.');
            const existing=assignments.find(a=>a.employeeId===employeeId&&toDateOnly(new Date(a.date))===toDateOnly(date));
            const snapshot=await saveBuilderShift(scope,week,employeeId,toDateOnly(date),templateId,existing);
            setAssignments(snapshot.assignments.map(mapBuilderAssignment));setDayStatuses(snapshot.statuses);
            setPublicationRefresh(v=>v+1);setRetryShift(null);
            handleCloseDrawer();setToastInfo({show:true,message:'Schedule saved'});
            void logActivity(user,'UPDATE','ShiftAssignment',employeeId,`Schedule saved for ${toDateOnly(date)}`);
        }catch(error){setShiftSaveError((error as Error).message||'Schedule was not saved. Please retry.');}
        finally{savingShift.current=false;setShiftBusy(false);scheduleMutation.current++;}
    };

    const handleOpenDetailModal = (assignment: ShiftAssignment) => {
         // Check permissions before allowing detail view actions if restricted
         const employee = employees.find(u => u.id === assignment.employeeId);
         if (isTeamManager && !can('Timekeeping', Permission.Edit) && user && employee && employee.department !== user.department) {
             // They can view but not edit/delete. The modal handles isEditable prop.
             // We need to pass down a specific isEditable flag for this specific assignment?
             // For simplicity, the modal uses the page-wide `isEditable` flag. 
             // We should ideally refine `isEditable` in the render to be per-item, but `ShiftDetailModal` logic is simpler.
             // Let's rely on the modal's `isEditable` prop which we can override here.
             setDetailModalState({ open: true, assignment });
             return;
         }

        setDetailModalState({ open: true, assignment });
    };

    const handleCloseDetailModal = () => {
        setDetailModalState({ open: false, assignment: null });
    };

    const handleDeleteShift=async(assignmentId:string)=>{
      const target=assignments.find(a=>a.id===assignmentId);
      if(!target||!canEditEmployee(target.employeeId)||savingShift.current)return;
      if(!window.confirm('Delete the shift for this day?'))return;
      await runScheduleOperation('Schedule saved',[target.employeeId],async()=>{
        const {error}=await supabase.from('shift_assignments').delete().eq('id',assignmentId);
        if(error)throw error;
        const {data,error:readError}=await supabase.from('shift_assignments').select('id').eq('id',assignmentId);
        if(readError)throw readError;if(data?.length)throw new Error('Permission denied: the shift could not be deleted.');
      });
    };

    const handleChangeShift = (assignment: ShiftAssignment) => {
        const employee = builderPeople.find(u => u.id === assignment.employeeId);
        if (employee) {
            handleCloseDetailModal();
            setTimeout(() => {
                handleOpenDrawer(employee, new Date(assignment.date));
            }, 150);
        }
    };
    
    const copyRemaining = async (assignmentToCopy: ShiftAssignment) => {
        const { employeeId, shiftTemplateId, date } = assignmentToCopy;
        if (!hasScopedPreset(employeeId, shiftTemplateId)) throw new Error('Select a current business-unit preset before copying.');
        const freshStatuses = await getDayStatuses([employeeId], toDateOnly(weekStart), toDateOnly(addDays(weekStart,6)));
        const {data: savedShifts,error: readError} = await supabase.from('shift_assignments').select('date').eq('employee_id',employeeId).gte('date',toDateOnly(weekStart)).lte('date',toDateOnly(addDays(weekStart,6)));
        if(readError) throw readError;
        const startDate = new Date(date);
        const dayOfWeek = startDate.getDay();
        const weekDayIndex = dayOfWeek === 0 ? 6 : dayOfWeek - 1;

        const newAssignments: ShiftAssignment[] = [];

        for (let i = weekDayIndex + 1; i < 7; i++) {
            const targetDate = weekDates[i];
            
            const existingAssignmentIndex = assignments.findIndex(a => a.employeeId === employeeId && new Date(a.date).toDateString() === targetDate.toDateString());
            const existingLeave = leaveForDay(leaves, employeeId, targetDate);
            
            if (existingAssignmentIndex === -1 && !existingLeave
                && !savedShifts?.some(a=>a.date===toDateOnly(targetDate))
                && !freshStatuses.some(d=>d.work_date===toDateOnly(targetDate)&&d.tag)) {
                newAssignments.push({
                    id: `SA-COPY-${Date.now()}-${i}`,
                    employeeId,
                    date: targetDate,
                    shiftTemplateId,
                    locationId: assignmentToCopy.locationId,
                    assignedAreaId: assignmentToCopy.assignedAreaId,
                });
            }
        }
        
        if (newAssignments.length > 0) {
            if(!window.confirm(`Copy this schedule to ${newAssignments.length} remaining unscheduled day(s): ${newAssignments.map(a=>toDateOnly(new Date(a.date))).join(', ')}? Existing shifts, leave, and day statuses will be kept. Review and publish afterward.`)) return false;
            const payloads = newAssignments.map(a => {
                const emp = employees.find(e => e.id === a.employeeId);
                const resolvedBuId = resolveAssignmentBuId(a.employeeId);
                return {
                    employee_id: a.employeeId,
                    shift_template_id: a.shiftTemplateId,
                    date: toDateOnly(a.date),
                    business_unit_id: resolvedBuId,
                    department_id: emp?.departmentId || null,
                    assigned_area_id: a.assignedAreaId || null,
                    created_by: user?.id || null,
                };
            });

            const { data, error } = await supabase
                .from('shift_assignments')
                .insert(payloads)
                .select('id, employee_id, shift_template_id, date, assigned_area_id');

            if(error || !data || data.length !== payloads.length) throw new Error(error?.message || 'Could not verify all copied shifts. Refresh before retrying.');

            logActivity(user, 'CREATE', 'ShiftAssignment', 'batch', `Copied shift to rest of week for employee ${employeeId}`);
        }
    };
    const handleCopyWeek=(assignment:ShiftAssignment)=>runScheduleOperation('Schedule saved',[assignment.employeeId],()=>copyRemaining(assignment));

    const copyWeek=(ids:string[])=>{
      if(!ids.length){setBuilderError('No editable employees are loaded for this view. Wait for schedules to finish loading or choose a team.');return;}
      return runScheduleOperation('Schedule saved',ids,async()=>{
      const {error}=await supabase.rpc('copy_schedule_week_with_statuses',{p_employees:ids,p_week:toDateOnly(weekStart)});
      if(error)throw error;
      });
    };
    const handleCopyLastWeekSchedule=async(employeeId:string)=>{if(isScheduleEditable&&window.confirm('Copy last week’s shifts and recurring status tags over this employee’s current draft week?'))await copyWeek([employeeId]);};
    const handleCopyPreviousWeekAll=async()=>{if(isScheduleEditable&&window.confirm('Copy last week’s shifts and recurring status tags over the displayed employees’ current draft week?'))await copyWeek(editableEmployees.map(e=>e.id));};

    const handleSaveTemplate = async (templateData: ShiftTemplate) => {
        if (!isPresetEditable) return;
        const resolvedBuId = templateData.businessUnitId && templateData.businessUnitId !== 'all'
            ? templateData.businessUnitId
            : presetUnitId;
        if (!resolvedBuId) { setToastInfo({show:true,message:'Select a business unit before creating a preset.'}); return; }
        const payload = {
            created_by: user?.id,
            name: templateData.name,start_time:templateData.startTime,end_time:templateData.endTime,
            break_minutes:templateData.scheduleKind==='rest'||templateData.scheduleKind==='no_schedule'?0:60,
            grace_period_minutes:5,business_unit_id:resolvedBuId,color:templateData.color,
            is_flexible:templateData.isFlexible??false,min_hours_per_day:templateData.minHoursPerDay??null,min_days_per_week:templateData.minDaysPerWeek??null,
            end_day_offset:templateData.endDayOffset??null,paid_minutes:templateData.paidMinutes??null,schedule_kind:templateData.scheduleKind??'work',
        };

        if (templateData.id) {
            const { data, error } = await supabase
                .from('shift_templates')
                .update(Object.fromEntries(Object.entries(payload).filter(([key]) => key !== 'created_by')))
                .eq('id', templateData.id)
                .select('*')
                .single();

            if (error || !data) {
                setToastInfo({ show: true, message: error?.message||'Failed to update shift preset.' });
                return;
            }

            const updated: ShiftTemplate = mapShiftTemplate(data);

            setTemplates(prev => prev.map(t => t.id === updated.id ? updated : t));
        } else {
            const { data, error } = await supabase
                .from('shift_templates')
                .insert(payload)
                .select('*')
                .single();

            if (error || !data) {
                setToastInfo({ show: true, message: error?.message||'Failed to create shift preset.' });
                return;
            }

            const created: ShiftTemplate = mapShiftTemplate(data);
            setTemplates(prev => [...prev, created]);
        }

        setTemplateModalState({ open: false, template: null });
    };

    const handleDeleteTemplate = async (templateId: string) => {
        if (assignments.some(a => a.shiftTemplateId === templateId)) {
            alert('Cannot delete a shift preset that is currently assigned to one or more employees.');
            return;
        }
        if (window.confirm('Are you sure you want to delete this shift preset?')) {
            const { error } = await supabase
                .from('shift_templates')
                .delete()
                .eq('id', templateId);

            if (error) {
                setToastInfo({ show: true, message: 'Failed to delete shift preset.' });
                return;
            }
            setTemplates(prev => prev.filter(t => t.id !== templateId));
        }
    };

    const handleSaveHours = async (newHours: OperatingHours['hours']) => {
        if (!selectedBuId) return;
        const payloads = dayKeys.map((day, index) => ({
            business_unit_id: selectedBuId,
            day_of_week: index,
            open_time: newHours[day]?.open || '00:00',
            close_time: newHours[day]?.close || '00:00',
        }));

        const { error } = await supabase
            .from('operating_hours')
            .upsert(payloads, { onConflict: 'business_unit_id,day_of_week' });

        if (error) {
            setToastInfo({ show: true, message: 'Failed to update operating hours.' });
            return;
        }

        setOperatingHours({ businessUnitId: selectedBuId, hours: newHours });
        setIsHoursModalOpen(false);
    };
    
    // --- Auto Fill Logic ---
    const autoFill = async () => {
        if (selectedBuId === 'all') {
            setToastInfo({ show: true, message: 'Select a specific business unit to auto-assign shifts.' });
            return false;
        }

        const hasRequirementsForBu = staffingRequirements.some(req => {
            const area = serviceAreas.find(a => a.id === req.areaId);
            return area?.businessUnitId === selectedBuId;
        });

        if (!hasRequirementsForBu) {
            setToastInfo({ show: true, message: 'No staffing requirements configured for this business unit.' });
            return false;
        }

        if (gaps.length === 0) {
            setToastInfo({ show: true, message: 'No gaps to fill!' });
            return false;
        }

        let filledCount = 0;
        const newAssignments: ShiftAssignment[] = [];

        // Restrict autofill candidates for specific managers
        const candidates = editableEmployees;

        gaps.forEach(gap => {
             // Find an employee with the right role who is NOT working on this day
             const availableEmployee = candidates.find(emp => {
                 const isCorrectRole = emp.position === gap.role;
                 const hasShiftToday = assignments.some(a => a.employeeId === emp.id && new Date(a.date).toDateString() === gap.date.toDateString());
                 const alreadyDrafted = newAssignments.some(a => a.employeeId === emp.id && new Date(a.date).toDateString() === gap.date.toDateString());
                 
                 // In a real app, verify leave status too
                 const onLeave = leaves.some(l => l.employeeId === emp.id && l.status === LeaveRequestStatus.Approved && gap.date >= new Date(l.startDate) && gap.date <= new Date(l.endDate));

                 return isCorrectRole && !hasShiftToday && !alreadyDrafted && !onLeave;
             });

             if (availableEmployee && gap.shiftTime) {
                 // Find or create a matching template
                 let template = templates.filter(t=>t.canUse!==false && t.businessUnitId===availableEmployee.businessUnitId && (t.scheduleKind??'work')==='work').find(t => t.startTime === gap.shiftTime?.start && t.endTime === gap.shiftTime?.end);
                 
                 // Leave unconfigured shifts for the manager to prepare explicitly.

                 if (template) {
                     newAssignments.push({
                        id: `AUTO-${Date.now()}-${filledCount}`,
                        employeeId: availableEmployee.id,
                        date: gap.date,
                        shiftTemplateId: template.id,
                        locationId: 'OFFICE-MAIN', // Default
                        assignedAreaId: gap.areaId
                     });
                     filledCount++;
                 }
             }
        });

        if (filledCount > 0) {
            const payloads = newAssignments.map(a => {
                const emp = employees.find(e => e.id === a.employeeId);
                const resolvedBuId = resolveAssignmentBuId(a.employeeId);
                return {
                    employee_id: a.employeeId,
                    shift_template_id: a.shiftTemplateId,
                    date: toDateOnly(a.date),
                    business_unit_id: resolvedBuId,
                    department_id: emp?.departmentId || null,
                    assigned_area_id: a.assignedAreaId || null,
                    created_by: user?.id || null,
                };
            });

            const { data, error } = await supabase
                .from('shift_assignments')
                .insert(payloads)
                .select('id, employee_id, shift_template_id, date, assigned_area_id');

            if(error || !data || data.length !== payloads.length) throw new Error(error?.message || 'Could not verify all copied shifts. Refresh before retrying.');

        } else {
             setToastInfo({ show: true, message: 'Could not find available employees to fill gaps.' });return false;
        }
    };

    const handleAutoFill=()=>runScheduleOperation('Schedule saved',editableEmployees.map(e=>e.id),autoFill);

    const handlePrevWeek = () => { if(shiftBusy||retryShift||operationRetry.current)return; setViewDate(prev => addDays(prev, -7)); };
    const handleNextWeek = () => { if(shiftBusy||retryShift||operationRetry.current)return; setViewDate(prev => addDays(prev, 7)); };
    const handleToday = () => { if(shiftBusy||retryShift||operationRetry.current)return; setViewDate(manilaToday()); };

    const shiftColorClasses: Record<string, string> = {
        blue: 'bg-blue-100 border-blue-400 text-blue-800 dark:bg-blue-900/50 dark:border-blue-700 dark:text-blue-200',
        indigo: 'bg-indigo-100 border-indigo-400 text-indigo-800 dark:bg-indigo-900/50 dark:border-indigo-700 dark:text-indigo-200',
        yellow: 'bg-yellow-100 border-yellow-400 text-yellow-800 dark:bg-yellow-900/50 dark:border-yellow-700 dark:text-yellow-200',
        green: 'bg-green-100 border-green-400 text-green-800 dark:bg-green-900/50 dark:border-green-700 dark:text-green-200',
        cyan: 'bg-cyan-100 border-cyan-400 text-cyan-800 dark:bg-cyan-900/50 dark:border-cyan-700 dark:text-cyan-200',
        gray: 'bg-gray-200 border-gray-400 text-gray-800 dark:bg-gray-700 dark:border-gray-600 dark:text-gray-200',
    };
    
    const enrichedAssignmentDetail: EnrichedAssignmentDetail | null = useMemo(() => {
        if (!detailModalState.assignment) return null;
        const employee = builderPeople.find(u => u.id === detailModalState.assignment!.employeeId);
        const shift = templates.find(t => t.id === detailModalState.assignment!.shiftTemplateId);
        if (!employee || !shift) return null;
        return { assignment: detailModalState.assignment, employee, shift };
    }, [detailModalState.assignment, templates,builderPeople]);

    const templatesForDrawer = useMemo(() => {
        const buId = drawerState.employee?.businessUnitId;
        return buId ? templates.filter(t => t.canUse !== false && t.businessUnitId === buId) : [];
    }, [templates, drawerState.employee]);

    const presetTemplates = useMemo(() => presetUnitId ? templates.filter(t => t.canUse !== false && t.businessUnitId === presetUnitId) : [], [templates, presetUnitId]);

    const buNameForModal = businessUnits.find(b => b.id === selectedBuId)?.name;
    
    const viewButtonClass = (buttonView: typeof view) => `flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-md transition-colors ${view === buttonView ? 'bg-indigo-100 text-indigo-700 dark:bg-slate-700 dark:text-indigo-300 shadow-sm' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`;
    
    const selectedBu = useMemo(() => businessUnits.find(bu => bu.id === selectedBuId), [selectedBuId, businessUnits]);

    const colorStyles: Record<string, { bg: string, text: string, border: string }> = {
        blue: { bg: 'bg-blue-100 dark:bg-blue-900/50', text: 'text-blue-800 dark:text-blue-200', border: 'border-blue-500' },
        cyan: { bg: 'bg-cyan-100 dark:bg-cyan-900/50', text: 'text-cyan-800 dark:text-cyan-200', border: 'border-cyan-500' },
        pink: { bg: 'bg-pink-100 dark:bg-pink-900/50', text: 'text-pink-800 dark:text-pink-200', border: 'border-pink-500' },
        amber: { bg: 'bg-amber-200 dark:bg-amber-800/50', text: 'text-amber-900 dark:text-amber-100 font-bold', border: 'border-violet-400' },
        yellow: { bg: 'bg-yellow-100 dark:bg-yellow-900/50', text: 'text-yellow-800 dark:text-yellow-200', border: 'border-yellow-500' },
        lime: { bg: 'bg-lime-100 dark:bg-lime-900/50', text: 'text-lime-800 dark:text-lime-200', border: 'border-lime-500' },
        green: { bg: 'bg-green-100 dark:bg-green-900/50', text: 'text-green-800 dark:text-green-200', border: 'border-green-500' },
        purple: { bg: 'bg-purple-100 dark:bg-purple-900/50', text: 'text-purple-800 dark:text-purple-200', border: 'border-purple-500' },
        default: { bg: 'bg-gray-100 dark:bg-gray-700', text: 'text-gray-800 dark:text-gray-200', border: 'border-gray-300' },
    };

    const buColorStyle = selectedBu?.color ? colorStyles[selectedBu.color] : colorStyles.default;

    const dropdowns = (
        <div className="flex items-center space-x-4">
            <div className="relative">
                <label htmlFor="dept-filter" className="sr-only">Department</label>
                <select id="dept-filter" value={departmentFilter} disabled={shiftBusy||!!retryShift||!!operationRetry.current} onChange={e => setDepartmentFilter(e.target.value)} className="block w-full pl-3 pr-10 py-2 text-base border-gray-300 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm rounded-md dark:bg-slate-700 dark:border-slate-600 dark:text-white">
                    <option value="all">All Departments</option>
                    {departmentsInSelectedBu.map(dept => <option key={dept.id} value={dept.id}>{dept.name}</option>)}
                </select>
            </div>
        </div>
    );

    // --- GAP BAR UI ---
    const totalGaps = gaps.reduce((sum, g) => sum + g.missing, 0);
    const gapBar = isScheduleEditable && (
        <div className={`mb-6 p-3 rounded-lg border flex flex-col md:flex-row justify-between items-center gap-4 ${totalGaps > 0 ? 'bg-red-50 border-red-200 dark:bg-red-900/30 dark:border-red-800' : 'bg-green-50 border-green-200 dark:bg-green-900/30 dark:border-green-800'}`}>
            <div className="flex items-center gap-3">
                 <div className={`p-2 rounded-full ${totalGaps > 0 ? 'bg-red-100 text-red-600' : 'bg-green-100 text-green-600'}`}>
                    {totalGaps > 0 ? <WarningIcon tooltip="" /> : <span className="text-xl font-bold">✓</span>}
                 </div>
                 <div>
                     <h3 className={`font-bold ${totalGaps > 0 ? 'text-red-800 dark:text-red-200' : 'text-green-800 dark:text-green-200'}`}>
                         Coverage Health: {totalGaps > 0 ? `${totalGaps} Shifts Short` : 'Fully Covered'}
                     </h3>
                     {totalGaps > 0 && (
                         <p className="text-xs text-red-600 dark:text-red-300">
                            Gap Analysis identified unfilled requirements based on your matrix.
                         </p>
                     )}
                 </div>
            </div>
            {totalGaps > 0 && (
                <Button onClick={handleAutoFill} className="bg-indigo-600 hover:bg-indigo-700 text-white border-none shadow-md flex items-center gap-2">
                    <SparklesIcon /> Auto-Assign Recommendations
                </Button>
            )}
        </div>
    );

    if (!canView && !isTeamManager) {
        return (
            <div className="p-6">
                <Card>
                    <div className="p-6 text-center text-gray-600 dark:text-gray-300">
                        You do not have permission to view schedules.
                    </div>
                </Card>
            </div>
        );
    }


    return (
        <div className="space-y-6">
            <nav aria-label="Timekeeping sections" className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-800">
                <span aria-current="page" className="rounded-lg bg-violet-600 px-4 py-3 font-semibold text-white">Schedules</span>
                {isUnitManager(user)&&<Link className="rounded-lg border px-4 py-3 font-semibold text-violet-700 dark:text-violet-300" to="/payroll/unit-schedules">Unit schedules · View only</Link>}
                {canImportActualAttendance(user)&&<Link className="rounded-lg px-4 py-3 font-semibold text-violet-700 dark:text-violet-300" to="/payroll/import-attendance">Import Attendance</Link>}
            </nav>
            <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-800">
                <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
                    <div><p className="text-sm font-bold uppercase tracking-wide text-violet-600">Schedule week</p><h1 className="mt-1 text-3xl font-bold">Schedule Builder</h1><p className="mt-1 text-lg">{formatDateRange(weekStart,addDays(weekStart,6))}</p><p className="mt-2 font-semibold text-slate-600 dark:text-slate-300">Viewing: {scopeLabel(employeeScope,businessUnits)} · {builderIsCurrent?employeesInBU.length:0} employees{employeeScope==='all'?` across ${new Set(employeesInBU.map(person=>person.businessUnitId).filter(Boolean)).size} business units`:''}</p></div>
                    <label className="block min-w-72 text-sm font-bold">Viewing
                        <select aria-label="Schedule viewing scope" value={employeeScope} disabled={shiftBusy||!!retryShift||!!operationRetry.current} onChange={event=>{const scope=event.target.value as EmployeeScope;setEmployeeScope(scope);const unit=scopeBusinessUnitId(scope);setSelectedBuId(unit||'all');setDepartmentFilter('all');}} className="mt-2 block min-h-12 w-full rounded-xl border-2 border-violet-300 bg-white px-4 text-base font-semibold dark:bg-slate-900">
                            <option value="direct">My direct reports</option>
                            {hasGlobalScheduleView&&<option value="all">All business units</option>}
                            {accessibleBus.map(unit=><option key={unit.id} value={`business_unit:${unit.id}`}>{unit.name}</option>)}
                        </select>
                    </label>
                </div>
            </section>
            <ScheduleTask week={toDateOnly(weekStart)} manager={complianceManager} refresh={statusRefresh+publicationRefresh+scheduleMutation.current} details onReviewPublish={isScheduleEditable?()=>setReviewIds(editableEmployees.map(e=>e.id)):undefined} reviewDisabled={shiftBusy||!!retryShift||!!operationRetry.current||publicationBusy||publicationChecking||!editableEmployees.length} />
            {fromReadiness&&requestedEmployee&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50 p-4 text-violet-950"><div><b className="block">Schedule correction for {employees.find(employee=>employee.id===requestedEmployee)?.name||'selected employee'}</b><span className="text-sm">Only this employee is shown. Save their schedule before returning to payroll readiness.</span></div><a href="/payroll/home" className="min-h-11 rounded-lg border border-violet-300 bg-white px-4 py-3 text-sm font-bold text-violet-700">Back to payroll readiness</a></div>}
            {shiftSaveError && retryShift && <div role="alert" className="rounded border border-red-300 bg-red-50 p-4 text-red-900"><p>Shift not saved: {shiftSaveError}</p><button className="mt-2 underline" disabled={shiftBusy} onClick={()=>void handleSaveShift(retryShift.employeeId,retryShift.date,retryShift.templateId)}>Retry save</button> <button disabled={shiftBusy} className="ml-3 underline" onClick={()=>{const employee=builderPeople.find(e=>e.id===retryShift.employeeId);if(employee)setDrawerState({open:true,employee,date:retryShift.date});}}>Edit selection</button></div>}
            <Toast
                show={toastInfo.show}
                onClose={() => setToastInfo({ show: false, message: '' })}
                title="Success"
                message={toastInfo.message}
            />

            <SuspensionStatusReport />
            {isScheduleEditable && (
                <LiveShiftStatusDashboard flaggedEmployees={flaggedEmployees}
                    selectedBuId={selectedBuId}
                    actions={dropdowns}
                    employees={employeesInBU}
                    assignments={displayAssignments}
                    templates={templates}
                />
            )}
            {!isScheduleEditable && (
                <div className="mb-6">{dropdowns}</div>
            )}

            {gapBar}

            <CompensableWorkPanel employees={employeesInBU}/>
            
            {isScheduleEditable && (
                <Card title="Status Presets" className="mb-4"><div className="flex flex-wrap gap-3">{statusPresets.filter(p=>p.tag!=='suspended'||isHrPresetEditor||isSuperAdmin).map(p=><button key={p.tag} draggable={isScheduleEditable} disabled={!isScheduleEditable} onDragStart={e=>e.dataTransfer.setData('application/x-tng-status',p.tag)} onClick={()=>setSelectedStatus(selectedStatus===p.tag?null:p.tag)} aria-pressed={selectedStatus===p.tag} className={`min-h-12 rounded-lg border px-4 font-semibold ${p.color} ${selectedStatus===p.tag?'ring-2 ring-violet-600':''}`}>{p.label}</button>)}</div><p className="mt-3 text-sm">{selectedStatus?'Select an employee day to apply this status, or click the selected status to cancel.':'Drag a status onto a day, or select it and tap the day. Skeletal and Absence keep the expected working hours. Approved paid/unpaid leave appears automatically.'}</p><a className="mt-3 inline-block min-h-11 underline" href="/payroll/attendance-review">Attendance flags & review settings</a></Card>
            )}
            {isPresetEditable && (<Card title="Shift Presets">
                    {selectedBuId==='all'&&<label className="mb-3 block max-w-sm text-sm font-semibold">Business unit for shift presets
                        <select aria-label="Business unit for shift presets" value={presetUnitId||''} onChange={event=>setChosenPresetUnit(event.target.value)} className="mt-2 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 dark:bg-slate-900">
                            {!presetUnitId&&<option value="">Select a business unit</option>}
                            {accessibleBus.map(unit=><option key={unit.id} value={unit.id}>{unit.name}</option>)}
                        </select>
                    </label>}
                    <p className="text-sm text-slate-600 dark:text-slate-300">{!presetUnitId ? 'Choose a business unit to create or view its presets.' : presetTemplates.length === 0 ? 'No accessible presets for this business unit yet.' : 'Your presets and those shared by your direct manager. Admin and HR can manage presets for support.'}</p>
                    <div className="flex flex-wrap gap-x-2 gap-y-4 pt-8">
                        {presetTemplates.map(template => {
                            const tooltip = template.isFlexible
                                ? `Flexible Shift: Min ${template.minHoursPerDay} hrs/day, Min ${template.minDaysPerWeek} days/week`
                                : `Fixed Shift: ${template.startTime} - ${template.endTime}`;

                            return (
                                <div
                                    key={template.id}
                                    className={`group relative px-3 py-1.5 rounded-full text-sm font-semibold flex items-center ${shiftColorClasses[template.color]}`}
                                    title={tooltip}
                                >
                                    <span>{template.name}<small className="block font-normal">{scheduleLabel(template)}</small></span>
                                    {(template.canManage ?? (isHrPresetEditor || template.createdBy === user?.id)) && <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-max opacity-0 group-hover:opacity-100 transition-opacity flex items-center space-x-1 bg-white dark:bg-slate-900 p-1 rounded-md shadow-lg z-10 border border-gray-200 dark:border-gray-700">
                                        <button onClick={() => setTemplateModalState({ open: true, template })} className="p-1.5 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-700 rounded-md" title="Edit Preset">
                                            <PencilIcon />
                                        </button>
                                        <div className="h-4 w-px bg-gray-200 dark:bg-gray-600"></div>
                                        <button onClick={() => handleDeleteTemplate(template.id)} className="p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/50 rounded-md" title="Delete Preset">
                                            <TrashIcon />
                                        </button>
                                    </div>}
                                </div>
                            );
                        })}
                    </div>
                    <div className="mt-4">
                        <Button disabled={!presetUnitId} onClick={() => setTemplateModalState({ open: true, template: null })}>
                            + Add New Preset
                        </Button>
                    </div>
                </Card>
            )}

            <Card>
                <div className="p-4 space-y-4">
                    <h2 className="text-3xl font-bold">Schedule Builder</h2>
                    {builderLoading&&<p role="status">Loading saved schedules…</p>}
                    {shiftBusy&&<p role="status">Saving schedule…</p>}
                    {builderError&&<p role="alert" className="text-red-500">{builderError} <button className="underline" disabled={shiftBusy} onClick={()=>{if(operationRetry.current)void operationRetry.current();else setBuilderRefresh(v=>v+1);}}>Retry</button></p>}
                    <p>Viewing: <strong>{scopeLabel(employeeScope,businessUnits)}</strong> · {builderIsCurrent?`Showing ${employeesInBU.length} employees`:'Loading employee roster'}{departmentFilter!=='all'?' (department filter applied)':''}. Business Unit Managers schedule their operations team and assigned direct reports. Sales and Finance stay with their assigned managers. Employees marked view-only cannot be edited.</p>
                    <section role="status" aria-live="polite" className={`rounded-xl border-2 p-4 ${publicationChecking||publicationError||publicationSummary.kind==='unknown'?'border-slate-300 bg-slate-50 text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100':publicationSummary.kind==='live'?'border-emerald-500 bg-emerald-50 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100':'border-amber-400 bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100'}`}>
                        <p className="text-xs font-bold uppercase tracking-wide">Publication status · {formatDateRange(weekStart,addDays(weekStart,6))}</p>
                        <h3 className="mt-1 text-xl font-black">{publicationChecking?'CHECKING PUBLICATION…':publicationError?'PUBLICATION CHECK FAILED':publicationSummary.title}</h3>
                        <p className="mt-1 text-sm font-medium">{publicationChecking?'Checking which schedules employees can see.':publicationError?publicationError:publicationSummary.detail}</p>
                        {!publicationChecking&&(!!publicationError||publicationSummary.kind==='unknown')&&<button className="mt-2 underline" onClick={()=>setPublicationRefresh(v=>v+1)}>Retry publication check</button>}
                    </section>
                     <div className="grid grid-cols-1 items-center gap-4">
                        <span className="font-semibold text-2xl text-gray-800 dark:text-gray-200">
                            {formatDateRange(weekStart, addDays(weekStart, 6))}
                        </span>
                    </div>
                    
                    {/* --- Second Row: Actions --- */}
                    <div className="flex flex-col md:flex-row justify-between items-center gap-4">
                        <div className="flex flex-wrap items-center gap-4">
                            <div className="flex items-center space-x-2">
                                <Button variant="secondary" disabled={shiftBusy||!!retryShift||!!operationRetry.current} onClick={handlePrevWeek}>&larr; Prev</Button>
                                <Button variant="secondary" disabled={shiftBusy||!!retryShift||!!operationRetry.current} onClick={handleToday}>Today</Button>
                                <Button variant="secondary" disabled={shiftBusy||!!retryShift||!!operationRetry.current} onClick={handleNextWeek}>Next &rarr;</Button>
                            </div>
                            <div className="inline-flex space-x-1 p-1 bg-gray-200 dark:bg-slate-800 rounded-lg">
                                <button className={viewButtonClass('grid')} onClick={() => setView('grid')}><ViewGridIcon/> Grid</button>
                                <button className={viewButtonClass('role')} onClick={() => setView('role')}><ViewListIcon/> Role</button>
                                <button className={viewButtonClass('area')} onClick={() => setView('area')}><RectangleGroupIcon/> Area</button>
                                <button className={viewButtonClass('timeline')} onClick={() => setView('timeline')}><ChartBarIcon/> Timeline</button>
                            </div>
                        </div>

                        <div className="flex items-center space-x-4">
                            {isScheduleEditable && (
                                <>
                                    <Button variant="secondary" disabled={builderLoading||shiftBusy||!!retryShift||!!operationRetry.current||!editableEmployees.length} onClick={handleCopyPreviousWeekAll}>
                                        Copy Last Week's Schedule
                                    </Button>

                                    <Button disabled={shiftBusy||!!retryShift||!!operationRetry.current||publicationBusy||publicationLoading||!editableEmployees.length} onClick={()=>setReviewIds(editableEmployees.map(e=>e.id))}>Review &amp; publish</Button>
                                    {selectedBuId !== 'all' && (
                                        <Button variant="secondary" onClick={() => setIsHoursModalOpen(true)}>Edit Business Hours</Button>
                                    )}
                                </>
                            )}
                        </div>
                    </div>
                </div>
                <ol className="mx-4 mb-4 grid gap-3 rounded-lg border border-slate-500/30 p-4 sm:grid-cols-3"><li className="font-bold text-violet-400">1 · Prepare schedules</li><li>2 · Review for issues</li><li>3 · Publish to employees</li></ol>
                {!isScheduleEditable&&<p className="p-4" role="alert">You do not have permission to publish schedules for this scope.</p>}
                <p className="px-4 pb-4 text-sm">Save your changes, then review the week before publishing. Suggested shifts must be assigned before they can be published.</p>
                {approvalNotice}
                <HolidayPlanning key={user?.id+':'+employeeScope+':'+toDateOnly(weekStart)} scope={employeeScope} week={toDateOnly(weekStart)} open={(id,day)=>{
                  const person=builderPeople.find(e=>e.id===id);
                  if(!person||!canEditEmployee(id)||selectedStatus||retryShift){
                   setToastInfo({show:true,message:'Clear any selected status preset and finish pending edits first.'});return;
                  }
                  handleOpenDrawer(person,new Date(day+'T00:00:00'));
                }}>
                <StaffingCoverage key={JSON.stringify([selectedBuId,departmentFilter,employeeScope,publicationEmployeeKey])}
                  week={toDateOnly(weekStart)} unit={selectedBuId} department={departmentFilter} people={employeesInBU}
                  partial={employeeScope==='direct'||!!requestedEmployee} blocked={!!approvalNotice||!!builderError||builderLoading}
                  leaves={leaves} statuses={dayStatuses} badges={badges}
                  targets={weekDates.flatMap(date=>staffingRequirements.filter(r=>r.dayTypeTier===getDayType(date)&&serviceAreas.some(a=>a.id===r.areaId&&a.businessUnitId===selectedBuId)).map(r=>({date:toDateOnly(date),area:r.areaId,name:serviceAreas.find(a=>a.id===r.areaId)?.name||'',role:r.role,minimum:r.minCount})))}/>
                <ApprovedContext.Provider value={badges}>
                {view === 'timeline' ? (
                    <TimelineView 
                        weekDates={weekDates}
                        employees={employeesInBU}
                        assignments={displayAssignments}
                        templates={templates}
                        operatingHours={operatingHours}
                        leaves={leaves} dayStatuses={dayStatuses} onStatus={applyDayStatus}
                        onOpenDrawer={handleOpenDrawer}
                        isEditable={isScheduleEditable} canEditEmployee={canEditEmployee} employeeStates={employeeStates}
                    />
                ) : (
                    <RoleViewTable selectedStatus={selectedStatus}
                        view={view as 'grid' | 'role' | 'area'}
                        employeesByRole={employeesByRole}
                        employeesByArea={employeesByArea}
                        employees={employeesInBU}
                        weekDates={weekDates}
                        operatingHours={operatingHours}
                        validationStatus={validationStatus}
                        assignments={displayAssignments}
                        suggestedAssignments={suggestedAssignments}
                        leaves={leaves} dayStatuses={dayStatuses} onStatus={applyDayStatus}
                        templates={templates}
                        shiftColorClasses={shiftColorClasses}
                        onOpenDetailModal={handleOpenDetailModal}
                        onOpenDrawer={handleOpenDrawer}
                        isEditable={isScheduleEditable} canEditEmployee={canEditEmployee} employeeStates={employeeStates}
                    />
                )}
                </ApprovedContext.Provider></HolidayPlanning>
            </Card>

            <SchedulePublicationStatus week={toDateOnly(weekStart)} onPublish={isScheduleEditable?(id)=>{if(canEditEmployee(id))setReviewIds([id]);}:undefined} rows={publicationRows.filter(r=>builderPeople.some(e=>e.id===r.employeeId&&e.canEdit))} names={Object.fromEntries(employeesInBU.map(e=>[e.id,e.name]))} onReview={handleReviewSchedule} busy={publicationBusy||publicationLoading} reviewNote={publicationReason} onReviewNote={setPublicationReason}/>
            {reviewIds&&<SchedulePublishReview scope={employeeScope} coverageWarnings={Object.entries(validationStatus).filter(([,value])=>value.tooltip).map(([day,value])=>`${day}: ${value.tooltip}`)} ids={reviewIds} week={toDateOnly(weekStart)} label={formatDateRange(weekStart,addDays(weekStart,6))} excluded={Math.max(0,scopedEmployees.length-employeesInBU.length)} onClose={()=>setReviewIds(null)} onPublished={()=>{setPublicationRefresh(v=>v+1);setBuilderRefresh(v=>v+1);}} onFix={(id,date)=>{setReviewIds(null);const employee=employeesInBU.find(e=>e.id===id);if(employee)handleOpenDrawer(employee,date?new Date(date+'T12:00:00'):weekStart);}}/>}

            <ShiftAssignmentDrawer busy={shiftBusy} error={shiftSaveError||builderError} onRetry={()=>{if(operationRetry.current)void operationRetry.current();else if(retryShift)void handleSaveShift(retryShift.employeeId,retryShift.date,retryShift.templateId);}} onStatus={(tag)=>{if(drawerState.employee&&drawerState.date)void applyDayStatus(drawerState.employee,drawerState.date,tag);}}

                isOpen={drawerState.open}
                onClose={()=>{if(!shiftBusy)handleCloseDrawer();}}
                employee={drawerState.employee}
                date={drawerState.date}
                templates={templatesForDrawer}
                onSave={handleSaveShift}
                onCopyLastWeekSchedule={handleCopyLastWeekSchedule}
                onCopyRestOfWeek={() => {
                    const source = assignments.find(a=>a.employeeId===drawerState.employee?.id&&drawerState.date&&toDateOnly(new Date(a.date))===toDateOnly(drawerState.date));
                    if(source) void handleCopyWeek(source);
                }}
                canCopyRestOfWeek={Boolean(drawerState.date&&drawerState.date.getDay()!==0&&assignments.some(a=>a.employeeId===drawerState.employee?.id&&toDateOnly(new Date(a.date))===toDateOnly(drawerState.date!)))}
                gaps={gaps}
            />
            
            <ShiftDetailModal
                isOpen={detailModalState.open}
                onClose={handleCloseDetailModal}
                onDelete={handleDeleteShift}
                onCopyWeek={handleCopyWeek}
                onChangeShift={() => handleChangeShift(detailModalState.assignment!)}
                assignmentDetail={enrichedAssignmentDetail}
                isEditable={!!enrichedAssignmentDetail?.employee&&canEditEmployee(enrichedAssignmentDetail.employee.id)}
            />
            
            <ShiftTemplateModal
                isOpen={templateModalState.open}
                onClose={() => setTemplateModalState({ open: false, template: null })}
                template={templateModalState.template}
                onSave={handleSaveTemplate}
                businessUnitId={presetUnitId||''}
            />

            {operatingHours && (
                <OperatingHoursModal
                    isOpen={isHoursModalOpen}
                    onClose={() => setIsHoursModalOpen(false)}
                    onSave={handleSaveHours}
                    currentHours={operatingHours.hours}
                    businessUnitName={buNameForModal}
                />
            )}
        </div>
    );
};

export default Timekeeping;
import SuspensionStatusReport from '../../components/payroll/SuspensionStatusReport';
