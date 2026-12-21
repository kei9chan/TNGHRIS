import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {PGlite} from '@electric-sql/pglite';
const require=createRequire(import.meta.url);
const bundle=await build({write:false,entryPoints:['components/overtime/OtRequestReviewList.tsx'],bundle:true,platform:'node',format:'cjs',packages:'external',plugins:[{name:'no-live-api',setup(b){b.onResolve({filter:/supabaseClient/},a=>({path:a.path,namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const supabase={};',loader:'js'}));}}]});
// Resolve React from the project, even when the system temp directory is elsewhere.
const review={exports:{}};
vm.runInNewContext(bundle.outputFiles[0].text,{module:review,exports:review.exports,require});
const {BulkRows}=review.exports;
const helper=ts.transpileModule(fs.readFileSync('utils/otReviewDisplay.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const out={};vm.runInNewContext(helper,{exports:out,Intl,Date});
const interval=out.otInterval({date:'2026-11-17',start_time:'23:00:00',end_time:'20:00:00',end_date:'2026-11-18'});
assert.equal(interval.minutes,1260);assert.equal(interval.overnight,true);assert.match(interval.label,/11:00 PM/);assert.match(interval.label,/Nov 18, 2026/);
assert.equal(out.otInterval({date:'2026-11-17',start_time:'11:00',end_time:'20:00',end_date:'2026-11-17'}).minutes,540);
assert.equal(out.otInterval({date:'2026-11-17',start_time:'23:00',end_time:'20:00',end_date:'2026-11-17'}).minutes,-180,'explicit same-day end must not become tomorrow');
const row={id:'current',date:'2026-11-18',start_time:'12:00',end_time:'21:00',end_date:'2026-11-18',status:'Submitted',requestedMinutes:480,reviewedMinutes:null,finalMinutes:null,canDecide:true,blocked:'Conflicting OT request',managerName:'Example Manager',reason:'Event duties',history_log:[],handoff:{state:'Sent',senderName:'Example Manager',note:'Approved for errands'}};
const other={...row,id:'other',date:'2026-11-16',status:'PendingBOD',requestedMinutes:360,reviewedMinutes:360};
const week={employeeId:'employee',employee:{name:'Example Employee',position:'Manager',businessUnit:'Example Unit'},requests:[other,row],summary:{weekStart:'2026-11-16',weekEnd:'2026-11-22',reviewedMinutes:360,requiresBod:true,thresholdMinutes:3000,regularMinutes:3000,approvedMinutes:0,projectedMinutes:3360},version:'test'};
const html=renderToStaticMarkup(React.createElement(BulkRows,{groups:[{week,rows:[row]}],readOnly:true,onChanged:()=>{}}));
const header=html.slice(html.indexOf('<header'),html.indexOf('</header>'));
assert.match(header,/8h requested/);assert.match(header,/Manager-reviewed in this view: 0h/);assert.doesNotMatch(header,/6h/);assert.match(header,/Showing 1 of 2/);assert.match(html,/Forwarding note.*not an approval/);assert.match(html,/Awaiting manager/);
const modal=fs.readFileSync('components/payroll/OTRequestModal.tsx','utf8');
const save=modal.slice(modal.indexOf('    const handleSaveDraftOrSubmit'),modal.indexOf('    const recordDecision'));
let error='';
const saves=[];
const state={request:{date:new Date('2026-11-17'),startTime:'23:00',endTime:'20:00',reason:'Event',unpaidBreakMinutes:60},interval,confirmedOvernight:false,OTStatus:{Draft:'Draft'},setError:x=>error=x,saveInFlight:{current:false},filingId:{current:undefined},
  crypto:{randomUUID:()=>'fixture-id'},setSaving:()=>{},
  onSave:async(_request,status,id)=>saves.push({status,id})};
const context=vm.createContext(state);vm.runInContext(ts.transpileModule(save+';this.save=handleSaveDraftOrSubmit;',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
await context.save('Submitted');
assert.equal(saves.length,0);
assert.match(error,/Confirm the overnight/);
await context.save('Draft');
assert.deepEqual(saves,[{status:'Draft',id:'fixture-id'}]);
state.confirmedOvernight=true;
await Promise.all([context.save('Submitted'),context.save('Submitted')]);
assert.equal(error,'');
assert.equal(state.saveInFlight.current,false);
assert.deepEqual(saves,[{status:'Draft',id:'fixture-id'},{status:'Submitted',id:'fixture-id'}]);

const db=new PGlite();
try{
 await db.exec(`create schema private;create role anon;create role authenticated;
 create table public.ot_requests(id uuid,employee_id uuid,business_unit_id uuid,date date,start_time time,end_time time,end_date date,status text,requested_minutes int,reason text);
 create table public.payroll_schedule_freezes(employee_id uuid,date_from date,date_to date);
 create function public.current_hris_user_id() returns uuid language sql as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
 create function private.ot_requested_minutes(r public.ot_requests) returns int language sql as $$select r.requested_minutes$$;
 create function private.can_read_ot_report(uuid,uuid) returns boolean language sql as $$select false$$;
 create function private.current_actor_can_read_assigned_ot(uuid) returns boolean language sql as $$select false$$;
 set test.actor='00000000-0000-4000-8000-000000000001';
 insert into ot_requests values('00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000001',null,'2026-11-17','23:00','20:00','2026-11-18','Submitted',1200,'Event'),('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001',null,'2026-11-18','12:00','21:00','2026-11-18','Submitted',480,'Event');`);
 await db.exec(fs.readFileSync('supabase/migrations/20261203041834_clarify_ot_overlap_dates.sql','utf8'));
 const problem=async()=> (await db.query("select private.ot_review_problem(r) message from ot_requests r where id='00000000-0000-4000-8000-000000000011'")).rows[0].message;
 let message=await problem();assert.match(message,/Nov 17, 2026 11:00 PM/);assert.match(message,/Nov 18, 2026 08:00 PM/);assert.match(message,/8.00 hours before unpaid breaks/);assert.match(message,/not a conflict with the published schedule/);
 await db.exec("set test.actor='00000000-0000-4000-8000-000000000002'");message=await problem();assert.match(message,/outside your viewing scope/);assert.doesNotMatch(message,/11:00 PM|OT-00000000|8.00 hours/);
 await db.exec("set test.actor='00000000-0000-4000-8000-000000000001'; update ot_requests set start_time='11:00',end_date=date,requested_minutes=480 where date='2026-11-17'");assert.equal(await problem(),null,'separate-day 11 AM entry has no overlap');
 await db.exec("update ot_requests set start_time='23:00',end_date='2026-11-18',end_time='12:00' where date='2026-11-17'");assert.equal(await problem(),null,'touching boundaries do not overlap');
 await db.exec("update ot_requests set end_time='20:00',status='Rejected' where date='2026-11-17'");assert.equal(await problem(),null,'rejected request cannot block');
 await db.exec("insert into payroll_schedule_freezes values('00000000-0000-4000-8000-000000000001','2026-11-18','2026-11-18')");assert.match(await problem(),/Payroll locked/);
}finally{await db.close();}
console.log('PASS: filtered row totals, forwarding-note distinction, AM/PM dates, overnight confirmation, real overlap, separate dates, boundary, rejection, freeze and privacy checks.');
