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
await db.close();console.log('PASS: current, superseded, mid-cutoff, expired, ambiguous, conflicting and cross-employee rates.');
