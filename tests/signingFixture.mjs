import { setup, installHandover } from './documentFixture.mjs';
import { readFileSync } from 'node:fs';
export async function fixture() {
  const f = await setup(),
    { db, hr, board, worker, entity, rpc, scalar, confirmEmployer, login } = f;
  const old = await installHandover(db);
  await db.exec(`alter table public.hris_users add column email text;
 create table auth.users(id uuid primary key, email text,email_confirmed_at timestamptz);
 update public.hris_users set email=id::text||'@example.test';
 insert into auth.users select auth_user_id,email,now() from public.hris_users where auth_user_id is not null;`);
  await db.exec(readFileSync('supabase/migrations/20270101050000_correspondence_signatures.sql', 'utf8'));
  await confirmEmployer();
  const batch = await rpc('create', { title: 'Example letter', entity, reviewer: board });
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
