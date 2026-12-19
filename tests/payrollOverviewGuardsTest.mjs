// Run the existing six-stage guard suite in disposable PostgreSQL. No network or HRIS account.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const phase7 = readFileSync('supabase/migrations/20260906062342_payroll_approval_phase7.sql','utf8');
const block = (start,end) => {
  const a = phase7.indexOf(start), b = phase7.indexOf(end,a);
  assert(a >= 0 && b > a, 'Review the approval schema before continuing');
  return phase7.slice(a,b);
};
const db = new PGlite();
try {
  await db.exec(`
    create schema private;
    create table public.payroll_approval_runs(id uuid primary key);
    create table public.hris_users(id uuid primary key);
    ${block('create table public.payroll_approval_actions','create table public.payroll_disbursements')}
    ${block('create function private.payroll_approval_stage','create function private.payroll_approval_role')}
    ${block('create function private.payroll_validate_approval_action','create function public.act_on_payroll_approval')}`);
  await db.exec(readFileSync('tests/payrollPhase7Guards.sql','utf8'));
  const res = await db.query('select count(*)::int n from public.payroll_approval_actions');
  assert.equal(res.rows[0].n,0);
  console.log('PASS: six steps, wrong stage, simultaneous retry, denial, final lock and two distinct board approvals.');
} finally { await db.close(); }
