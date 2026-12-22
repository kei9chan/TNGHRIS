import {checkFiles} from './theftFilesTest.mjs';
import {checkClaims} from './theftClaimReviewTest.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {createOperationsFixture,id} from './operationsFixture.mjs';

const db=await createOperationsFixture();
const unit=id(1),otherUnit=id(2),primary=id(10),backup=id(11),otherBoard=id(12),admin=id(15);
const secret='local-test-signing-key';
const hash=value=>createHash('sha256').update(value).digest('hex');
const sql=async(q,args=[])=>{const result=await db.query(q,args);return result.rows[0]?.v;};
const role=async who=>{await db.exec('reset role;set role '+who);};
const actor=async employee=>{await role('authenticated');await db.query("select set_config('test.actor',$1,false)",[employee]);};
const make=overrides=>({unit,timing:'live',location:'Service station',observation:'A sealed item was removed.',
  when:null,photo:null,claim_digest:hash(randomUUID()),bucket:hash('independent rate window'),...overrides});
async function submit(input,bad=false){
  const now=Math.floor(Date.now()/1000),nonce=randomUUID(),payload=JSON.stringify(input);
  const signed=now+'\n'+nonce+'\ntheft:intake\n'+payload;
  const signature=createHmac('sha256',secret).update(signed).digest('hex');
  // Same test-only HMAC adapter used by the existing Telegram database suite.
  await role('postgres');
  await db.query("insert into public.test_hmac values(convert_to($1,'UTF8'),decode($2,'hex')) on conflict do nothing",[signed,signature]);
  await role('anon');
  return sql('select public.theft_intake_submit($1,$2,$3,$4) v',[now,nonce,payload,bad?'0'.repeat(64):signature]);
}
const inbox=()=>sql('select public.theft_bod_inbox(null,null,null) v');
const detail=(key,ack=false)=>sql('select public.theft_bod_report($1,$2) v',[key,ack]);
const jpeg=Buffer.from([255,216,255,224,0,2,255,217]).toString('base64');
try {
  await db.exec(`
    create schema telegram_private;create schema vault;create schema extensions;
    create table vault.decrypted_secrets(name text,decrypted_secret text);
    insert into vault.decrypted_secrets values('tng_phone_push_signing','local-test-signing-key');
    create table public.test_hmac(input bytea primary key,signature bytea);
    create function extensions.hmac(bytea,bytea,text) returns bytea language sql as $$select signature from public.test_hmac where input=$1$$;
    create table telegram_private.accounts(user_id uuid primary key,chat_id bigint);
    create table telegram_private.jobs(id uuid default gen_random_uuid() primary key,user_id uuid,chat_id bigint,kind text,
      category text,event_key text,entity_id uuid,path text,payload jsonb,unique(user_id,event_key));
    create function telegram_private.deliverable(j telegram_private.jobs) returns boolean language sql as $$select false$$;
    create function telegram_private.schedule_alerts() returns void language plpgsql as $$begin return;end$$;
    create function public.telegram_alert_mode(text) returns void language plpgsql as $$begin perform 1 from telegram_private.jobs where category not in('oncall','approval_digest','guest_manager_request'); end$$;
    create function telegram_private.worker_before_stock86(bigint,uuid,text,text,text) returns void language plpgsql as $$begin perform 1 from telegram_private.jobs q order by case when q.category in('oncall','guest_manager_request') then 1 else 2 end; end$$;
    create table public.notifications(id uuid primary key default gen_random_uuid(),user_id text,type text,title text,message text,link text,related_entity_id text,dedupe_key text,unique(user_id,dedupe_key));
    create table private.closed_units(unit uuid primary key);
    create function private.business_unit_operating(p_unit uuid) returns boolean language sql stable as $$select not exists(select 1 from private.closed_units where unit=p_unit)$$;
    insert into telegram_private.accounts values('${primary}',1100),('${backup}',1101),('${otherBoard}',1102);
    insert into public.user_roles(user_id,role_id,scope_type,allowed_business_unit_ids) values
      ('${backup}','Board of Director','SPECIFIC',array['${unit}']::uuid[]),
      ('${otherBoard}','Board of Director','SPECIFIC',array['${otherUnit}']::uuid[]),
      ('${admin}','Admin','GLOBAL','{}');
  `);
  const migration=fs.readdirSync('supabase/migrations').find(n=>n.endsWith('_theft_reporting_intake.sql'));
  await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20261222091000_earlier_report_alerts.sql','utf8'));
  const summary=()=>sql('select public.theft_pending_summary() v');
  await db.query('insert into theft.routing(primary_id) values($1)',[primary]);
  await role('anon');
  assert.equal((await db.query('select * from public.theft_intake_units()')).rows.length,2);
  await assert.rejects(inbox(),/permission denied/);
  await assert.rejects(db.query('select * from theft.reports'),/permission denied/);
  await assert.rejects(submit(make(),true),/Unauthorized/);
  await assert.rejects(submit(make({timing:'earlier'})),/report details/);
  await assert.rejects(submit(make({photo:'aGVsbG8='})),/JPEG/);
  const live=make({photo:jpeg});
  const receipt=await submit(live);
  assert.ok(receipt.received_at&&receipt.job);
  assert.equal((await submit({...live,bucket:hash('next window')})).received_at,receipt.received_at);
  await assert.rejects(submit({...live,location:'different location'}),/already belongs/);
  const earlier=make({timing:'earlier',when:'Last night at closing'});
  assert.equal((await submit(earlier)).job,null);

  await actor(primary);
  const records=await inbox();
  assert.equal(records.length,2);
  const past=records.find(r=>r.timing==='earlier').id;
  assert.equal((await summary()).count,2);
  await actor(otherBoard);assert.equal((await summary()).count,0);
  await role('anon');await assert.rejects(summary(),/permission denied/);
  await role('postgres');
  const pastCount=()=>sql('select count(*)::int v from notifications where related_entity_id=$1',[past]);
  const eligible=()=>sql("select count(*)::int v from telegram_private.jobs j where category='theft_earlier' and telegram_private.deliverable(j)");
  assert.equal(await eligible(),1);
  assert.equal(await pastCount(),1);
  await db.exec("update theft.alert_clock set next_at=now()+interval '1 minute';select theft.tick()");
  assert.equal(await pastCount(),1);
  await db.exec("update theft.alert_clock set next_at=now()-interval '1 second';select theft.tick();select theft.tick()");
  assert.equal(await pastCount(),2);
  assert.equal(await sql("select count(*)::int v from telegram_private.jobs where payload->>'reminder'='true'"),1);
  await db.exec("update telegram_private.accounts set chat_id=-1100 where chat_id=1100");
  assert.equal(await eligible(),0);
  await db.exec("update telegram_private.accounts set chat_id=1100 where chat_id=-1100");
  await db.query("update public.user_roles set is_active=false where user_id=$1 and role_id='Board of Director'",[primary]);
  assert.equal(await eligible(),0);
  await db.query("update public.user_roles set is_active=true where user_id=$1 and role_id='Board of Director'",[primary]);
  assert.equal(await eligible(),2);
  await actor(primary);await detail(past,true);
  assert.equal((await summary()).count,1);
  await role('postgres');
  await db.exec("update theft.alert_clock set next_at=now()-interval '1 second';select theft.tick()");
  assert.equal(await pastCount(),2);
  assert.equal(await eligible(),0);
  await actor(primary);
  const key=records.find(r=>r.timing==='live').id;
  assert.equal((await detail(key)).photo,jpeg);
  assert.equal((await detail(key)).acknowledged_at,null);
  assert.ok(!JSON.stringify(records).includes(live.claim_digest));
  await actor(admin);await assert.rejects(inbox(),/Board access/);await assert.rejects(detail(key),/unavailable/);
  await actor(otherBoard);assert.deepEqual(await inbox(),[]);await assert.rejects(detail(key,true),/unavailable/);

  await role('postgres');
  const notices=async()=> (await db.query("select user_id from notifications where dedupe_key not like 'theft-earlier:%' order by user_id")).rows.map(r=>r.user_id);
  assert.deepEqual(await notices(),[primary]);
  assert.equal(await sql('select telegram_private.deliverable(j) v from telegram_private.jobs j where category=\'theft_live\''),true);
  await db.exec('select telegram_private.schedule_alerts()');
  assert.deepEqual(await notices(),[primary]);
  await db.query("update theft.reports set received_at=now()-interval '121 seconds' where id=$1",[key]);
  await db.exec('select telegram_private.schedule_alerts();select telegram_private.schedule_alerts()');
  assert.deepEqual(await notices(),[primary,backup].sort());
  await actor(backup);assert.equal((await detail(key,true)).acknowledged_by,'BUM A');
  await actor(primary);assert.equal((await detail(key,true)).acknowledged_by,'BUM A');
  await role('postgres');
  assert.equal(await sql('select count(*)::int v from telegram_private.jobs j where telegram_private.deliverable(j)'),0);
  const second=make();await submit(second);
  await actor(primary);const key2=(await inbox()).find(r=>r.timing==='live'&&r.id!==key).id;
  await detail(key2,true);
  await role('postgres');await db.query("update theft.reports set received_at=now()-interval '3 minutes' where id=$1",[key2]);
  await db.exec('select theft.tick()');
  assert.equal(await sql('select count(*)::int v from notifications where related_entity_id=$1',[key2]),1);
  await db.query('insert into private.closed_units values($1)',[otherUnit]);
  await assert.rejects(submit(make({unit:otherUnit})),/active business unit/);
  await role('postgres');
  await db.query('insert into theft.rate_limits values($1,20,now()+interval \'1 minute\')',[hash('full')]);
  await assert.rejects(submit(make({bucket:hash('full')})),/Too many reports/);
  await checkClaims({db,role,actor,sql,make,submit,hash,jpeg,secret,unit,otherUnit,primary,backup,otherBoard,admin,live,key});
  await checkFiles({db,role,actor,sql,make,submit,hash,primary,otherBoard,admin});
  console.log('Passed anonymous intake, signed requests, retry receipts, optional evidence, BOD boundaries, live delivery, timed scoped backups, acknowledgment and rate limiting.');
} finally {await db.close();}
