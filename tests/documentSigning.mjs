import assert from 'node:assert/strict';
import { fixture } from './signingFixture.mjs';
import { build } from 'esbuild';
import { PDFDocument } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFile, unlink } from 'node:fs/promises';
const path = new URL('../.documentSigning.cjs', import.meta.url);
await build({
  entryPoints: ['server/documentSigning.ts'],
  outfile: path.pathname,
  platform: 'node',
  bundle: true,
  packages: 'external',
  format: 'cjs',
  plugins: process.env.CHROME_PATH
    ? [
        {
          name: 'local-chrome',
          setup(b) {
            b.onResolve({ filter: /^@sparticuz\/chromium$/ }, () => ({ path: 'local', namespace: 'local' }));
            b.onLoad({ filter: /.*/, namespace: 'local' }, () => ({
              contents: "export default {args:['--no-sandbox','--disable-dev-shm-usage']}",
            }));
          },
        },
      ]
    : [],
});
const { finalPacket, handleAction } = (await import(path.href)).default;
await unlink(path);
const f = await fixture('employment_contract'),
  { sign, prepare, db, login, worker, outsider, hr, board, allow, copy, rev, code, scalar, old, batch } = f;
const deny = async (p) => assert.rejects(p);
try {
  for (const role of ['anon', 'authenticated', 'service_role'])
    for (const name of ['requests', 'codes', 'permits', 'steps', 'notes'])
      assert.equal(
        await scalar("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE')", [
          role,
          'private.doc_sign_' + name,
        ]),
        false,
      );
  for (const fn of ['doc_issue_code(uuid,uuid,text)', 'doc_save_final(uuid,text)'])
    for (const role of ['anon', 'authenticated'])
      assert.equal(await scalar("select has_function_privilege($1,$2,'EXECUTE')", [role, fn]), false);
  await deny(prepare('agreement', []));
  await deny(prepare('agreement', [board, board]));
  await deny(prepare('agreement', [worker]));
  await deny(prepare('receipt', []));
  const first = await prepare();
  assert.match((await sign('read', { request: first })).statement, /voluntarily agree/);
  await sign('cancel', { request: first });
  const request = await prepare('agreement', [board, outsider]),
    args = { request };
  const read = () => sign('read', args);
  await deny(prepare());
  await deny(sign('review', { request, checked: 'yes' }));
  await deny(code(request));
  await deny(f.rpc('archive', { batch }));
  await deny(f.rpc('retire', { batch, copy, rev }));
  await deny(
    old('doc_handover', 'record', {
      batch,
      copy,
      rev,
      occurred: '2025-10-10',
      outcome: 'absent',
      place: 'A',
      representative: 'H',
      notes: 'B',
    }),
  );
  await login(board);
  await sign('review', { request, checked: 'yes' });
  await login(hr);
  const activate = () => sign('activate', { request, confirm: 'ISSUE ONE' });
  await deny(activate());
  await login(worker);
  assert.deepEqual(await sign('inbox'), []);
  await deny(read());
  await deny(sign('challenge', args));
  await login(hr);
  await allow(request);
  await activate();
  await deny(activate());
  await deny(sign('cancel', args));
  await login(outsider);
  await deny(read());
  await login(worker);
  const review = await read();
  const signed = {
    request,
    consent: 'yes',
    typed: 'Example',
    fingerprint: review.fingerprint,
    statement: review.statement,
    code: '782046',
    ink: [
      [
        [10, 10],
        [90, 80],
        [114, 10],
      ],
    ],
  };
  await deny(sign('packet', args));
  await sign('question', { request, message: 'Please explain.' });
  await deny(code(request));
  await deny(sign('sign', signed));
  await login(hr);
  await sign('answer', { request, message: 'Here is the context.' });
  await login(worker);
  assert.equal((await read()).notes.length, 2);
  await code(request);
  await deny(code(request));
  for (const fields of [
    { consent: 'no' },
    { statement: 'yes' },
    { fingerprint: 'changed' },
    { typed: 'Other' },
    {
      ink: [
        [
          [1, 2],
          [900, 0],
        ],
      ],
    },
  ])
    await deny(sign('sign', { ...signed, ...fields }));
  for (let i = 0; i < 5; i++) assert.equal(await sign('sign', { ...signed, code: '000000' }), false);
  assert.equal(await sign('sign', signed), false);
  await db.exec("update private.doc_sign_codes set issued=now()-interval '2 minutes'");
  await code(request);
  await db.exec("update private.doc_sign_codes set issued=now()-interval '11 minutes'");
  assert.equal(await sign('sign', signed), false);
  await code(request);
  await db.exec('update auth.users set email_confirmed_at=null');
  assert.equal(await sign('sign', signed), false);
  await db.exec('update auth.users set email_confirmed_at=now()');
  assert.equal(await sign('sign', signed), true);
  await deny(sign('sign', signed));
  await login(outsider);
  await deny(read());
  await deny(code(request, outsider));
  for (const actor of [board, outsider]) {
    await login(actor);
    const current = await read();
    assert.equal(current.canAct, true);
    assert.equal(await sign('challenge', args), actor);
    await code(request, actor);
    await sign('sign', { ...signed, typed: current.signer, statement: current.statement });
  }
  assert.equal((await read()).state, 'Complete');
  await login(worker);
  const packet = await sign('packet', args);
  assert.equal(packet.steps.length, 3);
  const render = (d) => finalPacket(d, process.env.CHROME_PATH);
  const pdf = await render(packet);
  const text = execFileSync('pdftotext', ['-', '-'], { input: pdf, encoding: 'utf8' });
  for (const key of ['Example', 'Director', 'Other reviewer', 'AGREEMENT', '(A) (A)'])
    assert.ok(text.includes(key), key);
  const receiptPdf = await render({
    ...packet,
    mode: 'receipt',
    otp_required: false,
    steps: [
      { name: 'Example', signed: packet.steps[0].signed, position: 1, statement: 'I confirm receipt only.' },
    ],
  });
  const receiptText = execFileSync('pdftotext', ['-', '-'], { input: receiptPdf, encoding: 'utf8' });
  assert.match(receiptText, /Receipt confirmed in HRIS/);
  assert.doesNotMatch(receiptText, /Email verified|ELECTRONIC SIGNATURES/);
  const src = await PDFDocument.create();
  src.addPage();
  src.addPage();
  const combined = await render({
    ...packet,
    pdf: Buffer.from(await src.save()).toString('base64'),
    body: null,
  });
  assert.ok((await PDFDocument.load(combined)).getPageCount() >= 3);
  await scalar('select public.doc_save_final($1,$2)', [request, Buffer.from(pdf).toString('base64')]);
  await scalar('select public.doc_save_final($1,$2)', [request, Buffer.from(combined).toString('base64')]);
  assert.deepEqual(Buffer.from((await sign('packet', args)).final, 'base64'), Buffer.from(pdf));
  assert.equal(await scalar('select count(*) from telegram_private.jobs'), 0);
  console.log(
    'PASS ordered signing, authority, release lock, review, question, OTP expiry, retry limit, identity, signed text and PDF, immutable archive',
  );
} finally {
  await db.close();
}
const g = await fixture('separation', true);
try {
  const request = await g.prepare('receipt', []);
  await g.login(g.board);
  await g.sign('review', { request, checked: 'yes' });
  await g.login(g.hr);
  await g.allow(request);
  await g.sign('activate', { request, confirm: 'ISSUE ONE' });
  await g.login(g.worker);
  await g.sign('read', { request });
  const caller = { rpc: async (_, p) => ({ data: await g.sign(p.action, p.args) }) };
  const admin = {
    rpc: async (_, p) => ({
      data: await g.scalar('select public.doc_issue_code($1,$2,$3)', Object.values(p)),
    }),
  };
  process.env.RESEND_API_KEY = 'fixture';
  process.env.APPROVAL_EMAIL_FROM = 'hr@example.test';
  const sent = [];
  const mock = async (url, req) => {
    sent.push(JSON.parse(req.body));
    return { ok: true };
  };
  assert.equal(
    await handleAction('document-code', request, { rpc: () => ({ error: true }) }, admin, mock),
    403,
  );
  assert.equal(sent.length, 0);
  assert.equal(await handleAction('document-code', request, caller, admin, mock), 200);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, [g.worker + '@example.test']);
  assert.match(sent[0].text, /\d{6}/);
  assert.doesNotMatch(sent[0].text, /Example letter/);
  await g.sign('decline', { request, message: 'No' });
  await assert.rejects(g.sign('challenge', { request }));
  await assert.rejects(g.sign('packet', { request }));
  assert.equal((await g.sign('read', { request })).state, 'Declined');
  console.log('PASS isolated email transport, receipt mode and decline without signature');
} finally {
  await g.db.close();
}
