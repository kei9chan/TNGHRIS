import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const db=new PGlite();
const me='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
await db.exec(`
 create role authenticated; create role anon; create schema private; create schema schedule_help;
 create function public.current_hris_user_id() returns uuid language sql as $$select '${me}'::uuid$$;
 create function private.payroll_actor_id() returns uuid language sql as $$select public.current_hris_user_id()$$;
 create function private.payroll_schedule_can_read(uuid) returns boolean language sql as $$select true$$;
 create function private.schedule_preset_visible(uuid) returns boolean language sql as $$select $1=public.current_hris_user_id()$$;
 create function schedule_help.manager(uuid) returns uuid language sql as $$select '${other}'::uuid$$;
 create function schedule_help.hr(uuid) returns uuid language sql as $$select '${other}'::uuid$$;
 create table payroll_schedule_publications(id int,employee_id uuid,effective_from date,version int,snapshot jsonb,approval_required boolean);
 create table payroll_schedule_overrides(publication_id int,decision text);
 create table hris_users(id uuid,full_name text,business_unit_id int);
 create table shift_templates(id int,name text,start_time time,end_time time,is_flexible boolean,paid_minutes int,business_unit_id int,schedule_kind text,created_by uuid);
 create table schedule_help.credits(id int,employee_id uuid,work_date date,reserved_by uuid,used_at timestamptz);
 insert into hris_users values('${me}','Employee',1),('${other}','Supervisor',1);
 insert into shift_templates values(1,'Day','09:00','18:00',false,480,1,'work','${me}'),(2,'Private','09:00','18:00',false,480,1,'work','${other}');
 insert into schedule_help.credits values(1,'${me}',current_date,null,null),(2,'${other}',current_date,null,null),(3,'${me}',current_date,'${other}',null);
 insert into payroll_schedule_publications values
 (1,'${me}','2026-12-28',1,'[{"kind":"rest"}]',false),
 (2,'${me}','2026-12-28',2,'[{"kind":"work"}]',true),
 (3,'${other}','2026-12-28',3,'[{"kind":"private"}]',false);`);
await db.exec(fs.readFileSync('supabase/migrations/20261229104500_personal_schedule_reads.sql','utf8'));
const read=async()=> (await db.query("select get_my_published_weeks('2026-12-28',1) w")).rows[0].w;
await db.exec('set role anon');
await assert.rejects(read(),/permission denied/);
await assert.rejects(db.query('select get_schedule_request_form()'),/permission denied/);
await db.exec('set role authenticated');
const form=(await db.query('select get_schedule_request_form() f')).rows[0].f;
assert.deepEqual(form.templates.map(t=>t.id),[1]);
assert.deepEqual(form.credits.map(c=>c.id),[1]);
assert.equal(form.managerName,'Supervisor');
assert.deepEqual((await read()).map(w=>w.before[0].kind),['rest']);
await db.exec("reset role;insert into payroll_schedule_overrides values(2,'approve');set role authenticated");
assert.deepEqual((await read()).map(w=>w.before[0].kind),['work']);
await db.close();
console.log('PASS: private schedule reads, filtered shifts and available credits, active publication only');
