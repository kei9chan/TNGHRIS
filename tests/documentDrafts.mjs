import { evidenceFixture } from './evidenceFixture.mjs';
import { setup, installHandover } from './documentFixture.mjs';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { readFileSync } from 'node:fs';
const { db, board, hr, worker, outsider, scalar, login, confirmEmployer, rpc, entity, a, b } = await setup();
try {
  await installHandover(db);
  await db.exec(
    'alter table public.hris_users add column email text;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz)',
  );
  await db.exec(readFileSync('supabase/migrations/20270101050000_correspondence_signatures.sql', 'utf8'));
  await evidenceFixture({ db, worker, scalar });
  await db.exec(readFileSync('supabase/migrations/20270101070000_document_verification_policy.sql', 'utf8'));
  const snapshot = () =>
    scalar(
      'select jsonb_build_array((select jsonb_agg(h order by id) from public.hris_users h),(select jsonb_agg(p) from public.payroll_pay_packages p))',
    );
  const before = await snapshot();
  for (const name of [
    'doc_templates',
    'doc_batches',
    'doc_copies',
    'doc_people',
    'doc_staff',
    'doc_checks',
  ]) {
    for (const role of ['anon', 'authenticated', 'service_role'])
      assert.equal(
        await scalar("select has_table_privilege($1,$2,'select,update,insert,delete')", [
          role,
          'private.' + name,
        ]),
        false,
      );
  }
  assert.equal(
    await scalar("select has_function_privilege('anon','public.document_center(text,jsonb)','execute')"),
    false,
  );
  await db.exec('set role authenticated');
  await login(worker);
  await assert.rejects(rpc('list'), /insufficient/);
  await login(hr);
  const title = 'Sample letter';
  const other = (await rpc('list')).companies.find((x) => x.id !== entity).id;
  await assert.rejects(
    rpc('create', { document_type: 'separation', title, entity, reviewer: hr }),
    /different authorized/,
  );
  await assert.rejects(rpc('create', { document_type: 'separation', title, entity, reviewer: worker }));
  await assert.rejects(rpc('template', { title, entity, body: '{{pay}}' }));
  const body = 'Dear {{name}} / {{number}} / {{employer}}';
  const template = await rpc('template', { entity, title, body });
  const foreign = await rpc('template', { entity: other, title, body });
  const batch = await rpc('create', { document_type: 'separation', title, entity, reviewer: board });
  const detail = () => rpc('detail', { batch });
  const { people } = await detail();
  assert.equal(people.length, 37);
  const entry = (p) => ({
    batch,
    person: p.id,
    name: p.name,
    number: p.number,
    employer: p.employer,
    rev: p.rev,
  });
  const draft = { ...entry(people.find((p) => p.id === worker)), template };
  for (const override of [
    { name: 'Different' },
    { number: 'S002' },
    { employer: 'Other company' },
    { rev: 9999 },
    { person: board },
    { person: hr },
    { template: foreign },
    { pdf: 'wrong' },
    { person: await scalar('select gen_random_uuid()') },
  ]) {
    await assert.rejects(rpc('add', { ...draft, ...override }));
  }
  const copy = await rpc('add', draft);
  await assert.rejects(rpc('add', draft), /Duplicate/);
  const preview = () => rpc('preview', { batch, copy });
  assert.equal((await preview()).body, 'Dear Example / S001 / Company A');
  assert.equal((await preview()).token, null);
  for (const action of ['send', 'release', 'schedule', 'notify', 'publish', 'sign', 'review'])
    await assert.rejects(rpc(action, { batch, copy }));
  await login(worker);
  for (const action of ['list', 'detail', 'preview', 'review', 'add', 'retire', 'archive'])
    await assert.rejects(rpc(action, { batch, copy }), /insufficient/);
  await login(outsider);
  assert.equal((await rpc('list')).batches.length, 0);
  await assert.rejects(preview(), /insufficient/);
  await login(board);
  assert.equal((await detail()).people.length, 0);
  assert.equal((await preview()).item.status, 'Confirm employer');
  assert.equal((await preview()).token, null);
  await assert.rejects(rpc('retire', { batch, copy }));
  await assert.rejects(rpc('archive', { batch }));
  await login(hr);
  await confirmEmployer();
  await login(board);
  let v = await preview();
  const review = (token, rev = v.item.rev, checked = true) =>
    rpc('review', { batch, copy, token, rev, checked });
  assert(v.token);
  await assert.rejects(review(v.token, 0));
  await assert.rejects(review(v.token, v.item.rev, false));
  const next = await preview();
  await assert.rejects(review(v.token));
  await review(next.token);
  await assert.rejects(review(next.token));
  assert.equal((await detail()).copies[0].status, 'Reviewed');
  await login(hr);
  const rest = people.filter((p) => p.id !== worker);
  let doc = await PDFDocument.create();
  doc.addPage();
  const pdf = Buffer.from(await doc.save()).toString('base64');
  await assert.rejects(
    rpc('add', { ...entry(rest[0]), filename: rest[0].number + '.pdf', pdf: 'Zm9v' }),
    /complete PDF/,
  );
  await assert.rejects(
    rpc('add', { ...entry(rest[0]), filename: rest[0].number + '.pdf', pdf: 'A'.repeat(6990512) }),
    /5 MB/,
  );
  await assert.rejects(rpc('add', { ...entry(rest[0]), filename: 'wrong.pdf', pdf }), /Filename/);
  const pdfId = await rpc('add', { ...entry(rest[0]), filename: rest[0].number + '.pdf', pdf });
  await assert.rejects(
    rpc('add', { ...entry(rest[1]), filename: rest[1].number + '.pdf', pdf }),
    /Duplicate/,
  );
  assert.equal((await rpc('preview', { batch, copy: pdfId })).pdf.replace(/\s/g, ''), pdf);
  for (const p of rest.slice(1)) await rpc('add', { ...entry(p), template });
  const full = await detail();
  assert.equal(full.copies.length, 37);
  assert(full.copies.every((x) => !x.body && typeof x.pdf === 'boolean'));
  await db.exec('reset role');
  assert.deepEqual(await snapshot(), before);
  await db.exec(`update public.hris_users set business_unit_id='${b}' where id='${worker}'`);
  assert.equal((await preview()).item.status, 'Mismatch');
  await db.exec(`update public.hris_users set business_unit_id='${a}' where id='${worker}'`);
  assert.equal((await preview()).item.status, 'Needs review');
  await login(board);
  v = await preview();
  await db.exec(
    `update public.hris_users set business_unit_id='${b}' where id='${worker}';update public.hris_users set business_unit_id='${a}' where id='${worker}'`,
  );
  await assert.rejects(review(v.token, (await detail()).copies.find((x) => x.id === copy).rev));
  await db.exec("update public.hris_users set employee_id='S001' where employee_id='S002'");
  assert.equal((await preview()).item.status, 'Mismatch');
  await login(hr);
  await rpc('retire', { batch, copy });
  await assert.rejects(preview());
  await rpc('archive', { batch });
  await assert.rejects(rpc('preview', { batch, copy: pdfId }), /archived/);
  await assert.rejects(rpc('add', draft), /archived/);
  await db.exec('update public.resources set is_active=false');
  await assert.rejects(rpc('list'));
  await db.exec('update public.resources set is_active=true');
  const more = await rpc('create', { document_type: 'separation', title, entity, reviewer: board });
  await db.exec("update public.hris_users set employee_id=null where employee_id='S003'");
  const missing = (await rpc('detail', { batch: more })).people.find((x) => x.name === 'Sample 3');
  assert.equal(missing.unique_number, false);
  await assert.rejects(rpc('add', { ...entry(missing), batch: more, template }), /mismatch/);
  await db.exec("update public.user_roles set scope_type='DIRECT_REPORTS'");
  await assert.rejects(rpc('list'));
  for (const path of [
    'modules/documents/DocumentCenter.tsx',
    'modules/documents/service.ts',
    'supabase/migrations/20270101030000_document_drafts.sql',
  ]) {
    assert.doesNotMatch(
      readFileSync(path, 'utf8'),
      /telegram|fetch\(|functions\.invoke|http_post|pg_notify|cron\.|outbox|notification_queue|localStorage|sessionStorage/i,
    );
  }
  console.log(
    'PASS 37 recipients, access boundaries, stale reviews, duplicates, PDF roundtrip, archive, no delivery, unchanged employee and payroll fixtures',
  );
} finally {
  await db.close();
}
