import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sql=async s=>{try{await db.exec(s)}catch(e){console.error(e.message,e.where,e.position);throw e}};
const one=async(s,args=[])=>(await db.query(s,args)).rows[0]?.v;
const actor=n=>db.query("select set_config('test.actor',$1,false)",[id(n)]);
const migration=s=>fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(x=>x.endsWith('_'+s+'.sql')),'utf8');
await sql(`create schema auth;create schema private;create role anon;create role authenticated;
create function auth.uid() returns uuid language sql stable as $$select current_setting('test.actor')::uuid$$;
create table hris_users(id uuid primary key,auth_user_id uuid,full_name text,email text,employee_id text,status text,employment_status text,end_date date,is_duplicate boolean default false);
create table user_roles(user_id uuid,role_id text,is_active boolean default true);
create table roles(id text primary key,is_active boolean default true);
create function current_hris_user_id() returns uuid language sql stable security definer set search_path=public as $$select id from hris_users where auth_user_id=auth.uid() and status='Active'$$;
create function has_active_role(text) returns boolean language sql stable security definer set search_path=public as $$select exists(select from user_roles u join roles r on r.id=u.role_id where u.user_id=current_hris_user_id() and r.id=$1 and u.is_active and r.is_active)$$;
create function can_access_hris_user(uuid) returns boolean language sql stable security definer set search_path=public as $$select $1 <> '${id(99)}'$$;
create function private.payroll_actor_id() returns uuid language sql stable security definer set search_path=public as $$select auth_user_id from hris_users where id=current_hris_user_id() and not is_duplicate$$;
create function private.attendance_admin() returns boolean language sql stable security definer set search_path=public as $$select has_active_role('HR Staff') or has_active_role('HR Manager') or has_active_role('Admin')$$;
create table attendance_clock_sessions(id uuid, employee_id uuid,work_date date);
create table attendance_clock_events(id uuid, session_id uuid,action text,occurred_at timestamptz);
create table attendance_clock_adjustments(session_id uuid,revision integer,events jsonb);
create function private.attendance_session_events(uuid) returns jsonb language sql set search_path=public as $$select coalesce((select events from attendance_clock_adjustments where session_id=$1 order by revision desc limit 1),(select jsonb_agg(jsonb_build_object('type',action,'timestamp',occurred_at)) from attendance_clock_events where session_id=$1),'[]')$$;
create table time_events(id uuid,employee_id uuid,"timestamp" timestamptz,type text,source text);
create table attendance_records(employee_id uuid,date date,first_in timestamptz,last_out timestamptz,clock_in timestamptz,clock_out timestamptz);
create table private.payroll_actual_days(employee_id uuid,work_date date,events jsonb);
create table evaluations(id uuid primary key,name text,status text,target_employee_ids uuid[],updated_at timestamptz);
create table evaluation_assignments(id uuid primary key,evaluation_id uuid,employee_id uuid,due_date date,status text,completed_at timestamptz,evaluator_user_ids uuid[]);
create table evaluation_submissions(evaluation_id uuid,subject_employee_id uuid);
create table notifications(related_entity_id text,user_id text,type text,is_read boolean);
create table audit_logs(user_id text,user_email text,action text,entity text,entity_id text,details text);
alter table evaluations enable row level security; alter table evaluation_assignments enable row level security;
insert into roles(id) values('HR Staff'),('HR Manager'),('Employee'),('Board of Director'),('Admin'),('Manager');
`);
for(const [i,role] of ['HR Staff','HR Manager','HR Manager','Manager','Board of Director','Admin','Employee','HR Staff','Employee','Employee'].entries()){
 const n=i+1;
 await db.query("insert into hris_users(id,auth_user_id,full_name,employee_id,status) values($1,$1,$2,$3,$4)",[id(n),'Test '+n,n===2?'TNG-117':'X'+n,n===8||n===9?'Inactive':'Active']);
 await db.query("insert into user_roles(user_id,role_id) values ($1,$2)",[id(n),role]);
}
await sql(`insert into attendance_clock_sessions values('${id(51)}','${id(9)}','2026-11-01');
insert into attendance_clock_events values('${id(52)}','${id(51)}','CLOCK_IN','2026-11-01T22:00:00+08'),
 ('${id(53)}','${id(51)}','CLOCK_OUT','2026-11-02T06:00:00+08');
insert into time_events select id,'${id(9)}',occurred_at,action,'System' from attendance_clock_events;
insert into time_events values('${id(54)}','${id(9)}','2026-10-20T00:30:00+08','ClockIn','Manual');
insert into attendance_records values('${id(9)}','2026-11-01',now(),now(),null,null);
insert into evaluations values('${id(20)}','Shared','InProgress',array['${id(7)}','${id(10)}']::uuid[],now()),
 ('${id(21)}','Duplicate','InProgress',array['${id(7)}']::uuid[],now()),
 ('${id(22)}','Completed','InProgress',array['${id(7)}']::uuid[],now());
insert into evaluation_assignments values
 ('${id(31)}','${id(20)}','${id(7)}',current_date-30,'In Progress',null,array['${id(4)}']::uuid[]),
 ('${id(32)}','${id(20)}','${id(10)}',current_date,'Pending',null,array['${id(4)}']::uuid[]),
 ('${id(33)}','${id(21)}','${id(7)}',current_date-10,'Pending',null,array['${id(4)}']::uuid[]),
 ('${id(34)}','${id(22)}','${id(7)}',current_date,'Completed',now(),array['${id(4)}']::uuid[]);
insert into evaluation_submissions values ('${id(20)}','${id(7)}');
insert into notifications values ('${id(20)}','${id(4)}','EVALUATION_ASSIGNED',false),('${id(21)}','${id(4)}','EVALUATION_ASSIGNED',false);`);
await sql(migration('inactive_clock_history'));
await sql(migration('evaluation_removal_requests'));
const archive=(n=9,f=null,t=null)=>one('select inactive_clock_history($1,$2,$3) v',[id(n),f,t]);
const queue=()=>one('select evaluation_removal_workspace() v');
const act=(action='request',n=20,request=null,reason='Duplicate cycle')=>one('select evaluation_removal($1,$2,$3,$4,$5) v',[id(n),id(7),action,reason,request]);
await sql('set role anon');
await assert.rejects(archive,/permission denied/);await assert.rejects(queue,/permission denied/);
await sql('set role authenticated');
for(const n of [4,7,8,9]){await actor(n);await assert.rejects(archive,/required/);await assert.rejects(act,/HR access/);}
for(const n of [1,2,5,6]){
 await actor(n);const history=await archive();assert.equal(history.events.length,3);
 assert.equal(history.events[0].day,'2026-11-01');assert.equal(history.events[1].day,'2026-11-01');assert.equal(history.events[2].day,'2026-10-20');
 await assert.rejects(()=>archive(99),/required/);await assert.rejects(()=>archive(10),/not found/);
 assert.equal((await archive(9,'2026-10-20','2026-10-20')).events.length,1);
 await assert.rejects(()=>archive(9,'2026-10-20','2026-10-19'),/range/);
}
await actor(1);await assert.rejects(()=>act('delete'),/Head/);
await assert.rejects(()=>act('request',20,null,''),/reason/);
await assert.rejects(()=>act('request',22),/unfinished/);
await act();await act();
assert.equal((await queue()).pending.length,1);
let request=(await queue()).pending[0];assert.equal(request.answers,1);
for(const n of [1,3,4,5,6,7,8]){
 await actor(n);assert.equal((await queue()).head,false);
 if(n!==1)assert.equal((await queue()).pending.length,0);
 await assert.rejects(()=>act('approve',20,request.id),/HR access|Head/);
 await assert.rejects(()=>act('delete'),/HR access|Head/);
}
await actor(2);assert.equal((await queue()).head,true);assert.equal((await queue()).pending[0].id,request.id);
await assert.rejects(()=>act('approve',21,request.id),/changed/);
await act('decline',20,request.id);assert.equal((await queue()).pending.length,0);
await actor(1);await act();request=(await queue()).pending[0];
await actor(2);await act('approve',20,request.id);
await assert.rejects(()=>act('approve',20,request.id),/changed/);
await act('delete',21);await assert.rejects(()=>act('delete',22),/unfinished/);
assert.equal((await queue()).pending.length,0);
await sql('reset role');
assert.deepEqual(await one("select target_employee_ids v from evaluations where name='Shared'"),[id(10)]);
assert.equal(await one("select status v from evaluations where name='Duplicate'"),'Cancelled');
assert.equal(await one("select count(*)::int v from evaluation_submissions"),1);
await assert.rejects(()=>db.query('delete from evaluation_submissions'),/removed/);
assert.equal(await one("select count(*)::int v from notifications where is_read"),1);
assert.equal(await one("select count(*)::int v from audit_logs"),5);
await db.close(); console.log('PASS: scoped inactive attendance, Manila overnight shifts, no duplicate punches, HR requests, Jed decisions and direct removal, completed reviews and responses retained.');
