
import React, { useState, useMemo, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import { Evaluation, EvaluatorType, User, Permission, EvaluatorConfig } from '../../types';
import { useAuth } from '../../hooks/useAuth';
import { usePermissions } from '../../hooks/usePermissions';
import {useReviewRemoval} from '../../components/evaluation/ReviewRemoval';
import ReviewMonitor from '../../components/evaluation/ReviewMonitor';
import type { Assignment } from '../../components/evaluation/reviewMonitorModel';
import '../../components/evaluation/reviewMonitor.css';
import ComplianceModal from '../../components/evaluation/ComplianceModal';
import ExtendEvaluationDeadlineModal from '../../components/evaluation/ExtendEvaluationDeadlineModal';
import { supabase } from '../../services/supabaseClient';
import { formatEmployeeName } from '../../services/formatEmployeeName';
import { resolveCurrentHrisUserId } from '../../services/evaluationService';
import { useEvaluationAssignmentAccess } from '../../hooks/useEvaluationAssignmentAccess';
import { canExtendEvaluationDeadline, hasEvaluationOversightAccess, isEvaluationSubject } from '../../utils/evaluationAccess';
import { formatEvaluationDeadline, isEvaluationDeadlinePassed } from '../../utils/evaluationDeadline';

const Evaluations: React.FC = () => {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [revision,refresh]=useState(0);
    const removal=useReviewRemoval(()=>refresh(n=>n+1));
    const { getAccessibleBusinessUnits, isUserEligibleEvaluator, can } = usePermissions();
    const canView = can('Evaluation', Permission.View);
    const canAssign = can('Evaluation', Permission.Assign);
    const canManage = can('Evaluation', Permission.Manage);
    const isEvaluationOversight = hasEvaluationOversightAccess(user);
    const canExtendDeadline = canExtendEvaluationDeadline(user);
    const { hasAssignment, loading: assignmentAccessLoading } = useEvaluationAssignmentAccess(!canView && !isEvaluationOversight);
    
    const [yearFilter, setYearFilter] = useState<string>('all');
    const [monthFilter, setMonthFilter] = useState<string>('all');
    const [buFilter, setBuFilter] = useState<string>('all');
    const [businessUnits, setBusinessUnits] = useState<{id:string; name:string}[]>([]);
    const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
    const [evaluatorsByEval, setEvaluatorsByEval] = useState<Record<string, EvaluatorConfig[]>>({});
    const [submissionsByEval, setSubmissionsByEval] = useState<Record<string, Set<string>>>({});
    const [assignmentRows, setAssignmentRows] = useState<Assignment[]>([]);
    const [display, setDisplay] = useState<'schedule'|'cycles'>('schedule');
    const [error, setError] = useState<string | null>(null);
    const [employeeProfileId, setEmployeeProfileId] = useState<string | null>(null);
    const [profileLoading, setProfileLoading] = useState(true);
    const [isLoading, setIsLoading] = useState(true);
    const [deadlineEvaluation, setDeadlineEvaluation] = useState<Evaluation | null>(null);
    const [deadlineSuccess, setDeadlineSuccess] = useState<string | null>(null);

    // Compliance Modal State
    const [isComplianceModalOpen, setIsComplianceModalOpen] = useState(false);
    const [selectedEvaluationForCompliance, setSelectedEvaluationForCompliance] = useState<Evaluation | null>(null);
    const [missingEvaluators, setMissingEvaluators] = useState<{ user: User; subjectName: string }[]>([]);


    const accessibleBus = useMemo(() => getAccessibleBusinessUnits(businessUnits), [getAccessibleBusinessUnits, businessUnits]);

    useEffect(() => {
        let active = true;
        const loadData = async () => {
            setError(null);
            setIsLoading(true);
            try {
                const [{ data: buData, error: buErr }, { data: evalData, error: evalErr }] = await Promise.all([
                    supabase.from('business_units').select('id, name').order('name'),
                    supabase
                        .from('evaluations')
                        .select('id, name, timeline_id, target_business_unit_ids, target_employee_ids, question_set_ids, status, created_at, due_date, is_employee_visible, acknowledged_by')
                        .order('created_at', { ascending: false }),
                ]);
                if (buErr || evalErr) throw buErr || evalErr;

                const evaluationRows = evalData || [];
                const evaluationIds = evaluationRows.map((evaluation: any) => evaluation.id);
                const [
                    { data: evalersData, error: evErr },
                    { data: submissionsData, error: subErr },
                    { data: assignmentsData, error: assignmentsErr },
                ] = evaluationIds.length > 0
                    ? await Promise.all([
                        supabase
                            .from('evaluation_evaluators')
                            .select('id, evaluation_id, type, user_id, weight, business_unit_id, department_id, is_anonymous, exclude_subject')
                            .in('evaluation_id', evaluationIds),
                        supabase
                            .from('evaluation_submissions')
                            .select('evaluation_id, rater_id, subject_employee_id')
                            .in('evaluation_id', evaluationIds),
                        supabase
                            .from('evaluation_assignments')
                            .select('evaluation_id, employee_id, evaluator_user_ids, status, completed_at, due_date')
                            .in('evaluation_id', evaluationIds),
                    ])
                    : [
                        { data: [], error: null },
                        { data: [], error: null },
                        { data: [], error: null },
                    ];

                if (evErr || subErr || assignmentsErr) throw evErr || subErr || assignmentsErr;
                if (!active) return;

                setBusinessUnits((buData || []).map((b:any)=>({id:b.id,name:b.name||'Unknown BU'})));

                const evalerMap: Record<string, EvaluatorConfig[]> = {};
                (evalersData || []).forEach((row:any) => {
                    if (!evalerMap[row.evaluation_id]) evalerMap[row.evaluation_id] = [];
                    const normalizedType = String(row.type || '').toLowerCase();
                    evalerMap[row.evaluation_id].push({
                        id: row.id || `${row.evaluation_id}-${row.user_id || 'group'}-${row.type || 'unknown'}`,
                        type: normalizedType === 'group' ? EvaluatorType.Group : EvaluatorType.Individual,
                        weight: row.weight || 0,
                        userId: row.user_id || undefined,
                        groupFilter: row.business_unit_id || row.department_id ? {
                            businessUnitId: row.business_unit_id || undefined,
                            departmentId: row.department_id || undefined,
                        } : undefined,
                        isAnonymous: !!row.is_anonymous,
                        excludeSubject: row.exclude_subject ?? true,
                    });
                });
                setEvaluatorsByEval(evalerMap);

                const retired = new Set((assignmentsData || []).filter((a:any)=>a.status==='Cancelled').map((a:any)=>a.evaluation_id+':'+a.employee_id));
                const submissionMap: Record<string, Set<string>> = {};
                (submissionsData || []).forEach((row: any) => {
                    if (retired.has(row.evaluation_id+':'+row.subject_employee_id)) return;
                    if (!submissionMap[row.evaluation_id]) {
                        submissionMap[row.evaluation_id] = new Set<string>();
                    }
                    submissionMap[row.evaluation_id].add(`${row.rater_id}:${row.subject_employee_id}`);
                });
                setSubmissionsByEval(submissionMap);
                setAssignmentRows((assignmentsData || []).map((row: any) => ({
                    evaluationId: row.evaluation_id,
                    employeeId: row.employee_id,
                    evaluatorUserIds: Array.isArray(row.evaluator_user_ids) ? row.evaluator_user_ids : [],
                    status: row.status || 'Pending',
                    dueDate: row.due_date || undefined,
                    completedAt: row.completed_at || undefined,
                })));

                setEvaluations(evaluationRows.map((e:any)=>({
                    id: e.id,
                    name: e.name,
                    timelineId: e.timeline_id || '',
                    targetBusinessUnitIds: e.target_business_unit_ids || [],
                    targetEmployeeIds: e.target_employee_ids || [],
                    questionSetIds: e.question_set_ids || [],
                    evaluators: evalerMap[e.id] || [],
                    status: e.status || 'InProgress',
                    createdAt: e.created_at ? new Date(e.created_at) : new Date(),
                    dueDate: e.due_date ? new Date(e.due_date) : undefined,
                    isEmployeeVisible: e.is_employee_visible || false,
                    acknowledgedBy: e.acknowledged_by || [],
                } as Evaluation)));
            } catch (loadError: any) {
                if (!active) return;
                setError(loadError?.message || 'Failed to load evaluations.');
                setBusinessUnits([]);
                setEvaluations([]);
                setEvaluatorsByEval({});
                setSubmissionsByEval({});
                setAssignmentRows([]);
            } finally {
                if (active) setIsLoading(false);
            }
        };
        loadData();
        return () => {
            active = false;
        };
    }, [user?.id,revision]);

    useEffect(() => {
        if (!user) {
            setEmployeeProfileId(null);
            setProfileLoading(false);
            return;
        }
        let active = true;
        const resolveProfileId = async () => {
            setProfileLoading(true);
            try {
                const resolvedId = await resolveCurrentHrisUserId(user.id);
                if (active) setEmployeeProfileId(resolvedId);
            } catch (profileError: any) {
                if (active) {
                    setEmployeeProfileId(null);
                    setError(current => current || profileError?.message || 'Unable to resolve your HRIS evaluator profile.');
                }
            } finally {
                if (active) setProfileLoading(false);
            }
        };
        resolveProfileId();
        return () => {
            active = false;
        };
    }, [user?.id]);

    const assignedTargetIdsByEvaluation = useMemo(() => {
        const result: Record<string, Set<string>> = {};
        if (!employeeProfileId) return result;
        assignmentRows.forEach(assignment => {
            if (!assignment.evaluatorUserIds.includes(employeeProfileId) || assignment.status === 'Cancelled') return;
            if (!result[assignment.evaluationId]) result[assignment.evaluationId] = new Set<string>();
            result[assignment.evaluationId].add(assignment.employeeId);
        });
        return result;
    }, [assignmentRows, employeeProfileId]);

    const yearOptions = useMemo(() => {
        const years = new Set<number>();
        evaluations.forEach(e => {
            if (e.createdAt) years.add(new Date(e.createdAt).getFullYear());
        });
        const currentYear = new Date().getFullYear();
        years.add(currentYear);
        return Array.from(years).sort((a, b) => b - a);
    }, [evaluations]);

    const monthOptions = [
        { value: '1', name: 'January' }, { value: '2', name: 'February' }, { value: '3', name: 'March' },
        { value: '4', name: 'April' }, { value: '5', name: 'May' }, { value: '6', name: 'June' },
        { value: '7', name: 'July' }, { value: '8', name: 'August' }, { value: '9', name: 'September' },
        { value: '10', name: 'October' }, { value: '11', name: 'November' }, { value: '12', name: 'December' }
    ];

    const calculateProgress = (evaluation: Evaluation) => {
        const evalers = evaluatorsByEval[evaluation.id] || [];
        const totalSubmissions = evaluation.targetEmployeeIds.length * evalers.length;
        const completedSubmissions = submissionsByEval[evaluation.id]?.size || 0;
        const percentage = totalSubmissions ? (completedSubmissions / totalSubmissions) * 100 : 0;
        return {
            completed: completedSubmissions,
            total: totalSubmissions,
            percentage: Math.min(percentage, 100),
            configurationIncomplete: evalers.length === 0,
        };
    };

    const viewableEvaluations = React.useMemo(() => {
        if (!user || !employeeProfileId) return [];
        const evaluatorUser = { ...user, id: employeeProfileId };

        const filteredByDateAndBU = evaluations.filter(evaluation => {
            const evalDate = evaluation.createdAt ? new Date(evaluation.createdAt) : null;
            const yearMatch = yearFilter === 'all' || (evalDate && evalDate.getFullYear().toString() === yearFilter);
            const monthMatch = monthFilter === 'all' || (evalDate && (evalDate.getMonth() + 1).toString() === monthFilter);
            const buMatch =
              buFilter === 'all'
                ? true
                : evaluation.targetBusinessUnitIds.includes(buFilter);
            return yearMatch && monthMatch && buMatch;
        });

        if (isEvaluationOversight) {
            return filteredByDateAndBU.filter(evaluation => {
                const isTarget = isEvaluationSubject(evaluatorUser.id, evaluation.targetEmployeeIds);
                // Evaluated employees only see their own released results. Internal
                // cycles remain visible to oversight users who are not subjects.
                return !isTarget || (evaluation.status === 'Completed' && evaluation.isEmployeeVisible);
            });
        }

        if (canManage) {
            return filteredByDateAndBU;
        }

        return filteredByDateAndBU.filter(evaluation => {
            if (evaluation.status === 'InProgress') {
                const canEvaluateSomeone = (assignedTargetIdsByEvaluation[evaluation.id]?.size || 0) > 0;
                if (canEvaluateSomeone) return true;
            }

            const isTarget = evaluation.targetEmployeeIds.includes(employeeProfileId);
            if (isTarget && evaluation.status === 'InProgress') {
                return true;
            }
            if (isTarget && evaluation.status === 'Completed' && evaluation.isEmployeeVisible) {
                return true;
            }

            return false;
        });
    }, [user, employeeProfileId, evaluations, yearFilter, monthFilter, buFilter, canManage, isEvaluationOversight, assignedTargetIdsByEvaluation]);

    const handleViewCompliance = async (evaluation: Evaluation) => {
        setSelectedEvaluationForCompliance(evaluation);
        setIsComplianceModalOpen(true);
        setMissingEvaluators([]);

        try {
            const needsDeptNames = evaluation.evaluators.some(
                ev => ev.type === EvaluatorType.Group && ev.groupFilter?.departmentId
            );
            const [{ data: userRows, error: userErr }, { data: submissionRows, error: subErr }, { data: deptRows, error: deptErr }] =
                await Promise.all([
                    supabase
                        .from('hris_users')
                        .select('id, full_name, email, role, department, business_unit, business_unit_id, department_id, status'),
                    supabase
                        .from('evaluation_submissions')
                        .select('subject_employee_id, rater_id')
                        .eq('evaluation_id', evaluation.id),
                    needsDeptNames
                        ? supabase.from('departments').select('id, name')
                        : Promise.resolve({ data: [], error: null }),
                ]);

            if (userErr || subErr || deptErr) {
                throw userErr || subErr || deptErr;
            }

            const departmentNameById = new Map(
                (deptRows || []).map((row: any) => [row.id, row.name])
            );

            const allUsers: User[] = (userRows || []).map((u: any) => ({
                id: u.id,
                name: formatEmployeeName(u.full_name || 'Unknown'),
                email: u.email || '',
                role: u.role,
                department: u.department || '',
                businessUnit: u.business_unit || '',
                departmentId: u.department_id || undefined,
                businessUnitId: u.business_unit_id || undefined,
                status: u.status || 'Active',
                employmentStatus: undefined,
                isPhotoEnrolled: false,
                dateHired: new Date(),
                position: '',
                managerId: undefined,
                activeDeviceId: undefined,
                isGoogleConnected: false,
                profilePictureUrl: undefined,
                signatureUrl: undefined,
            } as User));

            const userById = new Map(allUsers.map(user => [user.id, user]));
            const submittedPairs = new Set(
                (submissionRows || []).map((row: any) => `${row.rater_id}:${row.subject_employee_id}`)
            );

            const evaluatorUsersById = new Map<string, User>();
            const buNameById = new Map(businessUnits.map(bu => [bu.id, bu.name]));

            evaluation.evaluators.forEach(ev => {
                if (ev.type === EvaluatorType.Individual && ev.userId) {
                    const evaluator = userById.get(ev.userId);
                    if (evaluator) evaluatorUsersById.set(evaluator.id, evaluator);
                    return;
                }

                if (ev.type === EvaluatorType.Group && ev.groupFilter?.businessUnitId) {
                    const targetBuId = ev.groupFilter.businessUnitId;
                    const targetBuName = buNameById.get(targetBuId);
                    const targetDeptId = ev.groupFilter.departmentId;
                    const targetDeptName = targetDeptId ? departmentNameById.get(targetDeptId) : undefined;

                    allUsers.forEach(candidate => {
                        if ((candidate.status || '').toLowerCase() !== 'active') return;

                        const buMatch = candidate.businessUnitId
                            ? candidate.businessUnitId === targetBuId
                            : (targetBuName ? candidate.businessUnit === targetBuName : false);
                        if (!buMatch) return;

                        if (targetDeptId) {
                            const deptMatch = candidate.departmentId
                                ? candidate.departmentId === targetDeptId
                                : (targetDeptName ? candidate.department === targetDeptName : false);
                            if (!deptMatch) return;
                        }

                        evaluatorUsersById.set(candidate.id, candidate);
                    });
                }
            });

            const targetSubjects = evaluation.targetEmployeeIds
                .map(id => userById.get(id))
                .filter(Boolean) as User[];

            const missing: { user: User; subjectName: string }[] = [];

            targetSubjects.forEach(subject => {
                evaluatorUsersById.forEach(evaluator => {
                    if (!isUserEligibleEvaluator(evaluator, evaluation, subject.id)) {
                        return;
                    }
                    if (submittedPairs.has(`${evaluator.id}:${subject.id}`)) {
                        return;
                    }
                    missing.push({
                        user: evaluator,
                        subjectName: subject.name,
                    });
                });
            });

            setMissingEvaluators(missing);
        } catch (err: any) {
            console.error('Failed to load compliance report', err);
            setMissingEvaluators([]);
        }
    };

    const selectClasses = "block w-full pl-3 pr-10 py-2 text-base border-gray-300 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm rounded-md dark:bg-slate-700 dark:border-slate-600 dark:text-white";
    const isAdminView = canManage || isEvaluationOversight;
    const filterBusinessUnits = canManage || isEvaluationOversight ? accessibleBus : businessUnits;

    if (isLoading || profileLoading || (!canView && assignmentAccessLoading)) {
        return (
            <div className="flex min-h-64 items-center justify-center">
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-indigo-200 border-b-indigo-600" />
            </div>
        );
    }

    const hasWorkspaceAccess = canView || isEvaluationOversight || hasAssignment || evaluations.length > 0;

    const workspaceControls = <div className="ev-controls">
            {isAdminView && <div className="ev-filterbar"><div className="ev-tabs" aria-label="Evaluation view">
                <button aria-pressed={display==='schedule'} onClick={()=>setDisplay('schedule')}>Employee schedules</button>
                <button aria-pressed={display==='cycles'} onClick={()=>setDisplay('cycles')}>Evaluation cycles</button>
            </div></div>}
            <details className="ev-filterbox"><summary>Year, month and business unit filters</summary>
                <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                        <label htmlFor="year-filter" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Year</label>
                        <select id="year-filter" value={yearFilter} onChange={e => setYearFilter(e.target.value)} className={selectClasses}>
                            <option value="all">All Years</option>
                            {yearOptions.map(year => <option key={year} value={year}>{year}</option>)}
                        </select>
                    </div>
                    <div>
                        <label htmlFor="month-filter" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Month</label>
                        <select id="month-filter" value={monthFilter} onChange={e => setMonthFilter(e.target.value)} className={selectClasses}>
                            <option value="all">All Months</option>
                            {monthOptions.map(month => <option key={month.value} value={month.value}>{month.name}</option>)}
                        </select>
                    </div>
                    <div>
                        <label htmlFor="bu-filter" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Business Unit</label>
                        <select id="bu-filter" value={buFilter} onChange={e => setBuFilter(e.target.value)} className={selectClasses}>
                            <option value="all">All Accessible BUs</option>
                            {filterBusinessUnits.map(bu => <option key={bu.id} value={bu.id}>{bu.name}</option>)}
                        </select>
                    </div>
                </div>
            </details>

    </div>;

    return (
        <div className="ev-workspace">
            <header className="ev-hero">
                <div><small>People Operations / Performance</small><h1>Employee Evaluations</h1>
                    <p>Track review deadlines, pending submissions, and employee scores.</p></div>
                {canAssign && <Link className="ev-enroll" to="/evaluation/new"><span aria-hidden="true">＋</span> Enroll employee</Link>}
            </header>
            {error && (
                <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300">
                    {error}
                </div>
            )}
            {isAdminView && removal.panel}
            {deadlineSuccess && <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950/40 dark:text-green-200">{deadlineSuccess}</p>}
            
            {(!isAdminView || display==='cycles') && workspaceControls}
            {isAdminView && display==='schedule' && employeeProfileId && !error && <ReviewMonitor
                controls={workspaceControls} evaluations={viewableEvaluations} assignments={assignmentRows} viewer={employeeProfileId}
                canPerform={id=>(assignedTargetIdsByEvaluation[id]?.size||0)>0}
                removalControl={removal.button}
                onCompliance={handleViewCompliance}
                onExtend={canExtendDeadline?e=>{setDeadlineSuccess(null);setDeadlineEvaluation(e);}:undefined}/>}
            {(!isAdminView || display==='cycles') && <>
            {viewableEvaluations.length > 0 ? (
                <div className="space-y-4">
                    {viewableEvaluations.map(evaluation => {
                        const { completed, total, percentage, configurationIncomplete } = calculateProgress(evaluation);
                        const isOverdue = isEvaluationDeadlinePassed(evaluation.dueDate) && percentage < 100;
                        const evaluatorUser = { ...user!, id: employeeProfileId! };
                        const isTarget = isEvaluationSubject(evaluatorUser.id, evaluation.targetEmployeeIds);
                        const canEvaluate = evaluation.status === 'InProgress'
                            && !configurationIncomplete
                            && (assignedTargetIdsByEvaluation[evaluation.id]?.size || 0) > 0;
                        const canInspectAsOversight = isEvaluationOversight && !isTarget;
                        const canOpenEvaluation = canEvaluate || canInspectAsOversight;
                        const evaluationPath = canEvaluate
                            ? `/evaluation/perform/${evaluation.id}`
                            : `/evaluation/report/${evaluation.id}`;
                        
                        const cardContent = (
                            <Card key={evaluation.id}>
                                <div 
                                    className={`flex flex-col md:flex-row justify-between md:items-center ${canOpenEvaluation ? 'cursor-pointer' : ''}`}
                                    onClick={() => {
                                        if (canOpenEvaluation) {
                                            navigate(evaluationPath);
                                        }
                                    }}
                                >
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <h2 className="text-xl font-bold text-gray-900 dark:text-white">{evaluation.name}</h2>
                                            {isOverdue && <span className="text-xs bg-red-100 text-red-800 px-2 py-0.5 rounded-full font-bold">Overdue</span>}
                                            {configurationIncomplete && (
                                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                                                    No evaluators assigned
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-sm text-gray-500 dark:text-gray-400">Status: {evaluation.status} | Created: {new Date(evaluation.createdAt).toLocaleDateString()}</p>
                                        {evaluation.dueDate && <p className="text-sm text-gray-500 dark:text-gray-400">Deadline: {formatEvaluationDeadline(evaluation.dueDate)} · 11:59 PM PHT</p>}
                                    </div>
                                    <div 
                                        className="mt-4 md:mt-0 md:ml-6 flex flex-wrap items-center gap-2"
                                        onClick={(e) => e.stopPropagation()}
                                    >
                                        <span className="text-sm font-semibold text-gray-700 dark:text-gray-300 mr-2">{completed} / {total} Completed</span>
                                        {canExtendDeadline && evaluation.status === 'InProgress' && evaluation.dueDate && (
                                            <Button size="sm" variant="secondary" onClick={() => { setDeadlineSuccess(null); setDeadlineEvaluation(evaluation); }}>
                                                Extend deadline
                                            </Button>
                                        )}
                                        {isAdminView && evaluation.status === 'InProgress' && !configurationIncomplete && (
                                            <Button size="sm" variant="secondary" onClick={(e) => { e.preventDefault(); handleViewCompliance(evaluation); }}>
                                                Compliance Report
                                            </Button>
                                        )}
                                        <Link to={`/evaluation/report/${evaluation.id}`}>
                                            <Button variant={percentage === 100 ? "success" : "secondary"} disabled={completed === 0 && !canInspectAsOversight}>
                                                {canInspectAsOversight && evaluation.status === 'InProgress' ? 'View Evaluation' : 'View Results'}
                                            </Button>
                                        </Link>
                                    </div>
                                </div>
                                <div className="mt-4">
                                    <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2.5">
                                        <div className={`h-2.5 rounded-full ${isOverdue ? 'bg-red-500' : 'bg-indigo-600'}`} style={{ width: `${percentage}%` }}></div>
                                    </div>
                                    <p className="text-right text-xs text-gray-500 mt-1">{Math.round(percentage)}%</p>
                                </div>
                            </Card>
                        );

                        return <div key={evaluation.id} className={`mb-4 ${canOpenEvaluation ? 'hover:shadow-lg transition-shadow rounded-lg' : ''}`}>{cardContent}</div>;
                    })}
                </div>
            ) : (
                <Card>
                    <div className="text-center py-12">
                        <h3 className="text-lg font-medium text-gray-900 dark:text-white">
                            {hasWorkspaceAccess
                                ? 'No evaluations found for the selected filters.'
                                : 'No evaluations are currently assigned to you.'}
                        </h3>
                         <Link to="/dashboard" className="mt-4 inline-block">
                            <Button>Return to Dashboard</Button>
                        </Link>
                    </div>
                </Card>
            )}

            </>}
            {selectedEvaluationForCompliance && (
                <ComplianceModal
                    isOpen={isComplianceModalOpen}
                    onClose={() => setIsComplianceModalOpen(false)}
                    title={`Missing Evaluations: ${selectedEvaluationForCompliance.name}`}
                    dueDate={selectedEvaluationForCompliance.dueDate || new Date()}
                    missingUsers={missingEvaluators}
                    type="Evaluation"
                />
            )}
            {deadlineEvaluation && (
                <ExtendEvaluationDeadlineModal
                    key={deadlineEvaluation.id}
                    evaluation={deadlineEvaluation}
                    onClose={() => setDeadlineEvaluation(null)}
                    onSaved={dueDate => {
                        setEvaluations(current => current.map(item => item.id === deadlineEvaluation.id
                            ? { ...item, dueDate: new Date(`${dueDate}T00:00:00+08:00`) } : item));
                        setAssignmentRows(current=>current.map(row=>row.evaluationId===deadlineEvaluation.id&&row.status!=='Cancelled'?{...row,dueDate}:row));
                        setDeadlineSuccess(`Deadline extended to ${formatEvaluationDeadline(dueDate)}, 11:59 PM Philippine time. Assigned evaluators can reopen the evaluation to continue.`);
                        setDeadlineEvaluation(null);
                    }}
                />
            )}
        </div>
    );
};

export default Evaluations;
