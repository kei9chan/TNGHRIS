import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
export async function assignmentDatabase(){
const db=new PGlite();
const sql=file=>readFileSync(file,'utf8');
await db.exec(`create role anon; create role authenticated; create schema auth; create schema telegram_private;
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
  create function public.current_hris_user_id() returns uuid language sql stable as $$select auth.uid()$$;
  create table auth.users(id uuid primary key,deleted_at timestamptz,banned_until timestamptz);
  create table hris_users(id uuid primary key,status text,full_name text,auth_user_id uuid);
  create table notifications(user_id text,title text,is_read boolean);
`);
await db.exec(sql('tests/fixtures/telegramWorkflows.sql'));
await db.exec(`
  grant usage on schema auth to authenticated;
  create table business_units(id uuid primary key,name text);
  create table user_roles(user_id uuid,role_id text,is_active boolean default true);
  create table role_permissions(role_id text,resource_id text,permissions text[]);
  create table resources(id text,is_active boolean);
  create table nte_approvals(nte_id uuid,approver_user_id uuid);
  alter table incident_reports add column business_unit_id uuid,add column involved_employee_ids uuid[];
  alter table ntes add column recipient_name_snapshot text,add column nte_number text,add column created_at timestamptz default now()-interval '3 days',
    add column receipt_recorded_at timestamptz,add column response_stage text,add column workflow_history jsonb;
  alter table private.nte_receipts add column received_at timestamptz,add column method text,add column proof text,add column recorded_by uuid;
  create function private.effective_role_ids(uuid) returns table(role_id text) language sql stable as $$select r.role_id from public.user_roles r where user_id=$1 and is_active$$;
  create or replace function private.can_view_nte(uuid) returns boolean language sql stable as $$select exists(select from public.ntes n join public.incident_reports i on i.id=n.incident_report_id where n.id=$1 and (n.recipient_employee_id=auth.uid() or exists(select from public.test_managers t where t.user_id=auth.uid() and t.business_unit_id=i.business_unit_id)))$$;
  create view private.nte_followup_cases as select id,recipient_employee_id,approval_version version,(receipt_recorded_at is null and status='Issued') awaiting from ntes;
  create function private.nte_service_report(date,boolean) returns jsonb language sql as $$select coalesce(jsonb_agg(jsonb_build_object('id',id,'serviceDays',5,'ageDays',9)),'[]') from private.nte_followup_cases where awaiting$$;
  create function private.nte_notify(uuid,text,text,text) returns void language sql as $$select$$;
  create table telegram_private.accounts(user_id uuid,chat_id bigint);
  create table telegram_private.jobs(user_id uuid,chat_id bigint,kind text,category text,event_key text,entity_id uuid,path text,payload jsonb,state text default 'queued',unique(user_id,event_key));
  create function telegram_private.alert_mode(uuid) returns text language sql as $$select 'all'::text$$;
  create function telegram_private.deliverable(telegram_private.jobs) returns boolean language sql as $$select true$$;
  create function telegram_private.enqueue(p_user uuid,p_category text,p_key text,p_entity uuid default null,p_path text default '/notifications',p_payload jsonb default '{}') returns void language sql as $$
    insert into telegram_private.jobs(user_id,chat_id,kind,category,event_key,entity_id,path,payload)
    select user_id,chat_id,'notification',p_category,p_key,p_entity,p_path,p_payload from telegram_private.accounts where user_id=p_user on conflict do nothing $$;
  insert into resources values('NTEs',true);
  insert into role_permissions values('HR Manager','NTEs',array['manage']),('HR Staff','NTEs',array['create']);
`);
await db.exec(sql('supabase/migrations/20261208062847_nte_personal_service_assignments.sql'));
await db.exec(sql('supabase/migrations/20261208064140_nte_service_rpc_bindings.sql'));
await db.exec(sql('supabase/migrations/20261208073448_nte_service_bu_worklist_performance.sql'));

return db;
}
