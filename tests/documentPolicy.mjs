import { signingSetup, reviewedCopy } from './signingFixture.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const f = await signingSetup();
const protectedRun = process.env.TEST_PROTECTED_CONTRACTS === '1';
const { db, scalar, ev, hr, worker, outsider, board, rpc, entity, login } = f;
try {
  await f.confirmEmployer();
  if (protectedRun) {
    await db.exec(readFileSync('supabase/migrations/20270101193000_contract_protection.sql','utf8'));
    await db.query("insert into private.employer_authorities(entity,person,mandate,starts,ends,evidence,actor) values($1,$2,'Employment contracts and addenda',current_date-1,current_date+2,'Test only',$3)",[entity,board,hr]);
    f.rpc = (action, args) => rpc(action, action === 'review' ? {
      ...args, terms: {position:'Example role',basic:'22000',basis:'monthly',effective:'2027-01-01',annexes:'None',verified:true}
    } : args);
  }
  const groups = {
    agreement: [
      'employment_contract',
      'renewal',
      'salary_addendum',
      'promotion_addendum',
      'nda',
      'loan',
      'settlement',
      'quitclaim',
      'other_agreement',
    ],
    receipt: ['separation', 'nte', 'handbook', 'memo'],
    view: ['payslip', 'coe'],
  };
  const rules = (await rpc('list')).policies;
  for (const [mode, types] of Object.entries(groups))
    assert.deepEqual(
      rules.filter((r) => r.mode === mode).map((r) => r.id),
      types,
    );
  assert.equal(rules.length, 15);
  for (const role of ['anon', 'authenticated', 'service_role'])
    assert.equal(
      await scalar("select has_table_privilege($1,'private.doc_policy','SELECT,INSERT,UPDATE,DELETE')", [
        role,
      ]),
      false,
    );
  for (const args of [
    {},
    { document_type: 'unknown' },
    { document_type: 'coe', extra_otp: true },
    { document_type: 'nda', extra_otp: true },
  ])
    await assert.rejects(
      rpc('create', { title: 'Example', reviewer: board, entity, ...args }),
      /document type/,
    );
  for (const { id, mode, extra = false } of [...rules, { id: 'separation', mode: 'receipt', extra: true }]) {
    const otp = mode === 'agreement' || extra;
    const { sign, code, allow, copy, prepare, rev, batch } = await reviewedCopy(f, id, extra);
    const b = (await rpc('list')).batches.find((b) => b.id === batch);
    assert.equal(b.otp_required, otp);
    assert.equal(b.mode, mode);
    const counters = mode === 'agreement' ? [board] : [];
    await assert.rejects(prepare(mode === 'receipt' ? 'view' : 'receipt', []));
    await assert.rejects(prepare(mode, mode === 'agreement' ? [] : [board]));
    await assert.rejects(sign('prepare', { copy, rev, mode, counters, otp_required: !otp }));
    await db.query('update auth.users set email_confirmed_at=null where id=$1', [worker]);
    if (otp) {
      await assert.rejects(prepare(mode, counters), /verified email/);
      await db.exec('update auth.users set email_confirmed_at=now()');
    }
    const request = await prepare(mode, counters);
    const a = { request };
    await login(board);
    await sign('review', { request, checked: 'yes' });
    await login(hr);
    const activate = () => sign('activate', { request, confirm: 'ISSUE ONE' });
    await assert.rejects(activate(), /locked/);
    await login(worker);
    assert.ok(!(await sign('inbox')).some((x) => x.id === request));
    await assert.rejects(sign('read', a));
    await assert.rejects(code(request));
    await login(hr);
    await allow(request); // In-memory fixture only
    await activate();
    await assert.rejects(activate());
    const status = async () => (await ev('index')).find((x) => x.id === copy);
    assert.equal(
      (await status()).reminder,
      otp ? 'Signature requested' : mode === 'receipt' ? 'Receipt requested' : null,
    );
    await login(outsider);
    await assert.rejects(sign('read', a));
    await login(worker);
    await assert.rejects(sign('challenge', a));
    const item = await sign('read', a);
    assert.equal(item.canAct, mode !== 'view');
    assert.equal(item.otp_required, otp);
    assert.equal(item.category, rules.find((r) => r.id === id).label);
    const confirm = { request, statement: item.statement, fingerprint: item.fingerprint };
    const signature = { ...confirm, typed: item.signer, consent: 'yes', code: '782046' };
    if (otp) {
      await assert.rejects(sign('acknowledge', confirm));
      assert.equal(await sign('sign', signature), false);
      await sign('challenge', a);
      await code(request);
      assert.equal(await sign('sign', signature), true);
      await assert.rejects(sign('sign', signature));
      if (mode === 'agreement') {
        await login(board);
        const next = await sign('read', a);
        assert.equal(next.canAct, true);
        await assert.rejects(sign('acknowledge', { ...confirm, statement: next.statement }));
        await code(request, board);
        assert.equal(
          await sign('sign', { ...signature, statement: next.statement, typed: next.signer }),
          true,
        );
      }
    } else {
      await assert.rejects(sign('challenge', a));
      await assert.rejects(code(request));
      await assert.rejects(sign('sign', signature));
      if (mode === 'view') {
        assert.equal(item.state, 'Available');
        await assert.rejects(sign('acknowledge', confirm));
        await assert.rejects(sign('packet', a));
        await assert.rejects(sign('decline', { request, message: 'No' }));
      } else {
        await assert.rejects(sign('acknowledge', { ...confirm, statement: 'I agree' }));
        await assert.rejects(sign('acknowledge', { ...confirm, fingerprint: 'wrong' }));
        assert.equal(await sign('acknowledge', confirm), true);
        await assert.rejects(sign('acknowledge', confirm));
        const result = await sign('read', a);
        assert.ok(result.steps[0].acknowledged);
        assert.equal(result.steps[0].signed, null);
        assert.equal(result.signedByMe, false);
        const packet = await sign('packet', a);
        assert.equal(packet.otp_required, false);
        assert.equal(packet.steps[0].name, item.signer);
      }
    }
    await login(hr);
    const evidence = await ev('history', { copy });
    assert.equal(evidence.valid, true);
    if (!otp) assert.doesNotMatch(JSON.stringify(evidence.events), /Signed with email verification/);
    assert.equal((await status()).reminder, null);
    assert.equal((await status()).state, mode === 'view' ? 'Available' : 'Complete');
    for (const action of ['send', 'schedule', 'remind']) await assert.rejects(ev(action, { copy }));
    await db.exec('delete from private.doc_sign_codes;update auth.users set email_confirmed_at=now()');
    console.log('PASS', id, otp ? 'OTP' : mode);
  }
  for (const [type, extra] of [
    ['employment_contract', false],
    ['separation', true],
    ['coe', false],
  ]) {
    const { copy, rev, batch, old, prepare } = await reviewedCopy(f, type, extra);
    const admin = (action, args) => old('doc_handover', action, { copy, batch, rev, ...args });
    const occurred = '2025-01-01T10:00:00+08:00';
    const record = () => admin('record', {
      outcome: 'unsigned',
      occurred,
      received: occurred,
      place: 'Room',
      representative: 'HR',
      notes: 'Test',
      witness1: 'Witness',
    });
    if (protectedRun && type === 'employment_contract') {
      await assert.rejects(record(), /electronic signing/);
      continue;
    }
    await record();
    const previous = (await admin('read')).history[0].id;
    await db.query("insert into private.doc_permits values($1,now()+interval '1 hour')", [previous]);
    const release = () => admin('release', { previous, confirm: 'RELEASE ONE' });
    if (type === 'coe') {
      await release();
      await login(worker);
      const { statement } = await old('my_private_documents', 'open', { copy });
      await assert.rejects(old('my_private_documents', 'acknowledge', { copy, statement }));
    } else await assert.rejects(release(), /locked/);
    await login(hr);
    await assert.rejects(prepare());
  }
  assert.equal(await scalar('select count(*) from telegram_private.jobs'), 0);
  console.log('PASS unsigned handover restrictions, no notifications or scheduling');
} finally {
  await db.close();
}
