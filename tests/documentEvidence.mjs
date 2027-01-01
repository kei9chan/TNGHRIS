import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { unlink } from 'node:fs/promises';
import JSZip from 'jszip';
import { fixture } from './signingFixture.mjs';
import { evidenceFixture } from './evidenceFixture.mjs';
import { PDFDocument } from 'pdf-lib';
const target = new URL('../.test-evidence.cjs', import.meta.url);
await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: "export * from './modules/documents/evidenceArchive';export * from './server/documentSigning';",
  },
  outfile: target.pathname,
  bundle: true,
  packages: 'external',
  platform: 'node',
  format: 'cjs',
  plugins: [
    {
      name: 'mockChrome',
      setup(b) {
        b.onResolve({ filter: /^@sparticuz\/chromium$/ }, () => ({ path: 'mock', namespace: 'mock' }));
        b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export default {}' }));
      },
    },
  ],
});
const { evidenceArchive, handleAction } = (await import(target.href)).default;
await unlink(target);
const src = await PDFDocument.create();
src.addPage();
const pdf = Buffer.from(await src.save()).toString('base64');
const f = await fixture(),
  { db, hr, board, worker, outsider, login, old, copy, rev, batch, scalar } = f;
const { ev, sample, exit } = await evidenceFixture(f);
try {
  const index = async () => (await ev('index'))[0],
    details = () => ev('history', { copy }),
    file = () => ev('file', { person: worker });
  assert.equal((await details()).valid, true);
  assert.deepEqual(await file(), []);
  assert.equal((await index()).reminder, null);
  for (const role of ['anon', 'authenticated', 'service_role'])
    for (const table of ['doc_events', 'doc_exit_permits', 'doc_code_samples'])
      assert.equal(
        await scalar("select has_table_privilege($1,$2,'SELECT,UPDATE,DELETE,INSERT')", [
          role,
          'private.' + table,
        ]),
        false,
      );
  for (const role of ['anon', 'authenticated'])
    assert.equal(
      await scalar(
        "select has_function_privilege($1,'public.document_sample_issue(uuid,uuid,text)','execute')",
        [role],
      ),
      false,
    );
  for (const cmd of [
    'truncate private.doc_events',
    'delete from private.doc_events',
    "update private.doc_events set digest='x'",
  ])
    await assert.rejects(db.exec(cmd));
  await login(outsider);
  assert.deepEqual(await ev('index'), []);
  await assert.rejects(details());
  await assert.rejects(ev('part', { copy, key: 'original' }));
  await login(worker);
  await assert.rejects(details());
  await assert.rejects(file());
  await assert.rejects(ev('export', { copy }));
  await login(hr);
  await assert.rejects(ev('send', { copy }));
  await assert.rejects(ev('schedule', { copy }));
  const row = {
    copy,
    batch,
    rev,
    occurred: '2026-01-02T10:00:00+08',
    place: 'Meeting room',
    representative: 'Witness',
    notes: 'Private note',
  };
  const hand = (action, params) => old('doc_handover', action, { ...row, ...params });
  await hand('record', { outcome: 'absent' });
  assert.equal((await file()).length, 1);
  const prior = (await hand('read')).history[0].id;
  await hand('record', {
    outcome: 'unsigned',
    witness1: 'Sample',
    received: row.occurred,
    scan: pdf,
    previous: prior,
  });
  const last = (await hand('read')).history[0].id;
  assert.equal((await index()).reminder, null);
  await db.query("insert into private.doc_permits values($1,now()+interval '1 hour')", [last]);
  await hand('release', { previous: last, confirm: 'RELEASE ONE' });
  assert.equal((await index()).reminder, 'Receipt requested');
  await login(worker);
  const current = await old('my_private_documents', 'open', { copy });
  await old('my_private_documents', 'acknowledge', { copy, statement: current.statement });
  await login(hr);
  assert.equal((await index()).reminder, null);
  const packet = await ev('export', { copy });
  assert.equal(packet.valid, true);
  const zip = await JSZip.loadAsync(await evidenceArchive(copy, packet, (p) => ev('part', p)));
  assert.equal(await zip.file('original.txt').async('string'), 'Sample for Example (A) (A)');
  assert.equal(await zip.file('service-2.pdf').async('base64'), pdf);
  assert.match(await zip.file('Read-me.txt').async('string'), /Private note/);
  assert.ok(zip.file('SHA256SUMS.txt'));
  await assert.rejects(evidenceArchive(copy, packet, async () => btoa('altered')));
  await assert.rejects(
    evidenceArchive(copy, { ...packet, events: packet.events.slice(1) }, (p) => ev('part', p)),
  );
  await assert.rejects(
    evidenceArchive(copy, { ...packet, snapshot: packet.snapshot + ' ' }, (p) => ev('part', p)),
  );
  const token = 'a'.repeat(64);
  await db.query(
    "insert into offboarding_access.grants values(gen_random_uuid(),$1,encode(sha256(convert_to($2,'UTF8')),'hex'),now()+interval '1 day',null)",
    [worker, token],
  );
  await assert.rejects(exit(token, copy));
  await db.query("update public.hris_users set status='Inactive' where id=$1", [worker]);
  assert.deepEqual(await exit(token), []);
  await assert.rejects(exit(token, copy));
  await db.query(
    "insert into private.doc_exit_permits select $1,checklist_id,token_hash,now()+interval '1 hour',null from offboarding_access.grants",
    [copy],
  );
  assert.equal((await exit(token)).length, 1);
  assert.deepEqual(await exit(token, copy), { body: 'Sample for Example (A) (A)', pdf: null });
  await assert.rejects(exit(token, randomUUID()));
  await assert.rejects(exit('b'.repeat(64), copy));
  await db.exec("set test.completed='yes'");
  await assert.rejects(exit(token, copy));
  await db.exec("set test.completed='no'");
  await db.exec("update private.doc_exit_permits set expires=now()-interval '1 hour'");
  await assert.rejects(exit(token, copy));
  await db.exec(
    "update private.doc_exit_permits set expires=now()+interval '1 hour'; update offboarding_access.grants set revoked_at=now()",
  );
  await assert.rejects(exit(token, copy));
  assert.equal((await details()).valid, true);
  await db.query("update private.doc_copies set body='altered' where id=$1", [copy]);
  assert.equal((await details()).valid, false);
  await db.query("select private.doc_log($1,'New entry after simulated change',$2)", [copy, hr]);
  assert.equal((await details()).valid, false);
  await assert.rejects(ev('export', { copy }));
  await assert.rejects(ev('part', { copy, key: 'original' }));
  assert.equal(await scalar('select count(*) from telegram_private.jobs'), 0);
  console.log(
    'PASS evidence privacy, 201 links, attachment and event verification, download scope, expiry, revocation, previews and no messages',
  );
  const id = await scalar(
    "insert into private.doc_code_samples(viewer,identity_id,address,expires) select id,auth_user_id,email,now()+interval '1 day' from public.hris_users where id=$1 returning id",
    [hr],
  );
  await login(board);
  assert.equal(await sample('read'), null);
  await assert.rejects(sample('authorize', { id }));
  await login(hr);
  process.env.RESEND_API_KEY = 'fake';
  process.env.APPROVAL_EMAIL_FROM = 'sender@example.test';
  const caller = {
    rpc: async (n, { action, args }) => {
      assert.equal(n, 'document_sample');
      try {
        return { data: await sample(action, args) };
      } catch {
        return { error: true };
      }
    },
  };
  const admin = {
    rpc: async (n, p) => {
      assert.ok(['document_sample_issue', 'document_sample_delivery'].includes(n));
      return { data: await scalar('select public.' + n + '($1,$2,$3)', Object.values(p)) };
    },
  };
  const mail = [];
  const send = async (url, options) => {
    mail.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ id: 'simulated' }) };
  };
  for (const status of [200, 403])
    assert.equal(await handleAction('document-sample', id, caller, admin, send), status);
  assert.equal(mail.length, 1);
  assert.deepEqual(mail[0].to, [hr + '@example.test']);
  assert.match(mail[0].subject, /TEST ONLY/);
  const code = mail[0].text.match(/[0-9]{6}/)[0];
  assert.equal(await sample('verify', { id, code: '000000' }), false);
  assert.equal(await sample('verify', { id, code }), true);
  await assert.rejects(sample('verify', { id, code }));
  assert.equal(await scalar('select count(*) from private.doc_sign_codes'), 0);
  assert.equal(await scalar('select count(*) from private.doc_sign_requests'), 0);
  console.log(
    'PASS one isolated test email to verified staff, no duplicate, no signing challenge, no code reuse',
  );
} finally {
  await db.close();
}
const g = await fixture();
try {
  const { ev } = await evidenceFixture(g);
  const request = await g.prepare(),
    args = { request };
  const status = async () => (await ev('index'))[0].reminder;
  await g.login(g.board);
  await g.sign('review', { request, checked: 'yes' });
  assert.equal(await status(), null);
  await g.login(g.hr);
  await g.allow(request);
  await g.sign('activate', { request, confirm: 'ISSUE ONE' });
  assert.equal(await status(), 'Signature requested');
  await g.login(g.worker);
  const r = await g.sign('read', args);
  await g.sign('question', { request, message: 'Why?' });
  await g.login(g.hr);
  assert.equal(await status(), null);
  await g.sign('answer', { request, message: 'Example.' });
  await g.login(g.worker);
  await g.code(request);
  await g.sign('sign', {
    request,
    consent: 'yes',
    typed: r.signer,
    fingerprint: r.fingerprint,
    statement: r.statement,
    code: '782046',
  });
  await g.login(g.board);
  assert.equal(await status(), 'Countersignature requested');
  const b = await g.sign('read', args);
  await g.code(request, g.board);
  await g.sign('sign', {
    request,
    consent: 'yes',
    typed: b.signer,
    fingerprint: b.fingerprint,
    statement: b.statement,
    code: '782046',
  });
  await g.scalar('select public.doc_save_final($1,$2)', [request, pdf]);
  assert.equal(await status(), null);
  const packet = await ev('export', { copy: g.copy });
  assert.equal(packet.valid, true);
  const zip = await JSZip.loadAsync(await evidenceArchive(g.copy, packet, (p) => ev('part', p)));
  assert.equal(await zip.file('signed.pdf').async('base64'), pdf);
  assert.equal(await g.scalar('select count(*) from telegram_private.jobs'), 0);
  assert.equal((await ev('file', { person: g.worker })).length, 1);
  console.log('PASS question hold, countersigner, completed PDF, signed file register, no reminders queued');
} finally {
  await g.db.close();
}
