import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const db=new PGlite();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [manager,report,peer,outside,a,b]=[1,2,3,4,90,91].map(id);
await db.exec(`
 create role authenticated;create role anon;create schema private;create schema auth;
 create function public.current_hris_user_id() returns uuid language sql as $$select '${manager}'::uuid$$;
 create function auth.uid() returns uuid language sql as $$select public.current_hris_user_id()$$;
 create function private.payroll_actor_id() returns uuid language sql as $$select auth.uid()$$;
 create function private.payroll_schedule_can_edit(uuid) returns boolean language sql as $$select $1='${report}'$$;
 create function private.schedule_team_can_manage(uuid) returns boolean language sql as $$select private.payroll_schedule_can_edit($1)$$;
 create function private.is_direct_reporting_manager(uuid,uuid) returns boolean language sql as $$select $2='${report}'$$;
 create table hris_users(id uuid,auth_user_id uuid,business_unit_id uuid,status text,full_name text,reports_to text,
  department text,position text,date_hired date,end_date date,is_duplicate boolean);
 create table user_roles(user_id uuid,role_id text,is_active boolean,scope_type text,allowed_business_unit_ids uuid[]);
 create table roles(id text,is_active boolean);
 create table business_units(id uuid,name text);
 create table service_areas(id uuid,name text,business_unit_id uuid);
 create table payroll_schedule_publications(id int,employee_id uuid,business_unit_id uuid,effective_from date,effective_to date,version int,snapshot jsonb,approval_required boolean);
 create table payroll_schedule_overrides(publication_id int,decision text);
 create table leave_requests(employee_id uuid,business_unit_id uuid,start_date date,end_date date,duration_days numeric,start_time text,end_time text,status text,approver_configuration_required boolean,reason text);
 create table wfh_requests(employee_id uuid,business_unit_id uuid,date date,end_date date,status text,approver_configuration_required boolean);
 create table official_business_requests(employee_id uuid,business_unit_id uuid,work_date date,starts_at timestamptz,ends_at timestamptz,status text);
 create table ot_requests(employee_id uuid,business_unit_id uuid,date date,start_time time,end_time time,status text,approver_configuration_required boolean);
 insert into roles values('Business Unit Manager',true);
 insert into user_roles values('${manager}','Business Unit Manager',true,'HOME_ONLY',array['${b}']::uuid[]);
 insert into business_units values('${a}','A'),('${b}','B');
 insert into hris_users values
 ('${manager}','${manager}','${a}','Active','Manager',null),
 ('${report}',null,'${a}','Active','Direct','${manager}'),
 ('${peer}',null,'${a}','Active','Peer','another'),
 ('${outside}',null,'${b}','Active','Other',null),
 ('${id(5)}',null,'${a}','Inactive','hidden',null);
 insert into payroll_schedule_publications values
 (1,'${peer}','${a}','2026-12-28','2027-01-03',1,'[{"kind":"work","date":"2026-12-31","start":"08:00","end":"16:00","name":"hidden"},{"kind":"rest","date":"2027-01-01","compensatoryRequest":"hidden"}]',false),
 (2,'${peer}','${a}','2026-12-28','2027-01-03',2,'[{"kind":"rest","date":"2026-12-31"}]',true),
 (3,'${peer}','${b}','2026-12-28','2027-01-03',3,'[{"kind":"work","date":"2026-12-31","start":"10:00"}]',false);
 insert into leave_requests values('${peer}','${a}','2026-12-31','2026-12-31',0.5,'08:00','12:00','Approved',false,'hidden');
 insert into wfh_requests values('${peer}','${a}','2026-12-30',null,'Pending',false),('${peer}','${b}','2026-12-31',null,'Approved',false);
`);
await db.exec(fs.readFileSync('supabase/migrations/20261231220500_unit_published_schedules.sql','utf8'));
const get=async(start='2026-12-28',unit=null,employee=null)=>
 (await db.query('select public.get_unit_published_schedule($1,$2,$3) result',[start,unit,employee])).rows[0].result;
const denied=e=>e.code==='42501';
await db.exec('set role anon');
await assert.rejects(get(),denied);
await db.exec('reset role;set role authenticated');
const roster=await get();
assert.deepEqual(roster.units,[{id:a,name:'A'}]);
assert.deepEqual(roster.people.map(x=>x.id),[report,manager,peer]);
assert.equal(JSON.stringify(roster).includes('hidden'),false);
const direct=roster.people[0],other=roster.people[2];
assert.ok(direct.direct && direct.canEdit);
assert.ok(!other.direct && !other.canEdit);
assert.deepEqual(other.entries.map(e=>e.kind),['work','rest']);
assert.equal(other.entries[1].compensatory,true);
assert.deepEqual(other.events.map(e=>e.label),['Half-day leave']);
await assert.rejects(get(undefined,b),denied);
await assert.rejects(get('2027-01-02',a,peer),e=>e.code==='22023');
assert.deepEqual((await get('2027-01-01',a,outside)).people,[]);
const month=await get('2027-01-01',a,peer);
assert.equal(month.people.length,1);
assert.deepEqual(month.people[0].entries,[other.entries[1]]);
await db.exec("reset role;insert into payroll_schedule_overrides values(2,'approve');update user_roles set scope_type='SPECIFIC';set role authenticated");
assert.deepEqual((await get()).people.map(x=>x.id),[outside]);
await assert.rejects(get(undefined,a),denied);
await db.exec("reset role;update user_roles set scope_type='HOME_ONLY';set role authenticated");
assert.deepEqual((await get()).people[2].entries.map(e=>e.kind),['rest']);
await db.exec('reset role;update user_roles set is_active=false;set role authenticated');
await assert.rejects(get(),denied);
await db.close();
console.log('PASS role and unit restrictions, limited fields, current publication, approval, availability, month boundaries and revoked access.');
