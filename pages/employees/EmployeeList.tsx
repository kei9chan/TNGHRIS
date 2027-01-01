import EmployerRegistry from '../../components/employees/EmployerRegistry';
import FileReview from '../../components/employees/FileReview';
import { hrReviewCount } from '../../services/hrReviewCount';
// Migration complete: mockDataCompat removed from EmployeeList

import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import Card from '../../components/ui/Card';
import Input from '../../components/ui/Input';
import { User, Permission, ChangeHistory, ChangeHistoryStatus, Role, UserDocument, UserDocumentStatus } from '../../types';
import { usePermissions } from '../../hooks/usePermissions';
import { ClassEditor } from '../../components/employees/ClassificationControls';
import { classifications, DirectoryRow, exportEmployees, lifecycle } from '../../services/employeeLifecycle';
import InactiveHistory from '../../components/employees/InactiveHistory';
import EmployeeTable from '../../components/employees/EmployeeTable';
import ProfileEditModal from '../../components/employees/ProfileEditModal';
import { useAuth } from '../../hooks/useAuth';
import HRReviewQueue from '../admin/HRReviewQueue';
import EditableDescription from '../../components/ui/EditableDescription';
import { supabase } from '../../services/supabaseClient';
import { formatEmployeeName } from '../../services/formatEmployeeName';
import { useUsers, useBusinessUnits } from '../../hooks/useHRData';
import { formatDateOnly as formatEmploymentDateOnly } from '../../services/employeeProfile';
import { isBod } from '../../modules/employeeSnapshot/model';

const ProfileWorkbookReview = React.lazy(() => import('../../components/employees/ProfileWorkbookReview'));

