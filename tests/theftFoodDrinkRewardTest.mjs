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
}
