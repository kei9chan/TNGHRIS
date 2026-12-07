import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {buildEmail} from '../supabase/functions/nte-employee-email/email.ts';
const db=new PGlite();
await db.exec(`create schema private;create schema net;create schema cron;create role anon;create role authenticated;create role service_role;
create table public.hris_users(id uuid primary key,email text);
create table public.ntes(id uuid primary key,status text,approval_version int default 1,recipient_employee_id uuid,recipient_name_snapshot text,nte_number text,employee_response text,response_date timestamptz);
create table private.nte_receipts(nte_id uuid,closed_at timestamptz,deadline_exclusive timestamptz);
create function private.nte_event(uuid,text,jsonb,text) returns void language sql as 'select';
create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language sql as 'select 1::bigint';
create function cron.schedule(text,text,text) returns bigint language sql as 'select 1::bigint';`);
await db.exec(fs.readFileSync('supabase/migrations/20261120063818_nte_automatic_employee_email.sql','utf8'));
const q=async(sql)=>(await db.query(sql)).rows;
const id='00000000-0000-4000-8000-000000000001';
await db.exec(`insert into hris_users values('${id}','test@example.com'); insert into ntes(id,status,recipient_employee_id) values('${id}','Pending','${id}');`);
assert.equal((await q('select * from private.nte_email_deliveries')).length,0);
await db.exec(`update ntes set status='Issued';update ntes set status='Issued';select private.dispatch_nte_emails();`);
assert.equal((await q('select * from private.nte_email_deliveries')).length,1);
const token=(await q('select token from private.nte_email_deliveries'))[0].token;
assert.ok((await q(`select claim_nte_employee_email('${token}') c`))[0].c);
assert.equal((await q(`select claim_nte_employee_email('${token}') c`))[0].c,null);
await db.exec(`select finish_nte_employee_email('${token}','provider-test',null);select private.dispatch_nte_emails();`);
assert.equal((await q('select attempts from private.nte_email_deliveries'))[0].attempts,1);
await db.exec(`insert into private.nte_receipts values('${id}',null,now()+interval '25 hours');select private.dispatch_nte_emails();`);
assert.equal((await q("select * from private.nte_email_deliveries where kind='reminder'")).length,0);
await db.exec(`update private.nte_receipts set deadline_exclusive=now()+interval '23 hours';select private.dispatch_nte_emails();select private.dispatch_nte_emails();`);
assert.equal((await q("select * from private.nte_email_deliveries where kind='reminder'")).length,1);
const reminder=(await q("select token from private.nte_email_deliveries where kind='reminder'"))[0].token;
await db.exec("update ntes set employee_response='Explanation',response_date=now()");
assert.equal((await q(`select claim_nte_employee_email('${reminder}') c`))[0].c,null);
assert.equal((await q("select status from private.nte_email_deliveries where kind='reminder'"))[0].status,'cancelled');
await db.exec("update ntes set employee_response=null,response_date=null;update private.nte_receipts set deadline_exclusive=now()-interval '1 second';select private.dispatch_nte_emails();");
assert.equal((await q("select * from private.nte_email_deliveries where kind='reminder'")).length,1);
assert.equal((await q("select has_function_privilege('authenticated','public.claim_nte_employee_email(uuid)','execute') ok"))[0].ok,false);
const email=buildEmail({kind:'reminder',nteId:id,number:'NTE-TEST',deadline:'2026-11-23T15:59:59Z'});
assert.match(email.text,/11:59/);assert.match(email.text,/Philippine time/);assert.match(email.text,/feedback\/nte/);
console.log('Passed: approval transition, deduplication, single claim, sent retry exclusion, 24h window, response cancellation, expired deadline, RPC permissions, Manila email time.');

