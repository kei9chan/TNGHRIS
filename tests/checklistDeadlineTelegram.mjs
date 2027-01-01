import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import ts from 'typescript';

const db=new PGlite();
const first=async sql=>(await db.query(sql)).rows[0];
const migration=name=>readFileSync('supabase/migrations/'+name+'.sql','utf8');
const [lead,unit,rule,run,occ,review,notice]=Array.from({length:7},()=>randomUUID());
const path='/operations?view=Review&review='+review;
try {
  await db.exec(`
    create role anon; create role authenticated;
    create schema operations_private; create schema telegram_private;
    create table hris_users(id uuid primary key,unit uuid,eligible boolean);
    create table notifications(id uuid,user_id text,dedupe_key text,link text);
    create table ops_checklist_runs(id uuid,business_unit_id uuid,submitted_at timestamptz);
    create table ops_occurrences(id uuid,rule_id uuid,shared_run_id uuid,business_unit_id uuid,status text,due_at timestamptz);
    create table ops_assignments(checklist_run_id uuid,occurrence_id uuid,status text,accountability_trial boolean);
    create table operations_private.reviews(id uuid,run_id uuid,business_unit_id uuid,state text,execution_due timestamptz,original_due timestamptz);
    create table operations_private.department_edge_rules(rule_id uuid primary key,recipient uuid,unit_id uuid);
    create table operations_private.checklist_cases(work_id uuid,test boolean,cancelled boolean,discarded_at timestamptz,decision text);
    create table telegram_private.accounts(user_id uuid,chat_id bigint,daily_summary boolean,mode text);
    create table telegram_private.jobs(user_id uuid,chat_id bigint,kind text,category text,event_key text,entity_id uuid,path text,payload jsonb,unique(user_id,event_key));
    create function telegram_private.alert_mode(uuid) returns text language sql as $$select mode from telegram_private.accounts where user_id=$1$$;
    create function operations_private.member(uuid,uuid) returns boolean language sql as $$select unit=$2 from public.hris_users where id=$1$$;
    create function operations_private.unit_lead(uuid,uuid) returns boolean language sql as $$select eligible from public.hris_users where id=$1$$;
    create function telegram_private.deliverable(telegram_private.jobs) returns boolean language sql as $$select $1.category='digest'$$;
    insert into hris_users values ('${lead}','${unit}',true);
    insert into telegram_private.accounts values ('${lead}',123,true,'all');
    insert into notifications values ('${notice}','${lead}','ops-review:work-overdue:${review}','${path}');
    insert into operations_private.department_edge_rules values ('${rule}','${lead}','${unit}');
    insert into ops_checklist_runs values ('${run}','${unit}',null);
    insert into ops_occurrences values ('${occ}','${rule}','${run}','${unit}','Open',now()-interval '5 min');
    insert into operations_private.reviews select '${review}','${run}','${unit}','Open',null,due_at from ops_occurrences;
    insert into ops_assignments values ('${run}','${occ}','Open',false);
  `);
  const digest=migration('20261210055002_telegram_routine_work_digest');
  await db.exec(digest.slice(digest.indexOf('create function telegram_private.routine_work'),digest.indexOf('-- Count separate'))
    +digest.slice(digest.indexOf('create function telegram_private.batch_routine_insert'),digest.indexOf('alter function telegram_private.deliverable')));
  await db.exec(migration('20270101003800_private_checklist_deadline_alerts'));
  const enqueue=`insert into telegram_private.jobs values ('${lead}',123,'notification','operations_review',
    'notification:${notice}','${review}','${path}','{"employee":"PRIVATE"}') on conflict do nothing;`;
  const count=async()=>Number((await first('select count(*) from telegram_private.jobs')).count);
  await db.exec(enqueue);
  assert.equal(await count(),0,'no default enrollment');
  await db.exec(`insert into operations_private.checklist_deadline_channels values ('${rule}','${lead}','Example opening',now()-interval '10 min');`);
  for (const change of [
    "update notifications set dedupe_key='other'",
    "update ops_checklist_runs set submitted_at=now()-interval '6 min'",
    "update ops_assignments set accountability_trial=true",
    "delete from ops_assignments",
    "update ops_occurrences set status='Skipped'",
    "update operations_private.checklist_deadline_channels set enabled_at=now()",
    "update operations_private.department_edge_rules set recipient=gen_random_uuid()",
    "update operations_private.department_edge_rules set unit_id=gen_random_uuid()",
    "update operations_private.reviews set execution_due=now()+interval '1 hour'",
    "insert into operations_private.checklist_cases select id,false,false,null,'Excuse' from ops_checklist_runs"
  ]) {
    await db.exec('begin;'+change+';'+enqueue);
    assert.equal(await count(),0,change);
    await db.exec('rollback');
  }
  await db.exec(enqueue+enqueue);
  assert.equal(await count(),1);
  const job=await first('select * from telegram_private.jobs');
  assert.equal(job.category,'checklist_missed');
  assert.deepEqual(Object.keys(job.payload).sort(),['deadline','label']);
  const allowed=async()=>(await first('select telegram_private.deliverable(j) ok from telegram_private.jobs j')).ok;
  assert.equal(await allowed(),true);
  await db.exec('update ops_checklist_runs set submitted_at=now()');
  assert.equal(await allowed(),true,'late submission still missed deadline');
  for (const change of [
    'update hris_users set eligible=false',
    'update telegram_private.accounts set chat_id=-123',
    "update telegram_private.accounts set mode='approvals'",
    'delete from operations_private.checklist_deadline_channels',
    "update telegram_private.jobs set payload='{}'",
    "update telegram_private.jobs set path='/dashboard'"
  ]) {
    await db.exec('begin;'+change);
    assert.equal(await allowed(),false,change);
    await db.exec('rollback');
  }
  await db.exec("update telegram_private.jobs set category='digest'");
  assert.equal(await allowed(),true);

  const code=ts.transpileModule(readFileSync('server/telegram.ts','utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
  }).outputText;
  const bot={},calls=[];
  Function('exports','require','fetch',code)(bot,()=>({}),()=>assert.fail('no network'));
  job.payload.deadline='2027-01-01T01:00:00Z';
  job.payload.employee='PRIVATE';
  await bot.drainTelegram(review,async action=>action==='claim'?[job]:{},async(...args)=>{
    calls.push(args);return {status:'sent'};
  });
  assert.equal(calls.length,1);
  const [chat,message,target,button]=calls[0];
  assert.equal(Number(chat),123);
  assert.match(message,/Checklist deadline missed\nExample opening\nDue .*9:00.*Philippine time/);
  assert.doesNotMatch(message,/PRIVATE/);
  assert.equal(bot.telegramUrl(target),'https://hris.thenextperience.com'+path);
  assert.equal(button,'Review checklist in HRIS');
  console.log('Private deadline alerts, deduplication, access checks and simulated delivery passed.');
} finally {
  await db.close();
}
