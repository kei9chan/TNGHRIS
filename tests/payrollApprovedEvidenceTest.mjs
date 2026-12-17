import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite();
const read=key=>fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(p=>p.endsWith('_'+key+'.sql')),'utf8');
const get=async(q,values=[])=>(await db.query(q,values)).rows[0]?.v;
const fixture='00000000-0000-4000-8000-000000000001';
await db.exec(`create schema private;create role anon;create role authenticated;
 create table pans(id uuid,employee_id uuid,effective_date date,workflow_version int,approval_completed_at timestamptz,
 action_taken jsonb,routing_steps jsonb,status text,accepted_by uuid,accepted_at timestamptz,
 updated_at timestamptz,signature_name text,signed_at timestamptz,signature_data_url text,applied_at timestamptz);
 create function private.pan_user_is_bod(text) returns boolean language sql as $$select $1='board'$$;
 insert into pans values('${fixture}','${fixture}','2026-10-01',2,'2026-09-26T00:00Z','{"salaryIncrease":true}',
 '[{"status":"Approved","userId":"board"}]','Pending Employee',null,null,'2026-09-26T00:00Z');
 create function private.payroll_gross_snapshot_without_service_charge_phase3(uuid) returns jsonb language plpgsql as $$
 declare latest jsonb;current_pay jsonb;begin for latest in select '{}'::jsonb loop
 current_pay:=private.payroll_source_pay_data((latest->>'employee_id')::uuid,(latest->>'source_pan_id')::uuid);
 end loop;return current_pay;end $$;`);
const gross=read('payroll_gross_phase4');
await db.exec(gross.slice(gross.indexOf('create function private.payroll_gross_intervals('),gross.indexOf('create function private.payroll_gross_line(')));
const manual=read('manual_ot_payroll_evidence');
await db.exec('do $$declare ddl text;needle text;begin '+manual.slice(manual.indexOf('-- Existing regular work'),manual.indexOf('create or replace function private.payroll_gross_intervals')));
const allocation=read('finalized_ot_payroll_allocation');
await db.exec(allocation.slice(0,allocation.indexOf('CREATE OR REPLACE FUNCTION private.payroll_gross_snapshot')));
await db.exec(read('payroll_approved_evidence'));
const hash=await get('select md5(to_jsonb(p)::text) v from pans p');
const pkg={source_kind:'approved_pan',approval_state:'approved',status:'approved',source_pan_id:fixture,employee_id:fixture,
 effective_from:'2026-10-01',approved_at:'2026-09-26T00:00Z',source_pan_hash:hash,source_hash:hash};
const matches=p=>get('select private.payroll_matches_final_pan($1) v',[p]);
assert.equal(await matches(pkg),true);
assert.equal(await matches({...pkg,source_pan_hash:'changed'}),false);
assert.equal(await matches({...pkg,approval_state:'pending'}),false);
await db.exec("update pans set status='Completed',accepted_by=employee_id,accepted_at=now(),updated_at=now(),signature_name='Test',signed_at=now(),applied_at=now()");
assert.equal(await matches(pkg),true);
await db.exec("update pans set action_taken=action_taken||'{\"other\":true}'::jsonb");
assert.equal(await matches(pkg),false,'changed PAN');
await db.exec("update pans set action_taken=action_taken-'other',status='Rejected'");
assert.equal(await matches(pkg),false,'withdrawn approval');
const date='2026-10-15',approval={id:'ot',employeeId:'x',approvedBy:'manager',date,endDate:date,start:'14:00',end:'18:30',
 evidenceMode:'manual',status:'Approved',type:'Paid',finalApprovedMinutes:270,managerConfirmedMinutes:270};
const row={date,employeeId:'x',ready:true,restDay:true,regularMinutes:0,scheduledMinutes:0,actualOtMinutes:270,
 payableOtMinutes:270,segments:[],eventIds:['in','out'],ot:[approval]};
const stamp=(type,id,t)=>({employeeId:'x',type,id,timestamp:date+'T'+t+':00+08:00',source:'Import',importWorkDate:date});
const source={events:[stamp('CLOCK_IN','in','14:49'),stamp('CLOCK_OUT','out','18:32')],holidays:[]};
const intervals=(r,s=source)=>get("select private.payroll_gross_intervals_before_original_decision($1,$2,$3) v",[s,r,{nightStart:'22:00',nightEnd:'06:00'}]);
const parts=await intervals(row);
assert.equal(parts.length,1);assert.equal(parts[0].minutes,270);assert.equal(parts[0].category,'ordinary_rest');
assert.equal(parts[0].otId,'ot');
for(const patch of [{ready:false},{restDay:false},{regularMinutes:1},{ot:[]},{ot:[{...approval,status:'Pending'}]},
 {ot:[{...approval,managerConfirmedMinutes:120}]},{ot:[approval,approval]}]){
 await assert.rejects(()=>intervals({...row,...patch}),/no reviewed schedule/);
}
await assert.rejects(()=>intervals(row,{...source,events:[stamp('CLOCK_IN','in','07:10'),stamp('CLOCK_OUT','out','09:15')]}),/no reviewed schedule/);
await db.close();console.log('PASS: signed PAN, employee acknowledgment, changed and withdrawn PAN, finalized manual rest-day OT, non-overlap and unapproved time.');