const EmployeeList: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { can, getAccessibleBusinessUnits } = usePermissions();
  const { user: currentUser } = useAuth();
  const [showWorkbook,setShowWorkbook] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [buFilter, setBuFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [employmentStatusFilter, setEmploymentStatusFilter] = useState('');
  
  const [classes,setClasses]=useState<string[]>([]),[branch,setBranch]=useState('');
  const [directory,setDirectory]=useState<Record<string,DirectoryRow>>({}),[dirError,setDirError]=useState(''),[revision,refreshDirectory]=useState(0);
  const [selected,setSelected]=useState<Set<string>>(new Set()),[exporting,setExporting]=useState(false);
  useEffect(()=>{let active=true;setDirectory({});setSelected(new Set());setDirError('');if(currentUser)lifecycle<DirectoryRow[]>('employee_classification_directory',{}).then(rows=>{if(active)setDirectory(Object.fromEntries(rows.map(r=>[r.id,r])));}).catch(e=>{if(active)setDirError(e.message);});return()=>{active=false;};},[currentUser?.id,revision]);
  const [isEditModalOpen, setEditModalOpen] = useState(false);
  const [userToEdit, setUserToEdit] = useState<User | null>(null);
  
  const queryParams = new URLSearchParams(location.search);
  const initialTab = queryParams.get('tab') === 'review' ? 'review' : queryParams.get('tab') === 'inactive' ? 'inactive' : 'list';
  const [activeTab, setActiveTab] = useState(initialTab);

  const { businessUnits } = useBusinessUnits();
  const accessibleBus = useMemo(() => getAccessibleBusinessUnits(businessUnits), [getAccessibleBusinessUnits, businessUnits]);

  useEffect(() => {
      const params = new URLSearchParams(location.search);
      const tab = params.get('tab');
      if (tab === 'review') {
          setActiveTab('review');
      } else if (tab === 'inactive') {
          setActiveTab('inactive');
      } else {
          setActiveTab('list');
      }
  }, [location.search]);
  
  // State for pending review counts
  const [pendingReviewCount, setPendingReviewCount] = useState<number | null>(null);
  const { users, loading: usersLoading, error: usersError, refetchUsers } = useUsers();

  const departments = useMemo(() => [...new Set(users.map(u => u.department))].sort(), [users]);
  const employmentStatuses = useMemo(() => [...new Set(users.map(u => u.employmentStatus).filter(Boolean) as string[])].sort(), [users]);
  const activeRoles = useMemo(() => new Set(currentUser?.roles?.length ? currentUser.roles : currentUser ? [currentUser.role] : []), [currentUser]);
  const canEditEmploymentDetails = activeRoles.has(Role.HRManager)
    || activeRoles.has(Role.HRStaff)
    || (activeRoles.has(Role.Admin) && !activeRoles.has(Role.IT));

  const canSeeHistory = canEditEmploymentDetails || activeRoles.has(Role.BOD);
  const accessControl = useMemo(() => {
    const role = currentUser?.role;
    const base = { canView: false, canEdit: false, scope: 'none' as 'none' | 'global' | 'buDept' | 'bu' | 'team' | 'logs' };
    switch (role) {
      case Role.Admin:
      case Role.HRManager:
      case Role.HRStaff:
        return { canView: true, canEdit: true, scope: 'global' as const };
      case Role.BOD:
        return { canView: true, canEdit: false, scope: 'global' as const };
      case Role.GeneralManager:
        return { canView: true, canEdit: false, scope: 'buDept' as const };
      case Role.OperationsDirector:
      case Role.BusinessUnitManager:
        return { canView: true, canEdit: false, scope: 'bu' as const };
      case Role.Manager:
        return { canView: true, canEdit: false, scope: 'team' as const };
      case Role.Auditor:
        return { canView: true, canEdit: false, scope: 'logs' as const };
      default:
        return base; // Employee, Finance, IT, etc. -> no view
    }
  }, [currentUser]);
  const canFullyEditEmployees = can('Employees', Permission.Edit) && accessControl.canEdit;
  
  const availableBusOptions = useMemo(() => {
    if (accessControl.scope === 'global' || accessControl.scope === 'logs') {
      return businessUnits;
    }
    return accessibleBus;
  }, [accessControl.scope, accessibleBus, businessUnits]);

  useEffect(() => {
    if (currentUser?.role !== Role.Admin && currentUser?.role !== Role.HRManager && currentUser?.role !== Role.HRStaff) return;

    if (activeTab === 'review') return; // The open queue supplies its exact loaded count.
    let active = true;
    setPendingReviewCount(null);
    const fetchCounts = async () => {
      try {
        const [registrations, documents, changes] = await Promise.all([
          supabase.rpc('get_pending_registrations').select('id'),
          supabase.from('user_documents').select('id').eq('status', UserDocumentStatus.Pending),
          supabase.from('profile_change_requests').select('submission_id').eq('status', ChangeHistoryStatus.Pending),
        ]);
        for (const result of [registrations, documents, changes]) if (result.error) throw result.error;
        if (active) setPendingReviewCount(hrReviewCount(Array.isArray(registrations.data) ? registrations.data : registrations.data ? [registrations.data] : [], documents.data || [], (changes.data || []).map(c => c.submission_id)));
      } catch (err) {
        console.error('Failed to fetch pending counts', err);
        if (active) setPendingReviewCount(null);
      }
    };
    fetchCounts();
    return () => { active = false; };
  }, [currentUser, activeTab]);

  // Filter users based on RBAC scope + UI filters
  const filteredUsers = useMemo(() => {
    const accessibleBuNames = (accessControl.scope === 'global' || accessControl.scope === 'logs')
      ? null
      : (accessibleBus.length ? new Set(accessibleBus.map(b => b.name)) : null);
    const scope = accessControl.scope;

    const withinScope = (user: User) => {
      if (!accessControl.canView) return false;
      if (scope === 'global' || scope === 'logs') return true;
      if (scope === 'buDept') {
        const buOk = !currentUser?.businessUnit || user.businessUnit === currentUser.businessUnit;
        const deptOk = !currentUser?.department || user.department === currentUser.department;
        return buOk && deptOk;
      }
      if (scope === 'bu') {
        return !currentUser?.businessUnit || user.businessUnit === currentUser.businessUnit;
      }
      if (scope === 'team') {
        // Prefer explicit managerId; fallback to same dept
        if (user.managerId && currentUser?.id) return user.managerId === currentUser.id;
        return !!currentUser?.department && user.department === currentUser.department;
      }
      return false;
    };

    return users
      .filter(user => {
        if (!accessibleBuNames) return true;
        if (!user.businessUnit) return true;
        return accessibleBuNames.has(user.businessUnit);
      })
      .filter(withinScope)
      .filter(user => {
        const nameMatch = user.name.toLowerCase().includes(searchTerm.toLowerCase());
        const buMatch = !buFilter || user.businessUnit === buFilter;
        const deptMatch = !departmentFilter || user.department === departmentFilter;
        const row=directory[user.id];
        if(classes.length&&!classes.includes(row?.classification||'Unclassified'))return false;
        if(branch&&(row?.location||'Unspecified')!==branch)return false;
        const statusMatch = !statusFilter || (row?.record_status||user.status) === statusFilter;
        const employmentStatusMatch = !employmentStatusFilter || user.employmentStatus === employmentStatusFilter;
        return nameMatch && buMatch && deptMatch && statusMatch && employmentStatusMatch;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [searchTerm, buFilter, departmentFilter, statusFilter, employmentStatusFilter, accessibleBus, users, accessControl, currentUser,classes,branch,directory]);

  const handleView = (userId: string) => {
    const targetPath = `/users/${userId}`;
    navigate(targetPath);

    const usesHashRouter = window.location.hash.startsWith('#/');
    const fallbackPath = usesHashRouter ? `/#${targetPath}` : targetPath;
    window.setTimeout(() => {
      const currentPath = usesHashRouter
        ? window.location.hash.replace(/^#/, '')
        : window.location.pathname;
      if (currentPath !== targetPath) {
        window.location.assign(fallbackPath);
      }
    }, 0);
  };

  const handleEdit = (user: User) => {
    if (canFullyEditEmployees || canEditEmploymentDetails) {
        setUserToEdit(user);
        setEditModalOpen(true);
    } else {
        alert("You don't have permission to edit this user.");
    }
  };
  
  const handleCloseModal = () => {
      setEditModalOpen(false);
      setUserToEdit(null);
  };
  
  const handleAdminSave = async (updatedProfileData: Partial<User>, options?: { endDateReason?: string }) => {
      if (!userToEdit) return;

      const previousEndDate = formatEmploymentDateOnly(userToEdit.endDate ?? null);
      const nextEndDate = formatEmploymentDateOnly(updatedProfileData.endDate ?? null);
      const endDateChanged = previousEndDate !== nextEndDate;

      const persistEndDateChange = async () => {
        if (!endDateChanged) return;
        const { error } = await supabase.rpc('set_employee_end_date', {
          p_target_user_id: userToEdit.id,
          p_end_date: nextEndDate,
          p_reason: options?.endDateReason || '',
        });
        if (error) throw error;
      };

      if (!canFullyEditEmployees && canEditEmploymentDetails) {
        const { error } = await supabase.rpc('update_employee_employment_details', {
          p_target_user_id: userToEdit.id,
          p_position: updatedProfileData.position || null,
          p_date_hired: formatEmploymentDateOnly(updatedProfileData.dateHired ?? null),
          p_employment_status: updatedProfileData.employmentStatus || null,
        });
        if (error) {
          alert(error.message || 'Failed to update employment details.');
          return;
        }
        try {
          await persistEndDateChange();
        } catch (lifecycleError: any) {
          alert(lifecycleError?.message || 'Failed to confirm the end-date change.');
          return;
        }
        await refetchUsers();
        handleCloseModal();
        alert(`Employment details for ${userToEdit.name} updated.`);
        return;
      }

      const formatDateOnly = (d?: Date | string | null) => {
        if (!d) return null;
        if (typeof d === 'string') {
          const clean = d.split('T')[0]?.trim();
          if (!clean) return null;
          // Support dd/mm/yyyy or mm/dd/yyyy if user types it
          if (clean.includes('/')) {
            const parts = clean.split('/');
            if (parts.length === 3) {
              const [p1, p2, p3] = parts;
              // assume dd/mm/yyyy
              const normalized = `${p3}-${p2.padStart(2, '0')}-${p1.padStart(2, '0')}`;
              return normalized;
            }
          }
          return clean;
        }
        return new Date(d).toISOString().split('T')[0];
      };
      const birthDateValue = updatedProfileData.birthDate ?? userToEdit.birthDate ?? null;
      const hireDateValue = updatedProfileData.dateHired ?? userToEdit.dateHired ?? null;

      const payload: any = {
        employee_id: updatedProfileData.employeeId,
        full_name: updatedProfileData.name,
        email: updatedProfileData.email,
        department: updatedProfileData.department,
        department_id: updatedProfileData.departmentId,
        business_unit: updatedProfileData.businessUnit,
        business_unit_id: updatedProfileData.businessUnitId,
        position: updatedProfileData.position,
        reports_to: updatedProfileData.reportsTo,
        birth_date: formatDateOnly(birthDateValue),
        date_hired: formatDateOnly(hireDateValue),
        status: updatedProfileData.status,
        employment_status: updatedProfileData.employmentStatus,
        rate_type: updatedProfileData.rateType,
        rate_amount: updatedProfileData.rateAmount,
        tax_status: updatedProfileData.taxStatus,
        salary_basic: updatedProfileData.salary?.basic,
        salary_deminimis: updatedProfileData.salary?.deminimis,
        salary_reimbursable: updatedProfileData.salary?.reimbursable,
        sss_no: updatedProfileData.sssNo,
        pagibig_no: updatedProfileData.pagibigNo,
        philhealth_no: updatedProfileData.philhealthNo,
        tin: updatedProfileData.tin,
        emergency_contact_name: updatedProfileData.emergencyContact?.name,
        emergency_contact_relationship: updatedProfileData.emergencyContact?.relationship,
        emergency_contact_phone: updatedProfileData.emergencyContact?.phone,
        bank_name: updatedProfileData.bankingDetails?.bankName,
        bank_account_number: updatedProfileData.bankingDetails?.accountNumber,
        bank_account_type: updatedProfileData.bankingDetails?.accountType,
        leave_quota_vacation: updatedProfileData.leaveQuotaVacation ?? null,
        leave_quota_sick: updatedProfileData.leaveQuotaSick ?? null,
        leave_last_credit_date: formatDateOnly(updatedProfileData.leaveLastCreditDate ?? null),
      };

      // Remove undefined to avoid overwriting with null
      Object.keys(payload).forEach((key) => {
        if (payload[key] === undefined) delete payload[key];
      });

      const { error } = await supabase
        .from('hris_users')
        .update(payload)
        .eq('id', userToEdit.id);

      if (error) {
        console.error('Error updating user', error);
        alert('Failed to update profile.');
        return;
      }
      try {
        await persistEndDateChange();
      } catch (lifecycleError: any) {
        alert(lifecycleError?.message || 'Failed to confirm the end-date change.');
        return;
      }

      // Refresh list to reflect updates
      await refetchUsers();

      handleCloseModal();
      alert(`Profile for ${userToEdit.name} updated.`);
  };
  
  const handleTabChange = (tab: string) => {
      setActiveTab(tab);
      navigate(`?tab=${tab}`, { replace: true });
  };
  
  const tabClass = (tabName: string) =>
    `flex items-center whitespace-nowrap py-3 px-1 border-b-2 font-medium text-sm transition-colors ${
      activeTab === tabName
        ? 'border-indigo-500 text-indigo-600 dark:text-indigo-400'
        : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'
    }`;

  return (
    <div className="space-y-6">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Employee Management</h1>
        {currentUser?.id && (activeRoles.has(Role.HRManager) || activeRoles.has(Role.BOD)) && (
          <button onClick={() => navigate("/employees/documents")} className="rounded-xl bg-teal-700 px-4 py-3 font-semibold text-white hover:bg-teal-800">Documents &amp; Signatures</button>
        )}
        {currentUser?.id && (activeRoles.has(Role.HRManager)||activeRoles.has(Role.BOD)) && <><EmployerRegistry key={"registry-"+currentUser.id}/><FileReview key={currentUser.id}/></>}
        {isBod(currentUser) && <button onClick={() => navigate('/employee-snapshot?mode=browse')} className="rounded-xl bg-violet-600 px-4 py-3 font-semibold text-white">Open Employee Snapshot · BOD only</button>}
        
        <div className="border-b border-gray-200 dark:border-gray-700">
            <nav className="-mb-px flex flex-wrap gap-x-6" aria-label="Tabs">
                <button onClick={() => handleTabChange('list')} className={tabClass('list')}>
                    Employee List
                </button>
                {canSeeHistory && <button onClick={() => handleTabChange('inactive')} className={tabClass('inactive')}>
                    Inactive &amp; resigned
                </button>}
                {(currentUser?.role === Role.Admin || currentUser?.role === Role.HRManager || currentUser?.role === Role.HRStaff) && (
                  <button onClick={() => handleTabChange('review')} className={tabClass('review')}>
                      HR Review Queue
                      {pendingReviewCount !== null && pendingReviewCount > 0 && (
                          <span className="ml-2 inline-flex items-center justify-center h-6 w-6 rounded-full bg-red-500 text-xs font-bold text-white">
                              {pendingReviewCount}
                          </span>
                      )}
                  </button>
                )}
            </nav>
        </div>

        {activeTab === 'inactive' && canSeeHistory &&
          <InactiveHistory key={currentUser?.id} users={users} loading={usersLoading} error={usersError} retry={refetchUsers}/>}
        {(activeTab === 'list' || (activeTab === 'inactive' && !canSeeHistory)) && (
            <>
                {canFullyEditEmployees && canEditEmploymentDetails && <><button type="button" aria-expanded={showWorkbook} className="font-semibold text-indigo-700 underline dark:text-indigo-300" onClick={()=>setShowWorkbook(!showWorkbook)}>Connect employee profiles</button>{showWorkbook && <React.Suspense fallback={<p>Loading profile review…</p>}><ProfileWorkbookReview users={users} reload={refetchUsers} loading={usersLoading} failed={!!usersError}/></React.Suspense>}</>}
                <EditableDescription descriptionKey="employeeListDesc" className="mt-1" />
                <Card>
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4 p-4">
                        <Input label="Search by Name" id="search-name" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} placeholder="e.g., John Doe" />
                        <div>
                            <label htmlFor="bu-filter" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Business Unit</label>
                            <select id="bu-filter" value={buFilter} onChange={e => setBuFilter(e.target.value)} className="mt-1 block w-full pl-3 pr-10 py-2 text-base border-gray-300 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm rounded-md dark:bg-gray-700 dark:border-gray-600 dark:text-white">
                                <option value="">All Accessible</option>
                                {availableBusOptions.map(bu => <option key={bu.id} value={bu.name}>{bu.name}</option>)}
                            </select>
                        </div>
                         <div>
                            <label htmlFor="dept-filter" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Department</label>
                            <select id="dept-filter" value={departmentFilter} onChange={e => setDepartmentFilter(e.target.value)} className="mt-1 block w-full pl-3 pr-10 py-2 text-base border-gray-300 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm rounded-md dark:bg-gray-700 dark:border-gray-600 dark:text-white">
                                <option value="">All</option>
                                {departments.map(dept => <option key={dept} value={dept}>{dept}</option>)}
                            </select>
                        </div>
                         <div>
                            <label htmlFor="status-filter" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Employee Record Status</label>
                            <select id="status-filter" value={statusFilter} onChange={e => setStatusFilter(e.target.value as any)} className="mt-1 block w-full pl-3 pr-10 py-2 text-base border-gray-300 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm rounded-md dark:bg-gray-700 dark:border-gray-600 dark:text-white">
                                <option value="">All</option>
                                <option value="Active">Active</option>
                                <option value="Inactive">Inactive</option><option>Separated</option>
                            </select>
                        </div>
                        <div>
                            <label htmlFor="employment-status-filter" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Employment Status</label>
                            <select id="employment-status-filter" value={employmentStatusFilter} onChange={e => setEmploymentStatusFilter(e.target.value)} className="mt-1 block w-full pl-3 pr-10 py-2 text-base border-gray-300 focus:outline-none focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm rounded-md dark:bg-gray-700 dark:border-gray-600 dark:text-white">
                                <option value="">All</option>
                                {employmentStatuses.map(status => <option key={status} value={status}>{status}</option>)}
                            </select>
                        </div>
                    </div>
                </Card>
                <Card>
                    <div className="p-4 space-y-3">
                      <fieldset><legend className="font-semibold">Employee classification</legend><div className="flex flex-wrap gap-3">{[...classifications,'Unclassified'].map(c=><label key={c}><input type="checkbox" checked={classes.includes(c)} onChange={e=>setClasses(e.target.checked?[...classes,c]:classes.filter(v=>v!==c))}/> {c}</label>)}</div></fieldset>
                      <label>Branch / Location <select className="rounded border p-1 dark:bg-gray-700" value={branch} onChange={e=>setBranch(e.target.value)}><option value="">All locations</option>{[...new Set(Object.values(directory).map(r=>r.location||'Unspecified'))].sort().map(l=><option key={l}>{l}</option>)}</select></label>
                      {canEditEmploymentDetails&&(can('Employees',Permission.Export)||can('EmployeeList',Permission.Export))&&<div className="flex flex-wrap gap-4">{['Filtered employees','Entire authorized masterlist'].map((label,i)=><button className="underline" key={label} disabled={exporting} onClick={async()=>{setExporting(true);setDirError('');try{await exportEmployees(r=>i===1||((!classes.length||classes.includes(r.classification||'Unclassified'))&&(!branch||(r.location||'Unspecified')===branch)&&(!buFilter||r.business_unit===buFilter)&&(!departmentFilter||r.department===departmentFilter)&&(!employmentStatusFilter||r.employment_status===employmentStatusFilter)&&(!statusFilter||r.record_status===statusFilter)&&(!searchTerm||(r.name||'').toLowerCase().includes(searchTerm.toLowerCase()))));}catch(e){setDirError((e as Error).message);}finally{setExporting(false);}}}>Export to Excel · {label}</button>)}</div>}
                      {canEditEmploymentDetails&&can('Employees',Permission.Edit)&&<details><summary>Bulk update classifications</summary><div className="flex gap-4"><button className="underline" onClick={()=>setSelected(new Set(filteredUsers.map(u=>u.id)))}>Select all {filteredUsers.length} listed</button><button onClick={()=>setSelected(new Set())}>Clear selection</button></div><ClassEditor ids={filteredUsers.filter(u=>selected.has(u.id)).map(u=>u.id)} onSaved={()=>refreshDirectory(n=>n+1)}/></details>}
                      {dirError&&<p role="alert">{dirError} <button onClick={()=>refreshDirectory(n=>n+1)}>Retry</button></p>}
                    </div>
                    <EmployeeTable directory={directory} selected={selected} toggle={canEditEmploymentDetails&&can('Employees',Permission.Edit)?id=>setSelected(prev=>{const next=new Set(prev);if(next.has(id))next.delete(id);else next.add(id);return next;}):undefined} users={filteredUsers} onView={handleView} onEdit={handleEdit} />
                </Card>
            </>
        )}

        {activeTab === 'review' && (
            <HRReviewQueue key={currentUser?.id} onCountChange={setPendingReviewCount} />
        )}
        
        {isEditModalOpen && userToEdit && (
            <ProfileEditModal 
                isOpen={isEditModalOpen}
                onClose={handleCloseModal}
                user={userToEdit}
                onSave={handleAdminSave}
                onSaveDraft={() => {}} // No-op for admin edit
                draft={null}
                isAdminEdit={true}
                canManageEndDate={activeRoles.has(Role.Admin) || activeRoles.has(Role.HRManager) || activeRoles.has(Role.HRStaff)}
                canEditEmployeeId={currentUser?.role === Role.HRManager || currentUser?.role === Role.HRStaff}
                employmentFieldsOnly={!canFullyEditEmployees && canEditEmploymentDetails}
            />
        )}
    </div>
  );
};

export default EmployeeList;

