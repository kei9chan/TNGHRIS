import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const read = (path) => fs.readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const [leave, importPage, packages, approvals, hook, widget, links, migration] = await Promise.all([
  read('pages/payroll/Leave.tsx'),
  read('pages/payroll/LeaveBalanceImport.tsx'),
  read('modules/payroll/PayPackagesPage.tsx'),
  read('pages/ApprovalCenter.tsx'),
  read('hooks/useAdditionalApprovals.ts'),
  read('components/dashboard/ApprovalWidget.tsx'),
  read('services/approvalDeepLinks.ts'),
  read('supabase/migrations/20260922014934_pay_package_approval_inbox.sql'),
]);

assert.match(leave, /canAddLeaveBalances[\s\S]*Add Leave/);
assert.match(leave, /Role\.Admin, Role\.HRManager, Role\.HRStaff, Role\.BOD/);
// File handling moved to the shared importer. The balance screen reviews saved batches.
const input = await read('modules/payroll/PayrollInputImport.tsx');
const inputSql = await read('supabase/migrations/20260923065143_normal_payroll_input_templates_and_previous_payment.sql');
const balances = await read('supabase/migrations/20260922000731_leave_management_redesign_and_balance_migration.sql');
assert.match(importPage, /to="\/payroll\/import\/leave-balances"/);
assert.match(input, /Download template \(XLSX\)/);
assert.match(input, /Download template \(CSV\)/);
assert.match(input, /accept="\.csv,\.xlsx" disabled=\{busy\|\|!canImport\}/);
assert.match(input, /setCanImport\(data\.canImport\)/);
assert.match(inputSql, /'canImport',private\.actual_attendance_access\(p_scope\)/);
assert.match(inputSql, /if not private\.actual_attendance_access\(p_scope\) then raise exception/);
assert.match(balances, /private\.leave_balance_migration_access\(\).*public\.is_hr_or_admin\(\) or public\.has_active_role\('Board of Director'\)/);
assert.match(balances, /if b\.created_by=actor then raise exception/);
assert.match(importPage, /batch\.can_act&&/);
assert.match(importPage, /rpc\('review_leave_balance_migration'/);
assert.match(packages, /Pending for approval \(\$\{pendingPackages\.length\}\)/);
assert.match(packages, /Waiting for/);
assert.match(packages, /Review &amp; decide/);
assert.match(approvals, /kind: 'pay_package'/);
assert.match(hook, /pendingPayPackageApprovals/);
assert.match(widget, /pay_package:'Pay Packages'/);
assert.match(links, /\/approvals\?type=pay_package&item=/);
assert.match(migration, /step->>'userId'=actor::text/);
assert.match(migration, /private\.payroll_package_scope_permission/);
assert.match(migration, /revoke all on function public\.get_payroll_pay_package_approval_workspace\(\) from public,anon,authenticated/);

console.log('Passed leave-balance access and pay-package approval inbox tests.');
