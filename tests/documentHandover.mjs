import { evidenceFixture } from './evidenceFixture.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup, installHandover } from './documentFixture.mjs';
import { PDFDocument } from 'pdf-lib';
for (const signed of [false, true]) {
  const { db, board, hr, outsider, worker, scalar, login, confirmEmployer, rpc, entity } = await setup();
  try {
    const call = await installHandover(db);
    await db.exec(
      'alter table public.hris_users add column email text;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz)',
    );
    await db.exec(readFileSync('supabase/migrations/20270101050000_correspondence_signatures.sql', 'utf8'));
    const { ev } = await evidenceFixture({ db, worker, scalar });
    await db.exec(
      readFileSync('supabase/migrations/20270101070000_document_verification_policy.sql', 'utf8'),
    );
    const admin = (action, args) => call('doc_handover', action, args),
      inbox = (action, args) => call('my_private_documents', action, args);
    const zero = async () => {
      assert.equal(await scalar('select count(*) from telegram_private.jobs'), 0);
      assert.equal(await scalar('select count(*) from private.doc_releases'), 0);
    };
    const permit = async (id) =>
      db.exec(`insert into private.doc_permits values('${id}',now()+interval '1 hour')`);
    await db.exec(`insert into telegram_private.accounts values ('${worker}',12345),('${board}',67890)`);
    for (const name of ['doc_permits', 'doc_releases', 'doc_service', 'doc_test_targets']) {
      for (const role of ['anon', 'authenticated', 'service_role'])
        assert.equal(
          await scalar("select has_table_privilege($1,$2,'select,insert,delete,update')", [
            role,
            'private.' + name,
          ]),
          false,
        );
    }
    await confirmEmployer();
    const batch = await rpc('create', {
      title: 'Private letter',
      document_type: signed ? 'employment_contract' : 'separation',
      entity,
      reviewer: board,
    });
    const p = (await rpc('detail', { batch })).people.find((x) => x.id === worker);
    const template = await rpc('template', { title: 'Example', entity, body: 'Private for {{name}}' });
    const copy = await rpc('add', {
      batch,
      person: p.id,
      number: p.number,
      name: p.name,
      employer: p.employer,
      rev: p.rev,
      template,
    });
    const base = { batch, copy, rev: p.rev };
    const f = {
      ...base,
      occurred: '2025-01-01T10:00:00+08:00',
      place: 'Room A',
      representative: 'Staff',
      notes: 'Confidential',
    };
    await assert.rejects(admin('record', { ...f, outcome: 'absent' }));
    await login(board);
    const view = await rpc('preview', base);
    await rpc('review', { ...base, checked: true, token: view.token });
    await assert.rejects(admin('record', { ...f, outcome: 'absent' }));
    await login(outsider);
    await assert.rejects(admin('read', base));
    await login(worker);
    await assert.rejects(admin('read', base));
    assert.deepEqual(await inbox('list'), []);
    await assert.rejects(inbox('open', { copy }));
    await login(hr);
    for (const record of [
      { ...f, outcome: 'absent', occurred: '2100-01-01' },
      { ...f, outcome: 'absent', notes: '' },
      { ...f, outcome: 'unsigned' },
      { ...f, outcome: 'refused' },
      { ...f, outcome: 'absent', received: f.occurred },
    ])
      await assert.rejects(admin('record', record));
    await admin('record', { ...f, outcome: 'absent' });
    await assert.rejects(admin('record', { ...f, outcome: 'absent' }));
    await assert.rejects(rpc('retire', base));
    let previous = (await admin('read', base)).history[0].id;
    await admin('record', { ...f, previous, outcome: 'refused', witness1: 'Witness A' });
    previous = (await admin('read', base)).history[0].id;
    await permit(previous);
    await assert.rejects(admin('release', { ...base, previous, confirm: 'RELEASE ONE' }));
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const scan = Buffer.from(await pdf.save()).toString('base64');
    const record = {
      ...f,
      previous,
      received: f.occurred,
      outcome: signed ? 'signed' : 'unsigned',
      witness1: 'A',
      witness2: 'B',
      scan,
    };
    await assert.rejects(admin('record', { ...record, scan: 'not_a_scan' }));
    await assert.rejects(admin('record', { ...record, witness2: 'A' }));
    if (signed) await assert.rejects(admin('record', { ...record, scan: undefined }));
    await admin('record', record);
    const data = await admin('read', base);
    assert.equal(data.history.length, 3);
    assert.equal(data.allowed, false);
    assert.equal(data.linked, true);
    previous = data.history[0].id;
    assert.equal((await admin('evidence', { ...base, attempt: previous })).replace(/\s/g, ''), scan);
    await assert.rejects(admin('evidence', { ...base, attempt: randomUUID() }));
    const release = { ...base, previous, confirm: 'RELEASE ONE' };
    for (const act of ['release', 'schedule', 'send']) await assert.rejects(admin(act, release));
    await zero();
    await login(worker);
    await assert.rejects(inbox('open', { copy }));
    await assert.rejects(admin('evidence', { ...base, attempt: previous }));
    await login(hr);
    if (!signed) await db.exec(`delete from telegram_private.accounts where user_id='${worker}'`);
    await permit(previous);
    await assert.rejects(admin('release', { ...base, previous }));
    await admin('release', release);
    await assert.rejects(admin('release', release));
    await assert.rejects(admin('record', { ...record, previous }));
    assert.equal(await scalar('select count(*) from telegram_private.jobs'), signed ? 1 : 0);
    if (signed) {
      assert.equal(await scalar('select telegram_private.deliverable(j) from telegram_private.jobs j'), true);
      await db.exec("update telegram_private.jobs set state='sent'");
      const evidence = await ev('history', { copy });
      assert.equal(evidence.valid, true);
      assert.match(evidence.events.at(-1).payload, /Telegram · sent/);
      assert.equal((await ev('index'))[0].reminder, null);
      await db.exec('update telegram_private.jobs set chat_id=123');
      assert.equal(
        await scalar('select telegram_private.deliverable(j) from telegram_private.jobs j'),
        false,
      );
    }
    await login(outsider);
    assert.deepEqual(await inbox('list'), []);
    await assert.rejects(inbox('open', { copy }));
    await login(worker);
    assert.equal((await inbox('list')).length, 1);
    await assert.rejects(inbox('acknowledge', { copy }));
    const payload = await inbox('open', { copy });
    assert.equal(payload.body, 'Private for Example');
    for (const key of ['scan', 'notes', 'witness1', 'history', 'actor', 'representative', 'place'])
      assert.equal(payload[key], undefined);
    await assert.rejects(inbox('acknowledge', { copy, statement: 'I agree' }));
    const ack = { copy, statement: payload.statement };
    if (signed) await assert.rejects(inbox('acknowledge', ack));
    else {
      const first = await inbox('acknowledge', ack);
      assert.equal(await inbox('acknowledge', ack), first);
    }
    const sample = randomUUID();
    await db.exec(`insert into private.doc_test_targets values('${sample}','${board}','${entity}',now()+interval '1 day');
 insert into telegram_private.jobs(id,kind,category,user_id,chat_id,path,payload) values ('${sample}','test','document_preview','${board}',67890,'/my-documents?sample=${sample}','{"selfTest":true,"employer":"Company A"}');`);
    await assert.rejects(inbox('sample', { sample }));
    await login(board);
    assert.deepEqual(await inbox('sample', { sample }), { employer: 'Company A', sample: true });
    const valid = () =>
      scalar('select telegram_private.deliverable(j) from telegram_private.jobs j where id=$1', [sample]);
    assert.equal(await valid(), true);
    await db.exec(`update telegram_private.jobs set attempts=1 where id='${sample}'`);
    assert.equal(await valid(), false);
    await db.exec(`update telegram_private.jobs set attempts=0,user_id='${worker}' where id='${sample}'`);
    assert.equal(await valid(), false);
    await db.exec(`update telegram_private.jobs set category='other' where id='${sample}'`);
    assert.equal(await valid(), true);
    console.log(
      'PASS service, review locks, no-send gate, no duplicates, never expose scans, private sample and routing',
      signed ? 'signed' : 'unsigned',
    );
  } finally {
    await db.close();
  }
}
