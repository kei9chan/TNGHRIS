// Isolated Postgres. No production accounts, notifications or approval writes.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';

const dir='supabase/migrations';
const migration=process.argv[2]||dir+'/'+readdirSync(dir).find(s=>s.endsWith('_payroll_review_tracker.sql'));
const sql=readFileSync(migration,'utf8');
const db=new PGlite();
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const u=id(10), other=id(11), run=id(90);
const track=async (runId=run,scope=u,from='2026-11-26')=>
  (await db.query('select public.get_payroll_review_tracker($1,$2,$3,$4) as t',[scope,from,'2026-12-10',runId])).rows[0].t;
const deny=promise=>assert.rejects(promise,e=>e.code==='42501');
try{
  await db.exec(`
    create role authenticated;create role anon;create schema private;create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
    create function private.payroll_actor_id() returns uuid language sql stable as $$select auth.uid()$$;
    create table public.payroll_access_scopes(id uuid primary key,kind text,name text,processing_mode text);
    create table public.payroll_approval_runs(id uuid primary key,scope_id uuid,net_run_id uuid,special_run_id uuid,mode text,submitted_at timestamptz,submitted_by uuid,source_snapshot jsonb);
    create table public.payroll_approval_actions(run_id uuid,step int,action text,actor_id uuid);
    create table public.payroll_access_grants(auth_user_id uuid,scope_id uuid,permission text,revoked_at timestamptz);
    create table public.hris_users(id uuid,full_name text,auth_user_id uuid,status text,is_duplicate boolean,role text);
    create table public.user_roles(user_id uuid,role_id text,is_active boolean);
    create table public.roles(id text,is_active boolean);
    create table public.role_sensitive_permissions(role_id text,field_key text,permissions text[]);
    create table public.role_permissions(role_id text,resource_id text,permissions text[]);
    create table public.resources(id text,is_active boolean);
    create function private.payroll_gross_permission(uuid,text) returns boolean language sql as $$select auth.uid()='${id(1)}'::uuid and $2='view'$$;
    create function private.payroll_scope_covers(uuid,uuid) returns boolean language sql as $$select $1=$2 or $1='${id(12)}'::uuid$$;
    create function private.workflow_user_has_role(uuid,text) returns boolean language sql as $$select exists(select from public.hris_users where id=$1 and role=$2 and status='active')$$;
    create function private.effective_role_ids(uuid) returns table(role_id text) language sql as $$select role_id from public.user_roles where user_id=$1 and is_active$$;
    create function public.can_access_hris_user(uuid) returns boolean language sql as $$select $1<>'${id(5)}'::uuid$$;
    create function private.payroll_approval_mode(uuid) returns text language sql as $$select processing_mode from public.payroll_access_scopes where id=$1 and processing_mode<>'off'$$;
    create function private.payroll_live_window(uuid,date,date) returns boolean language sql as $$select false$$;
    create function private.payroll_approval_state(uuid) returns jsonb language plpgsql as $$
      begin
        if current_setting('test.restricted',true)='yes' then raise exception 'Restricted' using errcode='42501';end if;
        return (select jsonb_build_object('id',id,'scopeId',scope_id,'current',true,'paid',false,'returned',false,
          'step',current_setting('test.step')::int,'canAct',false,'source',source_snapshot,'actions','[]'::jsonb)
          from public.payroll_approval_runs where id=$1);
      end $$;
    insert into public.payroll_access_scopes values('${u}','business_unit','Gootopia - SM MOA','shadow'),('${other}','business_unit','Another unit','live');
    insert into public.payroll_approval_runs values('${run}','${u}','${id(91)}',null,'shadow','2026-12-11 01:00+00','${id(3)}',
      '{"version":2,"kind":"regular","from":"2026-11-26","to":"2026-12-10","payDate":"2026-12-20","gross":"15000","deductions":"2000","net":"13000","editors":["${id(3)}"],"employees":[{"employeeId":"${id(6)}","employeeName":"Private employee"}]}');
    insert into public.resources values('Timekeeping',true);
    ${['HR Staff','HR Manager','Finance Staff','Board of Director','Board of Director','Board of Director','HR Staff'].map((role,i)=>`
      insert into public.hris_users values('${id(i+1)}','Reviewer ${i+1}','${id(i+21)}','active',false,'${role}');
      insert into public.user_roles values('${id(i+1)}','${role}',true);
      insert into public.payroll_access_grants values('${id(i+21)}','${i===6?other:i===4?id(12):u}','${['review_endorse','authorize_hr','authorize_finance','approve_bod','approve_bod','approve_bod','review_endorse'][i]}',null);
    `).join('')}
    insert into public.roles select distinct role,true from public.hris_users;
    insert into public.role_sensitive_permissions select id,'salary_compensation',array['view'] from public.roles;
    insert into public.role_permissions select id,'Timekeeping',array['manage'] from public.roles;
    insert into public.payroll_access_grants select * from public.payroll_access_grants;
    begin;
    ${sql}
    commit;
    set role anon;
  `);
  await deny(track());
  await db.exec('reset role;set role authenticated');
  await deny(track());
  await db.exec(`set test.actor='${id(7)}';set test.step='0'`);
  await deny(track());
  await db.exec(`set test.actor='${id(1)}'`);
  assert.equal((await db.query("select has_schema_privilege('private','usage') as can")).rows[0].can,false);
  assert.equal(await track(null,other),null);
  await deny(track(id(92)));await deny(track(run,u,'2026-11-27'));
  await db.exec("set test.restricted='yes'");
  await deny(track());
  await db.exec("set test.restricted='no'");
  const setup=await track(null);
  assert.deepEqual(setup.coverage,[1,1,1,3]);assert.equal(setup.run,null);
  assert.deepEqual(setup.reviewers.names,[]);
  let detail=await track();
  assert.equal(detail.run.submittedBy,'Reviewer 3');assert.equal(detail.run.net,'13000');
  assert(!JSON.stringify(detail).includes('Private employee'));
  assert(!JSON.stringify(detail).includes(id(6)));
  assert.deepEqual(detail.reviewers.names,['Reviewer 1']);
  assert.equal(detail.run.canAct,false);
  await db.exec("set test.step='3'");
  assert.equal((await track()).reviewers.count,0);
  await db.exec(`reset role;insert into public.payroll_approval_actions values('${run}',2,'approve','${id(2)}');set role authenticated`);
  assert.equal((await track()).reviewers.count,1);
  await db.exec("set test.step='4'");
  detail=await track();assert.equal(detail.reviewers.count,2);assert.deepEqual(detail.reviewers.names,['Reviewer 4']);
  await db.exec(`reset role;insert into public.payroll_approval_actions values('${run}',4,'approve','${id(4)}');set role authenticated;set test.step='5'`);
  detail=await track();assert.equal(detail.reviewers.count,1);assert.deepEqual(detail.reviewers.names,[]);
  await db.exec(`reset role;update public.payroll_access_grants set revoked_at=now() where auth_user_id='${id(25)}';
    update public.hris_users set is_duplicate=true where id='${id(4)}';
    update public.roles set is_active=false where id='HR Staff';
    delete from public.role_permissions where role_id='HR Manager';
    delete from public.role_sensitive_permissions where role_id='Finance Staff';set role authenticated`);
  assert.deepEqual((await track()).coverage,[0,0,0,1]);assert.equal((await track()).reviewers.count,0);
  await db.exec("reset role;update public.payroll_access_scopes set processing_mode='off';set role authenticated");
  assert.equal((await track()).run.active,false);
  await db.exec("reset role;update public.payroll_access_scopes set processing_mode='live';update public.payroll_approval_runs set mode='live';set role authenticated");
  assert.equal((await track()).run.active,false);
  await db.exec("reset role;update public.payroll_access_scopes set name='Gootopia - SM MOA';set role authenticated");
  assert.equal(await track(),null);
  console.log('PASS read-only tracker, anonymous and employee denial, unit and date isolation, active grants, missing reviewers, editor, separate board signers, identity masking and processing gates.');
}finally{await db.close()}
