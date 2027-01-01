import { setup, installHandover } from './documentFixture.mjs';
import { readFileSync } from 'node:fs';
import { evidenceFixture } from './evidenceFixture.mjs';
export async function signingSetup() {
  const f = await setup(),
    { db } = f;
  const old = await installHandover(db);
  await db.exec(`alter table public.hris_users add column email text;
 create table auth.users(id uuid primary key, email text,email_confirmed_at timestamptz);
 update public.hris_users set email=id::text||'@example.test';
 insert into auth.users select auth_user_id,email,now() from public.hris_users where auth_user_id is not null;`);
  await db.exec(readFileSync('supabase/migrations/20270101050000_correspondence_signatures.sql', 'utf8'));
  const evidence = await evidenceFixture(f);
  await db.exec(readFileSync('supabase/migrations/20270101070000_document_verification_policy.sql', 'utf8'));
  return { ...f, old, ...evidence };
}
export async function fixture(document_type, extra_otp = false) {
  const f = await signingSetup();
  await f.confirmEmployer();
  return reviewedCopy(f, document_type, extra_otp);
}
export async function reviewedCopy(f, document_type, extra_otp = false) {
  const { db, hr, board, worker, entity, rpc, scalar, login, old } = f;
  await login(hr);
  const batch = await rpc('create', {
    title: 'Example letter',
    document_type,
    extra_otp,
    entity,
    reviewer: board,
  });
  const p = (await rpc('detail', { batch })).people.find((x) => x.id === worker);
  const template = await rpc('template', { title: 'Example', entity, body: 'Sample for {{name}} (A) (A)' });
  const copy = await rpc('add', {
    batch,
    person: worker,
    number: p.number,
    name: p.name,
    employer: p.employer,
    rev: p.rev,
    template,
  });
  await login(board);
  const view = await rpc('preview', { batch, copy });
  await rpc('review', { batch, copy, rev: p.rev, token: view.token, checked: true });
  await login(hr);
  const sign = (action, args = {}) =>
    scalar('select public.doc_signing($1,$2)', [action, JSON.stringify(args)]);
  const code = (request, user = worker) =>
    scalar("select public.doc_issue_code($1,$2,'782046')", [request, user]);
  const prepare = (mode = 'agreement', counters = [board]) =>
    sign('prepare', { copy, rev: p.rev, mode, counters });
  const allow = (request) =>
    db.query("insert into private.doc_sign_permits values($1,now()+interval '1 hour')", [request]);
  return { ...f, old, batch, copy, rev: p.rev, sign, prepare, code, allow };
}
