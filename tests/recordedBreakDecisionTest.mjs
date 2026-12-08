import assert from 'node:assert/strict';import fs from 'node:fs';import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;const scope=id(90);const emp=id(91);const issue='One unpaid movable lunch hour needs logs or direct-manager approved worked-lunch OT';
await db.exec(`create schema private;create schema auth;create role anon;create role authenticated;
create table public.payroll_access_scopes(id uuid primary key,name text);insert into public.payroll_access_scopes values('${scope}','Test BU');
create table public.hris_users(id uuid,auth_user_id uuid,full_name text);create table public.payroll_schedule_freezes(employee_id uuid,date_from date,date_to date);
create table fixture(src jsonb);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
create function public.has_active_role(text) returns boolean language sql stable as $$select $1=any(string_to_array(current_setting('test.roles',true),','))$$;
create function private.actual_attendance_access(uuid) returns boolean language sql stable as $$select current_setting('test.access',true)='yes'$$;
create function private.payroll_time_sources(uuid,date,date) returns jsonb language sql stable as $$select src from public.fixture$$;
create function private.interpret_payroll_time(jsonb,date,date) returns jsonb language sql immutable as $$select jsonb_build_object('rows',$1->'rows','blockedDays',2)$$;
create function public.apply_payroll_attendance_preset(p_scope_id uuid,p_employee_id uuid,p_date date,p_preset text,p_note text) returns jsonb language plpgsql as $$begin\n if p_preset not in ('use_scheduled_break','mark_break_compliant','use_scheduled_end') then return '{}';end if;return '{}';end$$;
set test.access='yes';`);
const src={rows:[{employeeId:emp,employeeName:'Employee A',date:'2026-09-01',breakMinutes:57,scheduledMinutes:480,actualMinutes:544,regularMinutes:483,approvedOtMinutes:0,ready:false,issues:[issue,'Worked and scheduled minutes need reconciliation']},{employeeId:emp,employeeName:'Employee A',date:'2026-09-02',breakMinutes:0,ready:false,issues:[issue,'Missing punch']}],events:['CLOCK_IN','START_BREAK','END_BREAK','CLOCK_OUT'].map((type,i)=>({id:`event-${i}`,employeeId:emp,importWorkDate:'2026-09-01',type,timestamp:`2026-09-01T0${i}:00:00Z`}))};
await db.query('insert into fixture values($1)',[JSON.stringify(src)]);await db.exec(fs.readFileSync('supabase/migrations/20260930034839_attendance_break_batch_decisions.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20260930042837_payroll_break_inbox_and_standing_defaults.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261012221507_hide_resolved_break_batches.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261208040155_dashboard_payroll_and_service_tasks.sql','utf8'));
const inbox=async()=> (await db.query('select public.get_payroll_break_review_inbox() v')).rows[0].v;
const actor=async(n,roles)=>{await db.query("select set_config('test.actor',$1,false),set_config('test.roles',$2,false)",[id(n),roles]);};
const workspace=async()=> (await db.query('select public.get_payroll_break_review($1,$2,$3) v',[scope,'2026-08-26','2026-09-10'])).rows[0].v;
const submit=async(items,hash)=> (await db.query('select public.submit_payroll_break_review($1,$2,$3,$4,$5) v',[scope,'2026-08-26','2026-09-10',hash,JSON.stringify(items)])).rows[0].v;
const decide=async(review,action='approve',note='')=>(await db.query('select public.decide_payroll_break_review($1,$2,$3) v',[review,action,note])).rows[0].v;
await actor(1,'HR Staff');let w=await workspace();assert.equal(w.items[0].blocked,null);assert.match(w.items[1].blocked,/verified/);const selected=[{employeeId:emp,date:'2026-09-01'}];
await assert.rejects(()=>submit([...selected,{employeeId:emp,date:'2026-09-02'}],w.sourceHash),/blocked/);
assert.equal((await db.query('select count(*) n from private.payroll_break_reviews')).rows[0].n,0);
const review=await submit(selected,w.sourceHash);assert.equal(await submit(selected,w.sourceHash),review);await assert.rejects(()=>decide(review),/independent/);
// Calendar rollout must preserve an already submitted attendance batch and its reviewer route.
await db.exec(`create function public.preview_payroll_time(uuid,date,date) returns jsonb language plpgsql as $$declare review jsonb:='{}';begin return jsonb_build_object('holidays',review#>'{source,holidays}');end$$;`);
await db.exec(fs.readFileSync('supabase/migrations/20260930045717_government_holiday_calendar.sql','utf8'));
assert.equal((await workspace()).reviews.find(r=>r.id===review).stale,false);
assert.equal((await inbox()).length,0);
await actor(3,'Board of Director');assert.equal((await inbox()).length,0);await assert.rejects(()=>decide(review),/not the approver/);
await actor(2,'HR Manager');assert.equal((await inbox()).length,1);assert.equal((await inbox())[0].items.length,1);assert.equal((await inbox())[0].stale,false);assert.equal(await decide(review),'pending_bod');
await actor(2,'HR Manager,Board of Director');await assert.rejects(()=>decide(review),/independent/);
await actor(3,'Board of Director');assert.equal((await inbox()).length,1);await assert.rejects(()=>decide(review,'reject'),/specific reason/);assert.equal(await decide(review),'approved');assert.equal(await decide(review),'approved');
const applied=(await db.query('select private.payroll_time_sources($1,$2,$3) v',[scope,'2026-08-26','2026-09-10'])).rows[0].v;
assert.notEqual(JSON.stringify(applied),JSON.stringify(src),'source hash changes for stale payroll detection');
const result=(await db.query('select private.interpret_payroll_time($1,$2,$3) v',[JSON.stringify(applied),'2026-08-26','2026-09-10'])).rows[0].v;
assert.deepEqual(result.rows[0].issues,['Worked and scheduled minutes need reconciliation']);for(const field of ['actualMinutes','regularMinutes','breakMinutes','approvedOtMinutes'])assert.equal(result.rows[0][field],src.rows[0][field]);assert.equal(result.rows[0].ready,false);assert.deepEqual(applied.events,src.events);
assert.equal((await workspace()).items.length,1);assert.equal((await db.query('select count(*) n from private.payroll_break_review_audit')).rows[0].n,3);
// A changed source retires prior acceptance and forces a fresh review.
await db.query("update fixture set src=jsonb_set(src,'{newVersion}','2')");assert.equal((await workspace()).items.length,2);
await actor(2,'HR Manager');w=await workspace();const hr=await submit(selected,w.sourceHash);assert.equal((await workspace()).reviews.find(r=>r.id===hr).status,'pending_bod');await assert.rejects(()=>decide(hr),/independent/);
await actor(3,'Board of Director');await db.exec(`insert into payroll_schedule_freezes values('${emp}','2026-09-01','2026-09-01')`);await assert.rejects(()=>decide(hr),/locked/);await db.exec('delete from payroll_schedule_freezes');
await db.query("update fixture set src=jsonb_set(src,'{newVersion}','3')");await assert.rejects(()=>decide(hr),/evidence changed/i);assert.equal(await decide(hr,'return','Attendance changed'),'returned');
await actor(3,'Board of Director');w=await workspace();const bod=await submit(selected,w.sourceHash);assert.equal((await workspace()).reviews.find(r=>r.id===bod).status,'pending_hr_manager');await actor(2,'HR Manager');await decide(bod);await actor(3,'Board of Director');await assert.rejects(()=>decide(bod),/independent/);await actor(4,'Board of Director');await decide(bod);
await db.exec("set test.access='no'");await assert.rejects(()=>workspace(),/Scoped/);assert.equal((await inbox()).length,0);await db.exec("set test.access='yes'");
for(const fn of ['public.get_payroll_break_review_inbox()','public.get_payroll_break_review(uuid,date,date)','public.submit_payroll_break_review(uuid,date,date,text,jsonb)','public.decide_payroll_break_review(uuid,text,text)'])assert.equal((await db.query("select has_function_privilege('anon',$1,'execute') ok",[fn])).rows[0].ok,false);
await assert.rejects(()=>db.query('select public.apply_payroll_attendance_preset($1,$2,$3,$4,$5)',[scope,emp,'2026-09-01','mark_break_compliant','']),/Scheduled times must not replace/);
// A later policy/attendance update can make the old batch unnecessary. Hide it
// only when the exact original punches and break duration still match, and all
// current checks pass. Never turn this queue cleanup into a recorded approval.
await db.query('update fixture set src=$1',[JSON.stringify({...src,newVersion:4})]);
await actor(1,'HR Staff');w=await workspace();const oldBatch=await submit(selected,w.sourceHash);
await actor(2,'HR Manager');assert.equal((await inbox()).length,1);
const cleared={...src,newVersion:5,rows:src.rows.map((r,i)=>i===0?{...r,issues:[],ready:true}:r)};
await db.query('update fixture set src=$1',[JSON.stringify(cleared)]);
const auditBefore=(await db.query('select count(*) n from private.payroll_break_review_audit')).rows[0].n;
assert.equal((await inbox()).length,0,'Already-resolved dates no longer clutter pending approvals');
const archived=(await workspace()).reviews.find(r=>r.id===oldBatch);
assert.equal(archived.status,'resolved');assert.equal(archived.canAct,false);
assert.equal((await db.query('select status from private.payroll_break_reviews where id=$1',[oldBatch])).rows[0].status,'pending_hr_manager','Original batch and approval status are preserved');
assert.equal((await db.query('select count(*) n from private.payroll_break_review_audit')).rows[0].n,auditBefore);
for(const changed of [
 {...cleared,events:cleared.events.map((e,i)=>i===0?{...e,timestamp:'2026-09-01T00:05:00Z'}:e)},
 {...cleared,rows:cleared.rows.map((r,i)=>i===0?{...r,breakMinutes:58}:r)},
 {...cleared,rows:cleared.rows.slice(1)},
 {...cleared,rows:cleared.rows.map((r,i)=>i===0?{...r,issues:['Missing punch'],ready:false}:r)},
 {...cleared,rows:cleared.rows.map((r,i)=>i===0?{...r,issues:[issue],ready:false}:r)},
]){
 await db.query('update fixture set src=$1',[JSON.stringify(changed)]);
 assert.equal((await inbox()).length,1,'Changed/missing/unresolved evidence remains visible');
 await assert.rejects(()=>decide(oldBatch),/evidence changed/i);
}
assert.equal((await db.query("select has_function_privilege('authenticated','private.payroll_break_batch_resolved(jsonb,jsonb,jsonb)','execute') ok")).rows[0].ok,false);
console.log('PASS: break decision roles, routing, stale/locked evidence, resolved-batch hiding and history, unchanged decisions/audit, changed/missing evidence remains visible, and helper ACL.');await db.close();
