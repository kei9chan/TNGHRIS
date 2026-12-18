import {readFileSync} from 'node:fs'
import {setup,id,as,rpc} from './nteReceiptDatabase.mjs'
export {id,as,rpc}
export async function monitorFixture(){
 const db=await setup()
 await db.exec(`
 create table public.holidays(date date);
 alter table public.ntes add column closed_at timestamptz;
 alter table public.nte_approvals add column status text,add column assigned_at timestamptz,add column route_step smallint,add column is_required boolean default true,add column actioned_at timestamptz;
 alter table public.resolutions add column incident_report_id uuid,add column decision_date timestamptz,add column created_at timestamptz,add column sent_to_employee_at timestamptz,add column employee_acknowledged_at timestamptz;
 create table if not exists private.nte_implementation(resolution_id uuid,status text,decision_service_at timestamptz);
 create schema case_correspondence;
 create table case_correspondence.audit(case_id uuid,actor uuid,action text,new_value jsonb,created_at timestamptz);
 create table case_correspondence.questions(id uuid default gen_random_uuid(), case_id uuid, created_at timestamptz, deadline timestamptz, sender uuid, recipient uuid, state text, kind text, replied_at timestamptz);
 create function case_correspondence.active() returns boolean language sql as $$select true$$;
 create function private.evaluation_hr_head() returns uuid language sql as $$select '${id(1)}'::uuid$$;
 create function private.can_access_incident_for_nte(uuid,uuid) returns boolean language sql as $$select true$$;
 create function public.attendance_incident_readable(uuid) returns boolean language sql as $$select true$$;
 create function private.user_can_handle_incident_case(uuid) returns boolean language sql as $$select true$$;
 create function private.bod_can_view_incident(uuid) returns boolean language sql as $$select true$$;
 create function public.has_feature_permission(text,text) returns boolean language sql as $$select true$$;
 insert into business_units values('${id(11)}','Zero BU');
 insert into test_managers values('${id(5)}','${id(10)}'),('${id(5)}','${id(11)}'),('${id(1)}','${id(11)}');
 update public.ntes set workflow_history=jsonb_build_array(jsonb_build_object('newStatus','Issued','timestamp',now()-interval '3 days'));
 alter table public.ntes enable row level security;
 create policy base on public.ntes for select to authenticated using(true);
 grant select on public.ntes,public.resolutions to authenticated;
 `)
 await db.exec(readFileSync('supabase/migrations/20261218072539_nte_accountability.sql','utf8'))
 await db.exec(`
  create table public.pipeline_stages(code text unique,name text,sort_order integer,is_locked boolean,updated_at timestamptz);
  insert into public.pipeline_stages values('nte-sent','NTE Sent',3,true,null);
  alter table public.incident_reports add column status text default 'Submitted',add column created_at timestamptz default now(),
    add column business_unit_name text default 'Test BU',add column assigned_to_name text,add column case_number int,add column nte_ids uuid[],
    add column nte_processing_complete boolean,add column sla_deadline timestamptz;
  update public.incident_reports i set nte_ids=array(select id from public.ntes where incident_report_id=i.id);
  alter table public.incident_reports enable row level security;
  create policy visible_incidents on public.incident_reports for select to authenticated using(case_number is distinct from 999);
  grant select on public.incident_reports to authenticated;
 `)
 await db.exec(readFileSync('supabase/migrations/20261218100326_nte_case_pipeline.sql','utf8'))
 return db
}
