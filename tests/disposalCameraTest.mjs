import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cameraFixture, id } from './disposalCameraFixture.mjs';

const db = await cameraFixture(),
  unit = id(1),
  other = id(2),
  zero = '0'.repeat(64),
  model = 'a'.repeat(64);
const role = async (name) => db.exec('reset role;set role ' + name);
const actor = async (i) => {
  await role('authenticated');
  await db.query("select set_config('test.actor',$1,false)", [id(i)]);
};
const sql = async (q, args = []) => (await db.query(q, args)).rows[0]?.v;
const ws = (u = unit, test = true) =>
  sql("select public.ops_disposal_workspace($1,(now() at time zone 'Asia/Manila')::date,$2) v", [
    u,
    test
  ]);
const runQueue = (u = unit, test = true) =>
  sql('select public.ops_disposal_review_queue($1,$2,null,null) v', [u, test]);
const tick = async () => {
  await role('postgres');
  await db.exec('select disposal.camera_tick()');
  await actor(11);
};
const setup = (x, a, p) => sql('select public.ops_disposal_setup($1,$2,$3,$4) v', [unit, x, a, p]);
const write = (r, a, p, op = randomUUID(), u = unit) =>
  sql('select public.ops_disposal_run($1,$2,$3,$4,$5) v', [r, u, a, op, p]);
const device = async (p, alt = key) => {
  await role('anon');
  return sql('select public.disposal_camera_ingest($1,$2) v', [
    alt,
    { unit_id: unit, exit_id: exit, camera: 'TFR-TRASH-01', ...p }
  ]);
};
const review = (a, p, op = randomUUID()) =>
  sql('select public.ops_disposal_review($1,$2,$3,$4,$5)', [unit, exit, a, op, p]);
const t = (n) => new Date(n).toISOString(),
  minute = 60000;
