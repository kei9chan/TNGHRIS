import fs from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function checkPayouts({db,role,actor,sql,primary,backup,admin,otherBoard,first,second,early,late,detail,review,claim,unit,notes,key}) {
  await role('postgres');
  // The local fixture emulates Vault's API. No real wallets or transfers are used.
  await db.exec(`
    alter table vault.decrypted_secrets rename to fixture_keys;
    create table vault.secrets(id uuid primary key default gen_random_uuid(),name text unique,secret text);
    create view vault.decrypted_secrets as select null::uuid id,name,decrypted_secret from vault.fixture_keys
      union all select id,name,secret from vault.secrets;
    create function vault.create_secret(text,text) returns uuid language sql as $f$insert into vault.secrets(secret,name) values($1,$2) returning id$f$;
    create function vault.update_secret(uuid,text) returns void language sql as $f$update vault.secrets set secret=$2 where id=$1$f$;
  `);
  const migration=fs.readdirSync('supabase/migrations').find(n=>n.endsWith('_theft_reward_payouts.sql'));
  await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));
  const act=(r,action,rev,request=randomUUID(),ref=null)=>sql('select public.theft_manage_payout($1,$2,$3,$4,$5) v',[r,action,rev,request,ref]);
  const wallet=r=>sql('select public.theft_payout_recipient($1) v',[r]);
  const phone='09000000001',alternate='09000000002',reference='TESTGC000001';
  const nominate=(digest,version,number=phone,entry=randomUUID())=>claim(digest,'recipient',{version,number,entry});
  const revision=async r=>(await detail(r)).revision;
  const privateSummary=json=>{assert.ok(!json.includes(phone));assert.ok(!json.includes(alternate));};
  assert.deepEqual(await nominate(early.claim_digest,1),{error:'payout_changed'});
  await role('anon');await assert.rejects(act(first,'approve',1),/permission denied/);await assert.rejects(wallet(first),/permission denied/);
  await actor(admin);await assert.rejects(act(first,'approve',1),/unavailable/);
  await actor(otherBoard);await assert.rejects(act(first,'approve',1),/unavailable/);await assert.rejects(wallet(first),/unavailable/);
  await actor(primary);await assert.rejects(act(key,'approve',await revision(key)),/first verified/);
  // Test late-arriving evidence on an earlier linked claim after a later one has an unstarted approval.
  await review(first,'unconfirmed',notes,await revision(first));
  await review(second,'link',{related:first},await revision(second));
  let d=await act(second,'approve',await revision(second));assert.equal(d.payout.state,'awaiting_recipient');
  await claim(early.claim_digest,'reply',{entry:randomUUID(),body:'Earlier evidence',photo:null});
  assert.equal((await claim(late.claim_digest)).payout.state,'on_hold');
  assert.deepEqual(await nominate(late.claim_digest,d.revision),{error:'payout_changed'});
  await actor(primary);await assert.rejects(act(second,'start',await revision(second)),/priority/);
  await act(second,'withdraw',await revision(second));await review(first,'confirm',notes,await revision(first));
  await assert.rejects(act(second,'approve',await revision(second)),/first verified/);
  const id=randomUUID(),version=await revision(first);
  d=await act(first,'approve',version,id);assert.deepEqual(await act(first,'approve',version,id),d);
  assert.equal(d.payout.amount,7000);assert.equal(d.payout.state,'awaiting_recipient');
  await actor(backup);await assert.rejects(act(first,'approve',version),/changed/);
  await assert.rejects(act(first,'start',d.revision),/recipient/);
  await assert.rejects(wallet(first),/unavailable/);
  await assert.rejects(nominate(early.claim_digest,d.revision,'123'),/Invalid GCash/);
  assert.deepEqual(await nominate(late.claim_digest,d.revision),{error:'payout_changed'});
  const token=randomUUID();const ready=await nominate(early.claim_digest,d.revision,phone,token);
  assert.equal(ready.payout.state,'ready');assert.equal(ready.payout.last_four,'0001');
  assert.deepEqual(await nominate(early.claim_digest,d.revision,phone,token),ready);
  assert.deepEqual(await nominate(early.claim_digest,d.revision,alternate,token),{error:'payout_changed'});
  assert.deepEqual(await nominate(early.claim_digest,d.revision,alternate),{error:'payout_changed'});
  const changed=await nominate(early.claim_digest,ready.payout.version,alternate);
  assert.equal(changed.payout.last_four,'0002');privateSummary(JSON.stringify(changed));
  await actor(primary);privateSummary(JSON.stringify(await detail(first)));
  d=await act(first,'start',changed.payout.version);assert.equal(d.payout_admin.mine,true);assert.equal(await wallet(first),alternate);
  assert.deepEqual(await nominate(early.claim_digest,d.revision),{error:'payout_changed'});
  await actor(backup);await assert.rejects(wallet(first),/unavailable/);
  await assert.rejects(act(first,'paid',d.revision,randomUUID(),reference),/assigned/);
  await assert.rejects(act(first,'takeover',d.revision),/assigned/);
  await assert.rejects(act(first,'release',d.revision),/assigned/);
  await assert.rejects(review(first,'question',{body:'More proof'},d.revision),/locked/);
  await assert.rejects(review(second,'unlink',{},await revision(second)),/regrouping/);
  await actor(primary);d=await act(first,'release',d.revision);assert.equal(d.payout.state,'ready');await assert.rejects(wallet(first),/unavailable/);
  await actor(backup);d=await act(first,'start',d.revision);
  assert.equal(await wallet(first),alternate);
  await assert.rejects(act(first,'paid',d.revision,randomUUID(),''),/reference/);
  // Reassigning a transfer requires the previous handler to have lost BOD authorization.
  await role('postgres');await db.query("update public.user_roles set allowed_business_unit_ids='{}' where user_id=$1 and role_id='Board of Director'",[backup]);
  await actor(primary);assert.ok((await detail(first)).payout_admin.can_takeover);
  d=await act(first,'takeover',d.revision);
  const finish=randomUUID(),payVersion=d.revision;
  d=await act(first,'paid',payVersion,finish,reference);
  assert.deepEqual(await act(first,'paid',payVersion,finish,reference),d);assert.equal(d.payout.state,'paid');
  await assert.rejects(wallet(first),/unavailable/);await assert.rejects(act(first,'withdraw',d.revision),/unstarted/);
  const paid=await claim(early.claim_digest);assert.equal(paid.payout.reference,reference);assert.ok(paid.payout.paid_at);
  assert.equal(paid.payout.amount,7000);assert.equal(paid.payout.last_four,'0002');privateSummary(JSON.stringify(paid));
  for(const field of ['payout_admin','processor','handler','GCash operator',primary,backup,'secret_id'])assert.ok(!JSON.stringify(paid).includes(field));
  assert.deepEqual((await claim(late.claim_digest)).payout,{state:'awarded_elsewhere'});
  await role('postgres');assert.equal(await sql('select count(*)::int v from vault.secrets'),0);
  // Correct an incorrect grouping; the paid record follows its own winning report.
  await actor(primary);await review(first,'unlink',{},await revision(first));
  const secondAward=await act(second,'approve',await revision(second));
  await assert.rejects(review(second,'link',{related:first},await revision(second)),/Both incidents/);
  assert.equal(secondAward.payout.amount,15000);let newReady=await nominate(late.claim_digest,secondAward.revision);
  await actor(primary);let work=await act(second,'start',newReady.payout.version);
  await assert.rejects(act(second,'paid',work.revision,randomUUID(),'test-gc 000001'),/already been recorded/);
  assert.equal((await detail(second)).payout.state,'processing');
  await act(second,'release',work.revision);await act(second,'withdraw',await revision(second));
  await review(first,'link',{related:second},await revision(first));
  assert.equal((await claim(late.claim_digest)).payout.state,'awarded_elsewhere');
  await actor(primary);const listed=await sql('select public.theft_review_inbox($1,null,null) v',[unit]);
  assert.equal(listed.find(r=>r.id===first).payout_state,'paid');privateSummary(JSON.stringify(listed));
  await role('authenticated');await assert.rejects(db.query('select * from theft.payouts'),/permission denied/);
  await role('postgres');assert.equal(await sql('select count(*)::int v from vault.secrets'),0);
  assert.equal(await sql("select count(*)::int v from theft.payout_events where action='paid'"),1);
  console.log('Passed approval priority, private GCash nomination, scopes, single-handler transfer, holds, retries, payment recording, reference reuse and history.');
}
