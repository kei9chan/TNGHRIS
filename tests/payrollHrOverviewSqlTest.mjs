// Disposable Postgres. Synthetic actors, dates and packages only.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
const db=new PGlite();
const migration=readFileSync('supabase/migrations/20261219110000_payroll_hr_overview.sql','utf8');
const unit='10000000-0000-0000-0000-000000000001', other=unit.replace(/1$/,'2');
const who='20000000-0000-0000-0000-000000000001', pkg=who.replace(/^2/,'3');
const run=(scope=unit,day='2026-11-05')=>db.query(`select public.get_payroll_hr_overview('${scope}','2026-10-11','2026-10-25','${day}') as r`).then(x=>x.rows[0].r);
try{
  await db.exec(`
    create role anon;create role authenticated;
    create schema auth;create schema private;
    create table flags (actor uuid, time_access boolean, pay boolean, debt boolean, loan_feature boolean, employee_access boolean);
    insert into flags values ('${who}',true,true,true,true,true);
    create function auth.uid() returns uuid language sql stable as 'select actor from public.flags';
    create function public.current_hris_user_id() returns uuid language sql stable as 'select actor from public.flags';
    create function private.payroll_time_permission(uuid,text) returns boolean language sql stable as 'select time_access from public.flags';
    create function private.payroll_package_permission(uuid,uuid,text) returns boolean language sql stable as 'select pay from public.flags';
    create function public.can_access_hris_user(uuid) returns boolean language sql stable as 'select employee_access from public.flags';
    create function public.has_feature_permission(text,text) returns boolean language sql stable as 'select loan_feature from public.flags';
    create function private.payroll_debt_creator(uuid) returns boolean language sql stable as 'select debt from public.flags';
    create function private.payroll_debt_oversight_view(uuid) returns boolean language sql stable as 'select false';
    create function private.payroll_debt_designated_finance() returns uuid language sql stable as 'select null::uuid';
    create function private.pay_package_readiness_errors(jsonb,jsonb,boolean) returns text[] language sql immutable as $$select case when $1='{}' then array['Missing tax choice'] else '{}'::text[] end$$;
    create function private.payroll_pan_cutoff_issues(jsonb,date,date) returns jsonb language sql stable as $$select '[]'::jsonb$$;
    create function public.get_normal_payroll_periods(uuid,int) returns jsonb language sql stable as $$select '[{"from":"2026-10-11","to":"2026-10-25","releaseDate":"2026-11-05"}]'::jsonb$$;
    create table public.payroll_access_scopes(id uuid,kind text,name text);
    insert into public.payroll_access_scopes values ('${unit}','business_unit','Gootopia - SM MOA'),('${other}','business_unit','Other unit');
    create table public.payroll_pay_packages(id uuid,employee_id uuid,scope_id uuid,stream text,status text,effective_from date,approved_at timestamp,created_at timestamp,treatment jsonb,components jsonb);
    insert into public.payroll_pay_packages values
      ('${pkg}','${who}','${unit}','employee_payroll','approved','2026-10-17',now(),now(),'{}','[]'),
      ('${other}','${who}','${other}','employee_payroll','approved','2026-01-01',now(),now(),'{}','[]'),
      ('${unit}','${who}','${unit}','employee_payroll','draft','2026-01-01',now(),now(),'{}','[]');
    create table public.payroll_debts(id uuid,scope_id uuid,employee_id uuid,status text,workflow_status text,current_balance numeric);
    create table public.payroll_debt_schedule(debt_id uuid,payroll_date date,status text,scheduled_amount numeric);
    insert into public.payroll_debts values ('${pkg}','${unit}','${who}','Pending HR approval',null,1000);
    insert into public.payroll_debt_schedule values ('${pkg}','2026-11-05','Scheduled',1200),('${pkg}','2026-11-20','Scheduled',500),('${pkg}','2026-11-05','Excluded',50);
    create function public.get_payroll_preparation(uuid,date,date) returns jsonb language sql stable as $$
      select '{"readiness":{"employees":1,"payVisible":true,"reviewedPayEmployees":0},"time":{"packages":[{"current":false,"status":"submitted","blockedDays":0}],"result":{"rows":[{"employeeId":"${who}","employeeName":"Example","date":"2026-10-11","ready":false,"issues":["Missing punch"],"evidence":{"scheduleStatus":"published","punches":["private"]}}]}}}'::jsonb$$;
    begin;
    ${migration}
    commit;
    set role anon;
  `);
  await assert.rejects(run(),e=>e.code==='42501');
  await db.exec('reset role; set role authenticated;');
  const a=await run();
  assert.equal(a.sent,false);
  assert.deepEqual(a.days,[{id:who,name:'Example',date:'2026-10-11',ready:false,issues:['Missing punch'],schedule:'published'}]);
  assert.equal(a.packages.length,2);
  assert.equal(a.packages[0].to,'2026-10-16');assert.equal(a.packages[0].future,'2026-10-17');
  assert.deepEqual(a.packages[1].errors,['Missing tax choice']);assert.equal(a.packages[1].packageId,pkg);
  assert.deepEqual(a.loans,[{id:who,record:pkg,status:'Pending HR approval',authority:null,excess:true}]);
  await assert.rejects(run(other),e=>e.code==='42501');
  await assert.rejects(run(unit,'2026-11-06'),e=>e.code==='22023');
  const change=changes=>db.exec('reset role; update flags set '+changes+'; set role authenticated;');
  await change('pay=false, debt=false');
  const limited=await run();
  assert.equal(limited.packages,null);assert.equal(limited.loans,null);assert.equal(limited.summary.reviewedPayEmployees,null);
  await change('pay=true,employee_access=false,debt=true,loan_feature=false');
  assert.equal((await run()).packages,null);assert.equal((await run()).loans,null);
  await change('time_access=false');await assert.rejects(run(),e=>e.code==='42501');
  await change('time_access=true, actor=null');await assert.rejects(run(),e=>e.code==='42501');
  assert(!/\b(insert|update|delete|truncate|alter|drop|merge)\b/i.test(migration));
  console.log('PASS: authenticated scope, calendar, privacy, stale handoff, dated gaps, payroll-only packages and scheduled debt checks');
}finally{await db.close()}
