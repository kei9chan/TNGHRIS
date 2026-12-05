import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createOperationsFixture, id } from './operationsFixture.mjs';

const db = await createOperationsFixture();
const migration = fs.readdirSync('supabase/migrations').find(name => name.endsWith('_disposal_checks.sql'));
const today = "(now() at time zone 'Asia/Manila')::date";
const bag = id(101), exception = id(102);
const jpeg = Buffer.from([255,216,255,224,0,2,255,217]).toString('base64');
const actor = async n => { await db.query("select set_config('test.actor',$1,false)", [id(n)]); };
async function log(unit = null, day = today) {
  return (await db.query('select public.ops_disposal_log($1,' + day + ') as log', [unit])).rows[0].log;
}
const record = (key, unit, found = false, item = null, custody = null, photo = null) =>
  db.query('select public.ops_disposal_record($1,$2,$3,$4,$5,$6,$7)', [key, unit, 'Service exit', found, item, custody, photo]);
const witness = key => db.query('select public.ops_disposal_witness($1)', [key]);
const photo = key => db.query('select public.ops_disposal_photo($1) as image', [key]);

try {
  await db.exec(`
    create table public.notifications(user_id text,type text,title text,message text,link text,related_entity_id text,dedupe_key text,unique(user_id,dedupe_key));
    create table private.closed_units(id uuid primary key);
    create function private.business_unit_operating(p_unit uuid,p_day date default current_date)
      returns boolean language sql stable as $$select not exists(select 1 from private.closed_units where id=p_unit)$$;
  `);
  await db.exec(fs.readFileSync('supabase/migrations/' + migration, 'utf8'));
  await db.exec('set role anon');
  await assert.rejects(log(), /permission denied/);
  await db.exec('reset role; set role authenticated');
  await assert.rejects(log(), /Active HRIS sign-in/);
  await actor(13);
  assert.deepEqual((await log()).units.map(u => u.id), [id(1)]);
  await assert.rejects(db.query('select * from disposal.checks'), /permission denied/);
  await assert.rejects(db.query('select * from disposal.photos'), /permission denied/);
  await assert.rejects(record(bag, id(2)), /authorized business unit/);
  await assert.rejects(record(id(103), id(1), true, 'Bottle', 'Duty lead'), /JPEG/);
  await assert.rejects(record(id(103), id(1), true, 'Bottle', 'Duty lead', 'aGVsbG8='), /JPEG/);
  await record(bag, id(1));
  await record(bag, id(1));
  await record(exception, id(1), true, 'Sealed bottle', 'Shift lead', jpeg);
  await record(exception, id(1), true, 'Sealed bottle', 'Shift lead', jpeg);
  await assert.rejects(record(exception, id(1)), /different details/);
  assert.equal((await log(id(1))).entries.length, 2);
  assert.equal((await photo(exception)).rows[0].image, jpeg);
  await assert.rejects(witness(bag), /different employee/);

  await actor(14);
  assert.equal((await log()).entries.length, 0);
  await assert.rejects(log(id(1)), /authorized business unit/);
  await assert.rejects(witness(bag), /unavailable/);
  await assert.rejects(photo(exception), /unavailable/);

  await actor(15);
  await assert.rejects(photo(exception), /unavailable/);
  await witness(bag);
  await witness(bag);
  await witness(exception);
  assert.equal((await photo(exception)).rows[0].image, jpeg);
  const confirmed = (await log(id(1))).entries.find(e => e.id === bag);
  assert.equal(confirmed.checker, 'Employee A');
  assert.equal(confirmed.witness, 'Supervisor A');
  assert.ok(confirmed.witnessed_at);

  await actor(10);
  assert.equal((await log()).units.length, 2);
  assert.equal((await photo(exception)).rows[0].image, jpeg);
  await assert.rejects(witness(bag), /already confirmed/);
  await db.exec('reset role');
  const notices = (await db.query('select * from public.notifications')).rows;
  assert.equal(notices.length, 1);
  assert.equal(notices[0].user_id, id(10));
  assert.ok(notices[0].link.includes(exception));
  await db.query('insert into private.closed_units values($1)', [id(1)]);
  await db.exec('set role authenticated');
  await assert.rejects(record(id(105), id(1)), /inactive/);
  assert.equal((await log(id(1))).entries.length, 2);
  assert.equal((await log(id(1))).units[0].active, false);
  await record(id(106), id(2));
  await db.exec('reset role');
  await db.query("update disposal.checks set checked_at=now()-interval '2 days' where id=$1", [id(106)]);
  await db.exec('set role authenticated');
  const carry = (await log(id(2))).entries[0];
  assert.equal(carry.carried_over, true);
  await actor(14);
  await witness(carry.id);
  assert.equal((await log(id(2))).entries.length, 0);
  assert.equal((await log(id(2), today + '-2')).entries[0].witness, 'Employee B');
  console.log('Passed disposal checks: BU scope, access, required evidence, retries, BOD notice, independent witness, inactive history and overnight handover.');
} finally {
  await db.close();
}
