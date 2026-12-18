import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite();
const read=s=>fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(x=>x.endsWith('_'+s+'.sql')),'utf8');
const calc=read('automatic_payroll_review_context'),checks=read('ot_cost_pay_package_rate_conflicts');
const employee='00000000-0000-4000-8000-000000000012';
await db.exec(`create schema private;create role anon;create role authenticated;
 create table hris_users (id uuid,full_name text,rate_type text,rate_amount numeric);
 insert into hris_users values ('${employee}','Example','Daily',725);
 create function private.payroll_quarter_receipt_source(uuid) returns jsonb language sql as $$select current_setting('test.snapshot')::jsonb$$;
 create function private.payroll_gross_snapshot(p_time_id uuid) returns jsonb language plpgsql as $$
 declare snap jsonb;begin snap:=private.payroll_quarter_receipt_source(p_time_id);return snap;end $$;`);
await db.exec(calc.slice(0,calc.indexOf('CREATE OR REPLACE FUNCTION private.payroll_gross_snapshot')));
await db.exec(checks.slice(0,checks.indexOf('-- Optional OT'))+checks.slice(checks.indexOf('-- New calculations'),checks.indexOf('create or replace function private.guard')));
await db.exec(read('payroll_rate_cutoff_guard'));
const prior={employee_id:employee,scope_id:'A',stream:'employee_payroll',engagement_key:'employee',status:'approved',approval_state:'approved',
 source_ref:'Employee Profile & Pay Package Completion — draft setup',rate_type:'Daily',base_amount:'20400',
 effective_from:'2022-01-01',approved_at:'2026-07-03T00:00Z'};
const newer={...prior,base_amount:'725',effective_from:'2026-09-01',approved_at:'2026-09-18T01:00Z'};
const calculate=async(patch)=>{
 const snap={dateFrom:'2026-10-11',dateTo:'2026-10-25',packages:[prior,...(patch?[{...newer,...patch}]:[])]};
 await db.query("select set_config('test.snapshot',$1,false)",[JSON.stringify(snap)]);
 const result=(await db.query('select private.payroll_gross_snapshot(null) v')).rows[0].v;
 assert.deepEqual(result,snap,'snapshot and audit trail preserved');
};
await calculate({});await calculate({effective_from:'2026-10-11',effective_until:'2026-10-26'});
for(const patch of [null,{status:'rejected'},{approval_state:'pending'},{employee_id:'00000000-0000-4000-8000-000000000013'},
 {scope_id:'B'},{engagement_key:'other'},{effective_from:'2026-10-12'},{effective_until:'2026-10-25'},
 {approved_at:prior.approved_at},{approved_at:'2026-07-01T00:00Z'},{base_amount:'20000'}])
 await assert.rejects(()=>calculate(patch),/conflicts with the employee profile/);
await db.exec(`
 create table public.payroll_pay_packages(id text,employee_id uuid,scope_id uuid,rate_type text,base_amount numeric,source_kind text,
  stream text,engagement_key text,status text,approved_at timestamptz,effective_from date,created_at timestamptz);
 create table public.payroll_time_packages(date_from date,date_to date,source_snapshot jsonb);
 insert into public.payroll_time_packages values('2026-10-11','2026-10-25','{"employees":[{"id":"${employee}"}]}');
 insert into public.payroll_pay_packages values('pan','${employee}',null,'Daily',7250,'approved_pan','employee_payroll','employee','approved','2026-10-01','2026-09-26',now());
 create function private.payroll_package_permission(uuid,uuid,text) returns boolean language sql as $$select true$$;
 create function public.get_payroll_calculation_preflight(p_scope uuid,p_from date,p_to date) returns jsonb language plpgsql as $$
 declare t public.payroll_time_packages;issues jsonb:='[]';begin
 select * into t from public.payroll_time_packages;
 if not private.payroll_package_permission(null,p_scope,'view') then raise exception 'unauthorized';end if;
 return jsonb_build_object('issues',issues,'compensationSource','approved_pay_package');end $$;
`)
await db.exec('begin;'+read('pan_daily_cutoff_review')+'commit;')
const screen=async()=>(await db.query("select public.get_payroll_calculation_preflight(null,'2026-10-11','2026-10-25') v")).rows[0].v.issues
assert.equal((await screen())[0]?.code,'pan_daily_rate')
const bad={...newer,id:'pan',source_kind:'approved_pan',source_ref:'Approved PAN',base_amount:'7250'}
const fixed={...bad,id:'fix',approved_at:'2026-10-05T00:00Z',source_kind:'correction',base_amount:'725'}
const run=async packages=>{
 const snap={dateFrom:'2026-10-11',dateTo:'2026-10-25',packages}
 await db.query("select set_config('test.snapshot',$1,false)",[JSON.stringify(snap)])
 assert.deepEqual((await db.query('select private.payroll_gross_snapshot(null) v')).rows[0].v,snap)
}
for(const items of [[bad],[prior,bad],[bad,{...fixed,effective_from:'2026-10-12'}],
 [bad,{...fixed,effective_until:'2026-10-25'}],[bad,{...fixed,employee_id:'00000000-0000-4000-8000-000000000014'}],
 [bad,{...fixed,approved_at:'2026-08-01T00:00Z'}],[{...bad,base_amount:'25000'}]]){
 await assert.rejects(run(items),e=>e.code==='P0001'&&/PAN daily rate/.test(e.message))
}
await run([bad,fixed]);await run([prior,bad,fixed]);await run([{...bad,rate_type:'Monthly'}])
await run([{...bad,base_amount:'7249.99'}]);await run([{...bad,effective_from:'2026-10-26'}])
await db.exec("update public.payroll_pay_packages set base_amount=725")
assert.deepEqual(await screen(),[])
await db.exec('set role anon')
await assert.rejects(db.query("select private.payroll_pan_cutoff_issues('[]',current_date,current_date)"),/permission denied/)
console.log('PASS: PAN daily conflict at 10x and above, gross and preflight agree, corrected coverage, mixed dates and private check.')
await db.close();console.log('PASS: current, superseded, mid-cutoff, expired, ambiguous, conflicting and cross-employee rates.');