const anchor = Date.now() - 85 * minute;
const event = (k, a, b, count, quality = 'clear', stream = 'test', extra = {}) => ({
  action: 'event',
  event_id: randomUUID(),
  stream,
  model: stream === 'test' ? zero : model,
  generation: gen,
  kind: k,
  captured: t(a),
  until: t(b),
  count,
  quality,
  clip: 'Channel1 ' + t(a),
  ...extra
});
let exit, gen, key;
const getRun = async (r, who = 11, test = true) => {
  await actor(who);
  return (await ws(unit, test)).runs.find((c) => c.id === r);
};
async function travel(r, a, b) {
  await role('postgres');
  await db.query(
    'update disposal.checks set actual_at=$2,checked_at=$2,finished_at=$3 where id=$1',
    [r, t(a), t(b)]
  );
}
async function coverage(a, b, s = 'test') {
  for (let i = a; i < b; i += 4 * minute)
    await device(event('coverage', i, Math.min(b, i + 4 * minute), null, 'clear', s));
}
async function readyAt(a, num = 2, stream = 'test') {
  await actor(13);
  const r = randomUUID();
  let row = await write(r, 'depart', { exit_id: exit, count: num, test: stream === 'test' });
  for (let i = 1; i <= num; i++) {
    await role('postgres');
    await db.query(
      "update disposal.bag_marks set received_at=received_at-interval '2 seconds' where run_id=$1",
      [r]
    );
    await actor(13);
    row = await write(r, 'shown', { revision: row.revision, bag: i });
  }
  row = await write(r, 'finish', { revision: row.revision, found: false });
  await travel(r, a, a + 1000);
  return r;
}
try {
  await actor(11);
  let x = (await ws()).exits[0];
  exit = x.id;
  assert.equal(x.mode, 'pilot');
  x = await setup(exit, 'save', {
    ...x,
    recorder: 'Fixture recorder',
    revision: x.revision,
    minutes: 1
  });
  gen = x.generation;
  x = await setup(exit, 'key', { revision: x.revision });
  key = x.key;
  assert.ok(key.startsWith('dc1_'));
  await actor(13);
  assert.equal((await ws()).manager, false);
  assert.equal((await ws()).exits[0].playback, undefined);
  await assert.rejects(setup(exit, 'key', { revision: x.revision }), /manager access/);
  await actor(14);
  await assert.rejects(ws(), /authorized/);
  await assert.rejects(device({ action: 'config', unit_id: other }), /unauthorized/);
  await assert.rejects(device({ action: 'config' }, 'dc1_' + 'a'.repeat(64)), /unauthorized/);
  await assert.rejects(
    device(event('crossing', anchor, anchor, 1, 'clear', 'live')),
    /unvalidated/
  );
  await role('anon');
  await assert.rejects(db.query('select * from disposal.camera_events'), /permission denied/);
  await actor(13);
  const r = randomUUID(),
    op = randomUUID();
  let row = await write(r, 'prepare', { exit_id: exit, count: 3, test: true }, op);
  assert.equal(row.actual_at, null);
  assert.equal(row.original, 3);
  assert.equal(row.reconciliation.status, 'pending');
  assert.equal((await write(r, 'prepare', { exit_id: exit, count: 3, test: true }, op)).id, r);
  await assert.rejects(
    write(r, 'finish', { revision: row.revision, found: false }),
    /Taking bags out/
  );
  const token = randomUUID(),
    initial = { revision: row.revision, bag: 1 };
  row = await write(r, 'shown', initial, token);
  assert.equal((await write(r, 'shown', initial, token)).shown, 1);
  await assert.rejects(write(r, 'shown', { revision: row.revision, bag: 2 }), /next bag/);
  assert.equal((await getRun(r, 13)).shown, 1);
  row = await write(r, 'correct', { revision: row.revision, count: 6, reason: 'Found more bags' });
  row = await write(r, 'correct', {
    revision: row.revision,
    count: 3,
    reason: 'Three actually going'
  });
  assert.equal(row.original, 3);
  assert.equal(row.corrections.length, 2);
  await role('postgres');
  await db.query(
    "update disposal.bag_marks set received_at=received_at-interval '2 seconds' where run_id=$1",
    [r]
  );
  await actor(13);
  row = await write(r, 'shown', { revision: row.revision, bag: 2 });
  const preserved = row.bags.find((b) => b.bag_no === 2).id;
  row = await write(r, 'correct', {
    revision: row.revision,
    count: 1,
    reason: 'Only one ready at first'
  });
  assert.equal(row.shown, 1);
  assert.equal(row.bags.find((b) => b.id === preserved).active, false);
  row = await write(r, 'correct', {
    revision: row.revision,
    count: 3,
    reason: 'Added replacement bags'
  });
  assert.equal(row.original, 3);
  assert.equal(row.bags.find((b) => b.id === preserved).active, false);
  await role('postgres');
  await db.query(
    "update disposal.bag_marks set received_at=received_at-interval '2 seconds' where run_id=$1",
    [r]
  );
  await actor(13);
  const tap = t(Date.now() - 500);
  row = await write(r, 'shown', { revision: row.revision, bag: 2, tapped_at: tap });
  assert.equal(
    new Date(row.bags.find((b) => b.bag_no === 2 && b.active).time).getTime(),
    Date.parse(tap)
  );
  row = await write(r, 'start', { revision: row.revision });
  await assert.rejects(
    write(r, 'finish', { revision: row.revision, found: false }),
    /every declared/
  );
  await role('postgres');
  await db.query(
    "update disposal.bag_marks set received_at=received_at-interval '2 seconds' where run_id=$1",
    [r]
  );
  await actor(13);
  await assert.rejects(
    write(r, 'flagged', { revision: row.revision, bag: 3, reason: '' }),
    /reason/
  );
  row = await write(r, 'flagged', {
    revision: row.revision,
    bag: 3,
    reason: 'Broken glass; unsafe to open'
  });
  row = await write(r, 'finish', { revision: row.revision, found: false });
  assert.equal(row.reconciliation.status, 'pending');
  await travel(r, anchor, anchor + 1000);
  const e1 = event('crossing', anchor, anchor, 1),
    e2 = event('crossing', anchor + 1000, anchor + 1000, 2);
  await device(e2);
  await device(e1);
  assert.equal((await device(e1)).duplicate, true);
  await assert.rejects(device({ ...e1, count: 3 }), /conflict/);
  assert.equal((await getRun(r)).reconciliation.status, 'unverifiable');
  await coverage(anchor - minute, anchor + 1000 + minute);
  row = await getRun(r);
  assert.deepEqual(
    [row.declared, row.shown, row.flagged, row.reconciliation.observed, row.reconciliation.status],
    [3, 2, 1, 3, 'matched']
  );
  assert.ok(row.bags.every((b) => b.review === null));
  assert.equal(row.events.length, 2);
  assert.equal(
    (await ws(unit, false)).runs.some((c) => c.id === r),
    false
  );
  let ev = row.events[0];
  await actor(13);
  await assert.rejects(
    review('opening_verified', { run: r, bag: row.bags[0].id, reason: 'Test' }),
    /reviewer access/
  );
  assert.equal((await getRun(r, 13)).events.length, 0);
  await actor(11);
  await review('opening_verified', {
    run: r,
    bag: row.bags[0].id,
    reason: 'Checked the full opening at the timestamp'
  });
  row = await getRun(r);
  assert.equal(row.bags[0].review, 'opening_verified');
  assert.equal(row.bags.find((b) => b.bag_no === 3).kind, 'flagged');
  await review('correct_count', {
    event: ev.id,
    revision: ev.revision,
    count: 2,
    reason: 'Two visible at this crossing'
  });
  row = await getRun(r);
  assert.equal(row.reconciliation.difference, 1);
  await tick();
  let task = (await runQueue()).items.find((i) => i.run.id === r);
  assert.equal(task.open_count, true);
  assert.equal(task.initial_status, 'mismatch');
  assert.equal(task.initial_observed, 4);
  await actor(13);
  await assert.rejects(runQueue(), /reviewer access/);
  await actor(14);
  await assert.rejects(runQueue(), /reviewer access/);
  await actor(11);
  assert.ok(!(await runQueue(unit, false)).items.some((i) => i.run.id === r));
  ev = row.events.find((e) => e.id === ev.id);
  assert.equal(ev.original, 1);
  await review('correct_count', {
    event: ev.id,
    revision: ev.revision,
    count: 0,
    reason: 'No outward crossing'
  });
  row = await getRun(r);
  assert.equal(row.reconciliation.difference, -1);
  await review('verify_run_count', {
    run: r,
    reason: 'Checked whole recorder window',
    checked: true,
    playback_time: t(anchor),
    count: 3
  });
  row = await getRun(r);
  assert.equal(row.reconciliation.status, 'matched');
  assert.equal(row.reconciliation.automatic_count, 3);
  assert.equal(row.reconciliation.automatic_status, 'matched');
  task = (await runQueue()).items.find((i) => i.run.id === r);
  assert.equal(task.open_count, false);
  assert.equal(task.initial_observed, 4);
  await review('opening_inconclusive', {
    run: r,
    bag: row.bags.find((b) => b.bag_no === 3).id,
    reason: 'Broken glass prevented viewing the opening'
  });
  assert.ok(!(await runQueue()).items.some((i) => i.run.id === r));
  const unlogged = event('crossing', anchor - 10 * minute, anchor - 10 * minute, 2);
  await device(unlogged);
  await actor(11);
  let queue = (await ws()).exceptions;
  assert.ok(queue.some((e) => e.id === unlogged.event_id && e.status === 'unlogged'));
  await actor(13);
  assert.deepEqual((await ws()).exceptions, []);
  const future = event('crossing', Date.now(), Date.now(), 1);
  future.until = future.captured;
  await device(future);
  await role('postgres');
  await db.query(
    "update disposal.camera_events set captured=now()-interval '2 minutes',until_time=now()-interval '2 minutes' where id=$1",
    [future.event_id]
  );
  await db.exec('select disposal.camera_tick()');
  await actor(11);
  assert.ok(
    (await ws()).exceptions.some((e) => e.id === future.event_id && e.status === 'unlogged')
  );
  const b = anchor + 5 * minute,
    b1 = await readyAt(b),
    b2 = await readyAt(b + 800);
  const amb = event('crossing', b, b, 2);
  await device(amb);
  await coverage(b - minute - 1000, b + minute + 3000);
  assert.equal((await getRun(b1)).reconciliation.status, 'unverifiable');
  assert.equal((await getRun(b2)).reconciliation.status, 'unverifiable');
  const candidate = (await ws()).exceptions.find((e) => e.id === amb.event_id);
  assert.equal(candidate.candidates.length, 2);
  await review('link', {
    event: candidate.id,
    revision: candidate.revision,
    run: b1,
    reason: 'Matched exit playback to earlier run'
  });
  assert.equal((await getRun(b1)).reconciliation.observed, 2);
  assert.equal((await getRun(b2)).reconciliation.observed, 0);
  const oc = event('crossing', b + 15 * minute, b + 15 * minute, null, 'overlap');
  const r3 = await readyAt(b + 15 * minute);
  await device(oc);
  await coverage(b + 14 * minute, b + 16 * minute + 1000);
  assert.equal((await getRun(r3)).reconciliation.status, 'unverifiable');
  const outage = event('coverage', b - 1000, b + 1000, null, 'offline');
  await device(outage);
  assert.equal((await getRun(b2)).reconciliation.observed, null);
  await actor(14);
  const off = (await ws(other, false)).exits[0];
  assert.equal(off.mode, 'off');
  const ordinary = await write(
    randomUUID(),
    'quick',
    { exit_id: off.id, count: 7, found: false },
    randomUUID(),
    other
  );
  assert.equal(ordinary.reconciliation.status, 'off');
  assert.equal(ordinary.declared, 7);
  await actor(11);
  const rev = (await ws()).exits[0].revision;
  await assert.rejects(
    setup(exit, 'activate', { model, revision: rev, verified: true }),
    /daytime and closing/
  );
  const sample = (shift, a, b, manual, multi) => ({
    model,
    shift,
    from: t(a),
    to: t(b),
    manual,
    multi,
    reason: 'Synthetic verification fixture only'
  });
  await assert.rejects(
    setup(exit, 'sample', { ...sample('daytime', anchor, anchor + 1000, 3, true), revision: rev }),
    /real pilot feed/
  );
  for (const [shift, offset, manual, multi] of [
    ['daytime', -35, 3, true],
    ['closing', -25, 1, false]
  ]) {
    const a = anchor + offset * minute;
    await coverage(a, a + 20000, 'pilot');
    await device(event('crossing', a + 8000, a + 8000, manual, 'clear', 'pilot'));
    await actor(11);
    x = (await ws()).exits[0];
    await setup(exit, 'sample', {
      ...sample(shift, a, a + 20000, manual, multi),
      revision: x.revision
    });
  }
  x = (await ws()).exits[0];
  assert.equal(x.samples.length, 2);
  x = await setup(exit, 'activate', { model, verified: true, revision: x.revision });
  assert.equal(x.mode, 'live');
  const now = Date.now();
  await assert.rejects(
    device(event('crossing', now, now, 1, 'clear', 'live', { model: zero })),
    /[Uu]nvalidated/
  );
  const delayed = event(
    'crossing',
    anchor - 34 * minute,
    anchor - 34 * minute,
    1,
    'clear',
    'pilot'
  );
  assert.ok((await device(delayed)).accepted);
  await actor(11);
  x = (await ws()).exits[0];
  x = await setup(exit, 'save', { ...x, mode: 'pilot', revision: x.revision });
  const archived = event(
    'crossing',
    anchor - 33 * minute,
    anchor - 33 * minute,
    1,
    'clear',
    'pilot'
  );
  assert.ok((await device(archived)).accepted);
  console.log(
    'Passed three-bag acceptance, corrections, retries, resumable inspections, snapshots, footage permissions, protected reviews, cron unlogged queue, multiple trips, mismatches, ambiguous and delayed events, coverage gaps, disabled exits, test isolation and live activation gates.'
  );
} finally {
  await db.close();
}
