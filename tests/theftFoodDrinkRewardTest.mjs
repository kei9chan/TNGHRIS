import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';

export async function checkFoodDrink({db,role,actor,sql,make,submit,claim,review,detail,notes,unit,otherUnit,primary,otherBoard,admin,early}) {
  await role('postgres');
  const outside=randomUUID();
  await db.query('update public.business_units set name=$1 where id=$2',['The Fun Roof',unit]);
  await db.query('update public.business_units set name=$1 where id=$2',['Inflatable Island Beach Club',otherUnit]);
  await db.query('insert into public.business_units(id,name) values($1,$2)',[outside,'Other venue']);
  const migration=fs.readdirSync('supabase/migrations').find(n=>n.endsWith('_theft_food_drink_rewards.sql'));
  await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20261222091500_board_report_labels.sql','utf8'));
  const settings=(id,v=null,standard=null,live=null,on=null,food=null)=>sql('select public.theft_bod_reward_settings($1,$2,$3,$4,$5,$6) v',[id,v,standard,live,on,food]);
  await role('anon');
  const offers=(await db.query('select * from public.theft_reporting_offers()')).rows;
  assert.deepEqual(offers.filter(r=>r.food_drink_amount===1000).map(r=>r.id).sort(),[unit,otherUnit].sort());
  assert.equal(offers.find(r=>r.id===outside).food_drink_amount,null);
  await assert.rejects(settings(unit),/permission denied/);
  await actor(admin);await assert.rejects(settings(unit),/Board access/);
  await actor(otherBoard);await assert.rejects(settings(unit),/Board access/);
  await actor(primary);await assert.rejects(settings(outside,0,10000,20000,true,1000),/eligible/);
  const original=await settings(unit);
  const food=(extra={})=>make({incident_type:'food_drink',offered_amount:1000,...extra});
  await assert.rejects(submit(food({unit:outside})),/unavailable/);
  await assert.rejects(submit(food({offered_amount:original.live_amount})),/Reward changed/);
  await assert.rejects(submit(food({incident_type:'other'})),/valid incident/);
  const first=food({timing:'earlier',when:'Yesterday'}), next=food();
  const accepted=await submit(first);assert.ok(accepted.received_at);assert.ok(!accepted.job);
  assert.ok((await submit(next)).job); // normal live routing
  assert.equal((await submit(first)).received_at,accepted.received_at);
  assert.ok((await submit({...early,incident_type:'theft'})).received_at); // pre-migration retry
  assert.equal((await claim(early.claim_digest)).incident_type,'theft');
  await submit(food({unit:otherUnit,timing:'earlier',when:'At closing'}));
  await actor(primary);
  const edit=await settings(unit,original.revision,original.standard_amount,original.live_amount,false,1200);
  assert.equal(edit.revision,original.revision+1);
  assert.equal((await settings(otherUnit)).food_drink_amount,1000);
  await assert.rejects(settings(unit,original.revision,5000,10000,true,1000),/Rates changed/);
  await assert.rejects(submit(food({offered_amount:1200})),/Live reporting is off/);
  await assert.rejects(submit(food({timing:'earlier',when:'Yesterday'})),/Reward changed/);
  assert.ok((await submit(food({timing:'earlier',when:'Yesterday',offered_amount:1200}))).received_at);
  await actor(primary);await sql('select public.theft_bod_settings($1,$2,$3,$4,true) v',[unit,edit.revision,original.standard_amount,original.live_amount]);
  assert.equal((await settings(unit)).food_drink_amount,1200);
  assert.equal((await claim(first.claim_digest)).amount,1000);
  assert.equal((await claim(first.claim_digest)).incident_type,'food_drink');

  await role('postgres');const id=await sql('select id v from theft.reports where claim_digest=$1',[first.claim_digest]);
  assert.ok(await sql("select exists(select from telegram_private.jobs where payload->>'incident_type'='food_drink') v"));
  const laterId=await sql('select id v from theft.reports where claim_digest=$1',[next.claim_digest]);
  await actor(primary);
  assert.equal((await sql('select public.theft_review_inbox($1,null,null) v',[unit])).find(r=>r.id===id).incident_type,'food_drink');
  const d=await detail(id);assert.equal(d.incident_type,'food_drink');
  await review(id,'confirm',notes,d.revision);
  await review(laterId,'link',{related:id},(await detail(laterId)).revision);
  await review(laterId,'confirm',notes,(await detail(laterId)).revision);
  assert.equal((await claim(next.claim_digest)).priority,'earlier_confirmed');
  await actor(primary);
  const approve=(r,rev)=>sql('select public.theft_manage_payout($1,$2,$3,$4,null) v',[r,'approve',rev,randomUUID()]);
  await assert.rejects(approve(laterId,(await detail(laterId)).revision),/first verified/);
  assert.equal((await approve(id,(await detail(id)).revision)).payout.amount,1000);
  console.log('Passed both eligible venues, other-unit rejection, live and earlier pricing, BOD edit scope, rate changes, legacy retries, claim snapshots and one approved payout.');
  // Migrate from the original offer and retain claims that were already submitted.
  await role('postgres');
  const nextMigration=fs.readdirSync('supabase/migrations').find(n=>n.endsWith('_theft_caught_in_act_rewards.sql'));
  await db.exec(fs.readFileSync('supabase/migrations/'+nextMigration,'utf8'));
  await role('anon');
  assert.ok((await db.query('select * from public.theft_reporting_offers()')).rows.every(r=>r.food_drink_amount===null));
  assert.equal((await claim(first.claim_digest)).payout.amount,1000);
  await assert.rejects(submit(food({offered_amount:1200})),/unavailable/);
  await actor(primary);
  const active=await settings(unit);
  const priced=await settings(unit,active.revision,5000,10000,true,null);
  const hot=make({timing:'live',offered_amount:10000,past_amount:5000});
  const missed=make({timing:'live',offered_amount:10000,past_amount:5000});
  await submit(hot);await submit(missed);
  await actor(primary);await settings(unit,priced.revision,6000,10000,true,null);
  await assert.rejects(submit(make({timing:'live',offered_amount:10000,past_amount:5000})),/Past incident reward changed/);
  assert.ok((await submit(missed)).received_at);
  for(const [report,caught,amount] of [[hot,true,10000],[missed,false,5000]]){
    await role('postgres');const rid=await sql('select id v from theft.reports where claim_digest=$1',[report.claim_digest]);
    await actor(primary);const before=await detail(rid);
    assert.equal(before.live_offer,10000);assert.equal(before.past_offer,5000);
    await assert.rejects(review(rid,'confirm',notes,before.revision),/caught the person/);
    const payload={...notes,caught_in_act:caught}, request=randomUUID();
    const after=await review(rid,'confirm',payload,before.revision,request);
    assert.equal((await review(rid,'confirm',payload,before.revision,request)).revision,after.revision);
    assert.equal(after.amount,amount);assert.equal(after.audit[0].caught_in_act,caught);
    const visible=await claim(report.claim_digest);
    assert.equal(visible.caught_in_act,caught);assert.equal(visible.amount,amount);
    await actor(primary);assert.equal((await approve(rid,after.revision)).payout.amount,amount);
    await assert.rejects(review(rid,'confirm',{...notes,caught_in_act:!caught},(await detail(rid)).revision),/locked/);
  }
  console.log('Passed retirement of food rewards, both caught-in-act outcomes, snapshot pricing, stale quotes, review retries, receipts and approved amounts.');

  await role('postgres');
  for(const suffix of ['_theft_unit_reporting_link.sql','_retire_theft_unit_directory.sql']){
    const filename=fs.readdirSync('supabase/migrations').find(name=>name.endsWith(suffix));
    await db.exec(fs.readFileSync('supabase/migrations/'+filename,'utf8'));
  }
  await role('anon');
  const linked=id=>db.query('select * from public.theft_reporting_unit($1)',[id]);
  assert.deepEqual((await linked(unit)).rows.map(r=>r.id),[unit]);
  assert.deepEqual((await linked(otherUnit)).rows.map(r=>r.id),[otherUnit]);
  assert.deepEqual((await linked(randomUUID())).rows,[]);
  for(const f of ['theft_intake_units','theft_reporting_units','theft_reporting_options','theft_reporting_offers']){
    await assert.rejects(db.query('select * from public.'+f+'()'),/permission denied/);
  }
  await role('postgres');await db.query('insert into private.closed_units(unit) values($1)',[outside]);
  await role('anon');assert.deepEqual((await linked(outside)).rows,[]);
  console.log('Passed individual venue links, unavailable venues and retired anonymous venue directories.');

}