await db.exec(`
  delete from private.nte_receipts;
  delete from private.nte_email_deliveries;
  alter table public.ntes add receipt_recorded_at timestamptz, add workflow_history jsonb,
    add incident_report_id uuid, add created_at timestamptz default now();
  create table public.resolutions(id uuid,nte_id uuid,incident_report_id uuid,employee_id uuid,status text,created_at timestamptz);
  create table private.nte_implementation(resolution_id uuid,status text);
  update public.ntes set workflow_history='[{"newStatus":"Issued","timestamp":"2026-11-29T10:38:00Z"}]',
    nte_number='NTE-EXAMPLE',recipient_name_snapshot='Test Employee';
`);
// Freeze the Manila schedule only. Lease and idempotency timing still use the database clock.
const followups=fs.readFileSync('supabase/migrations/20261130061500_nte_acknowledgment_followups.sql','utf8');
await db.exec(followups.replaceAll("now() at time zone 'Asia/Manila'","current_setting('test.local_time')::timestamp"));
await db.exec("insert into private.nte_followup_recipients(hr_email,copy_email) values('hr@example.com','owner@example.com')");
async function tick(date,time='09:00'){
  await db.exec(`set test.local_time='${date} ${time}';select private.queue_nte_ack_followups();select private.queue_nte_ack_followups();select private.dispatch_nte_emails();`);
}
async function claim(kind){
  const rows=await q(`select token from private.nte_email_deliveries where kind='${kind}' and status='queued' and token is not null`);
  assert.equal(rows.length,1,kind);
  return {token:rows[0].token,data:(await q(`select public.claim_nte_employee_email('${rows[0].token}') c`))[0].c};
}
async function finish(token){await db.exec(`select finish_nte_employee_email('${token}','synthetic-provider-id',null)`);}
await tick('2026-11-29');
await tick('2026-11-30','08:59');
assert.equal((await q("select * from private.nte_email_deliveries where kind='ack_reminder'")).length,0);
for(const date of ['2026-11-30','2026-12-01','2026-12-02']){
  await tick(date);
  const reminder=await claim('ack_reminder');
  assert.equal(reminder.data.payload.email,'test@example.com');
  const msg=buildEmail(reminder.data.payload);
  assert.equal(msg.cc,undefined);
  assert.match(msg.text,/Acknowledge receipt/);
  await finish(reminder.token);
  if(date==='2026-11-30'){
    const weekly=await claim('weekly_report');
    assert.equal(weekly.data.payload.email,'hr@example.com');
    assert.deepEqual(buildEmail(weekly.data.payload).cc,['owner@example.com']);
    assert.equal(weekly.data.payload.cases[0].serve,false);
    await finish(weekly.token);
  }
}
await tick('2026-12-03');
assert.equal((await q("select count(*)::int n from private.nte_email_deliveries where kind='ack_reminder'"))[0].n,3);
const escalation=await claim('service_report');
const item=escalation.data.payload.cases[0];
assert.equal(item.serve,true);assert.equal(item.ageDays,4);assert.equal(item.serviceDays,0);assert.equal(item.reminders,3);
assert.match(buildEmail(escalation.data.payload).text,/Serve personally/);await finish(escalation.token);
await tick('2026-12-04');
await db.exec(`insert into private.nte_receipts values('${id}',null,now()+interval '5 days')`);
assert.equal((await claim('service_report')).data,null);
await tick('2026-12-07');
const weekly=await claim('weekly_report');
assert.equal(weekly.data.payload.cases[0].serve,false);
assert.match(weekly.data.payload.cases[0].action,/explanation deadline/);
await db.exec(`update public.ntes set status='Closed'`);
assert.deepEqual((await q("select private.nte_service_report('2026-12-07',true) list"))[0].list,[]);
assert.equal((await q("select has_function_privilege('authenticated','private.nte_service_report(date,boolean)','execute') ok"))[0].ok,false);
console.log('Passed: 3 daily employee reminders, Monday digest, HR-only routing with Kay copied, fourth-day escalation, age, service cancellation, and closed-case filtering.');
await db.close();

const sample = {...item, id:'case/1', number:'NTE-01 (SAMPLE)', employee:'Sample', serviceDays:3};
const report = buildEmail({kind:'weekly_report',day:'2026-12-07',cc:'hr@example.com',cases:[
  sample, {...sample, id:'case/2', number:'NTE-02', employee:'A < B', serviceDays:7},
  {...sample, id:'case/3', serve:false, action:'Review response & deadline'}
]});
assert.match(report.html,/2 awaiting personal service · 1 other open task</);
assert.match(report.html,/Longest wait for personal service: 7 days/);
assert.ok(report.html.indexOf('NTE-02') < report.html.indexOf('NTE-01'));
assert.match(report.html,/A &lt; B/);
assert.match(report.html,/case%2F1/);
assert.doesNotMatch(report.html,/NTE-01 \(SAMPLE\)/);
assert.match(report.html,/Review response &amp; deadline/);
assert.match(report.text,/Longest wait for personal service: 7 days/);
assert.deepEqual(report.cc,['hr@example.com']);
const empty = buildEmail({kind:'service_report',cases:[],cc:'hr@example.com',day:'2026-12-07'});
assert.match(empty.html,/0 awaiting personal service/);
assert.doesNotMatch(empty.html,/Longest wait/);
console.log('Passed: weekly and daily HTML overview, priority ordering, safe case links, plain text, and empty digest.');
