// Isolated test data. Compose the existing loan migrations, never a live database client.
import {readFileSync} from 'node:fs';
export const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sql=file=>readFileSync('supabase/migrations/'+file+'.sql','utf8');
const slice=(text,from,to)=>{
  const a=text.indexOf(from),b=text.indexOf(to,a+from.length);
  if(a<0||b<0)throw Error('Missing loan fixture boundary '+from);
  return text.slice(a,b);
};
const dateTests=readFileSync('tests/loanDeductionStartDateTest.mjs','utf8');
const initial=sql('20261202224523_loan_employee_acknowledgment');
const stages=sql('20261202225847_loan_three_stage_approval_signature_manual_deductions');
const finance=sql('20260920223000_loans_debt_finance_workspace');
export const schema=[
  slice(dateTests,'create schema private;','create function inventory_recon.actor()'),
  `create role authenticated; create role anon; create schema auth;create schema telegram_private;
  create table telegram_private.jobs(entity_id uuid,category text,state text,created_at timestamptz);
  create table telegram_private.accounts(user_id uuid);
  create table public.payroll_access_scopes(id uuid primary key,business_unit_id uuid,name text,kind text default 'business_unit');
  create table public.hris_users(id uuid primary key,full_name text,employee_id text,business_unit_id uuid,status text default 'Active',is_duplicate boolean default false);
  create table public.payroll_debt_documents(id uuid primary key default gen_random_uuid(), debt_id uuid, added_by uuid, reviewed_by uuid,added_at timestamptz default now(), status text default 'Uploaded',source_type text,storage_path text,file_name text,secure_url text,document_title text);
  alter table payroll_debts add column document_path text,add column document_name text,add column created_at timestamptz default now(),
   add column approved_by uuid,add column approved_at timestamptz,add column hr_reviewed_by uuid,add column hr_reviewed_at timestamptz,
   add column finance_reviewed_by uuid,add column finance_reviewed_at timestamptz,add column submitted_by uuid, add column submitted_at timestamptz,
   add column finance_reviewer_id uuid,add column approval_comments text,add column returned_reason text;
  alter table payroll_debt_audit add column before_value jsonb,add column occurred_at timestamptz default now();
  alter table private.loan_manual_deductions add column created_at timestamptz default now();
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
  create function inventory_recon.actor() returns uuid language sql stable as $$select auth.uid()$$;
  create function public.current_hris_user_id() returns uuid language sql stable as $$select auth.uid()$$;
  create function private.payroll_net_money(jsonb,text) returns numeric language sql as $$select ($1->>$2)::numeric$$;
  create function private.payroll_employee_bu_scope(uuid) returns uuid language sql as $$select business_unit_id from public.hris_users where id=$1$$;
  create function private.payroll_debt_creator(uuid) returns boolean language sql as $$select auth.uid()='${id(1)}'::uuid$$;
  create function private.payroll_package_permission(uuid,uuid,text) returns boolean language sql as $$select private.payroll_debt_creator($2)$$;
  create function private.payroll_debt_oversight_view(uuid) returns boolean language sql as $$select false$$;
  create function private.payroll_debt_designated_finance() returns uuid language sql as $$select '${id(8)}'::uuid$$;
  create function private.payroll_debt_is_designated_finance() returns boolean language sql as $$select auth.uid()='${id(8)}'::uuid$$;
  create function private.payroll_debt_locked(uuid,date) returns boolean language sql as $$select false$$;
  create function private.loan_is_role(uuid,text) returns boolean language sql as $$select auth.uid()=case $2 when 'hr' then '${id(7)}' when 'finance' then '${id(8)}' when 'final' then '${id(9)}' end::uuid$$;
  create function private.loan_can_view(uuid) returns boolean language sql as $$select auth.uid() in ('${id(1)}','${id(7)}','${id(8)}','${id(9)}')$$;
  insert into payroll_access_scopes(id,business_unit_id,name) values
    ('${id(10)}','${id(10)}','TNG (Corporation)'),('${id(11)}','${id(11)}','The Dessert Museum'),('${id(12)}','${id(12)}','Bakebe - S Maison');
  insert into hris_users(id,full_name,employee_id,business_unit_id) values
    ${[1,2,3,4,5,6,7,8,9].map(n=>`('${id(n)}','Sample ${n}','EX-00${n}','${id(n===3?11:n===4?12:10)}')`).join(',')};
  select set_config('test.actor','${id(1)}',false);`,
  readFileSync('tests/fixtures/loanScheduleFunctions.sql','utf8'),
  slice(initial,'create table private.loan_acknowledgments','create function public.loan_acknowledgment_list'),
  slice(stages,'alter table private.loan_acknowledgments add column signature','CREATE OR REPLACE FUNCTION private.payroll_debt_creator'),
  slice(stages,'CREATE OR REPLACE FUNCTION private.inventory_legacy_debt_view','CREATE OR REPLACE FUNCTION public.create_payroll_debt_record'),
  `create function private.payroll_debt_view(p_id uuid) returns jsonb language sql as $$select private.inventory_legacy_debt_view(p_id)$$;`,
  slice(finance,'create or replace function public.get_payroll_debt_context','create function public.create_payroll_debt_record'),
  slice(finance,'create or replace function public.act_on_payroll_debt','do $$begin').replace('public.act_on_payroll_debt','public.inventory_legacy_act_on_payroll_debt'),
  slice(stages,'create function public.sign_loan_acknowledgment','update public.payroll_debts set status=\'Pending HR approval\' where debt_kind'),
  `create function public.act_on_payroll_debt(p_id uuid,p_action text,p_reason text,p_payload jsonb default '{}') returns jsonb language sql security definer as $$select public.inventory_legacy_act_on_payroll_debt(p_id,p_action,p_reason,p_payload)$$;`,
  slice(stages,'create function public.company_loan_register','do $$'),
  sql('20261203064100_loan_deduction_start_date'),
  sql('20261208221616_loan_csv_review_drafts'),
  slice(sql('20261210225716_loan_form_attachments'),'create or replace function public.loan_acknowledgment_form','create function private.loan_form_attachment_readable'),
].join('\n');
export const migration=sql('20261222015306_loan_parties');
export const sample=(emp=2)=>({employeeId:id(emp),kind:'existing_loan',source:'Company Loan',originalAmount:'12000',amountPaid:'0',openingBalance:'12000',
  issuedOn:'2026-12-01',balanceAsOf:'2026-12-10',signedOn:'2026-12-10',authorityReference:'SAMPLE-'+emp,firstDate:'2027-01-05',installment:'500',
  deductionBasis:'fixed_per_cutoff',term:1,installmentsPaid:0,notes:'12 months'});
export const proof=(emp=2)=>({employer:'ATHOUSANDCONCEPTS INC.',creditor:'ATHOUSANDCONCEPTS INC.',confirm:'yes',cutoffs:'24',credited:'0',
  released:'2026-12-01',first:'2027-01-05',releaseRef:'SAMPLE-R',ledgerRef:'SAMPLE-L',authorityRef:'SAMPLE-'+emp});
