import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const [board, hr, worker, a, b, site, missing] = Array.from({ length: 7 }, () => randomUUID());
const scalar = async (q, args = []) => Object.values((await db.query(q, args)).rows[0])[0];
const call = (action = 'read', args = {}) =>
  scalar('select public.employer_registry($1,$2)', [action, JSON.stringify(args)]);
const login = (id) => db.exec(`set app.viewer='${id}'`);
const person = (d) => d.people.find((x) => x.id === worker);
const evidence = 'Fixture record 01';
try {
  await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema employee_lifecycle;create table employee_lifecycle.locations(employee uuid,location text);create schema private;create schema auth;
 create function auth.uid() returns uuid language sql as $$select current_setting('app.viewer')::uuid$$;
 create function public.current_hris_user_id() returns uuid language sql as $$select auth.uid()$$;
 create function public.file_review_access() returns boolean language sql as $$select auth.uid() in ('${board}','${hr}')$$;
 create table public.hris_users(id uuid primary key,auth_user_id uuid,registration_status text,full_name text,employee_id text,status text default 'Active',business_unit_id uuid,department_id uuid,is_duplicate boolean default false);
 create table public.user_roles(user_id uuid,role_id text,is_active boolean default true,scope_type text default 'GLOBAL');
 create table public.roles(id text,is_active boolean default true);
 create table public.business_units(id uuid,name text);
 create table public.departments(id uuid,name text,business_unit_id uuid);
 create table public.sites(id uuid,name text,business_unit_id uuid);
 create table public.payroll_access_scopes(id uuid,business_unit_id uuid);
 create table public.payroll_pay_packages(employee_id uuid,scope_id uuid,status text,approval_state text,stream text,effective_from date);
 create table private.rsvp_unit_employers(unit uuid,employer text);
 create function private.rsvp_employer(uid uuid,home_unit uuid) returns table(employer text,employer_source text)
 language sql as $$select m.employer,'review' from private.rsvp_unit_employers m where unit=home_unit$$;
 insert into public.business_units values ('${a}','Park'),('${b}','Beach'),('${missing}','New');
 insert into private.rsvp_unit_employers values ('${a}','Company A'),('${b}','Company B');
 insert into public.sites values ('${site}','Site A','${a}');
 insert into public.roles(id) values ('Board of Director'),('HR Manager');
 insert into public.user_roles(user_id,role_id) values ('${board}','Board of Director'),('${hr}','HR Manager');
 insert into public.hris_users(id,auth_user_id,full_name,business_unit_id) values
 ('${worker}','${worker}','Example','${a}'),('${board}','${board}','Director','${a}'),('${hr}','${hr}','Manager','${b}');
 insert into public.payroll_access_scopes values ('${a}','${a}');
 insert into public.payroll_pay_packages values ('${worker}','${a}','approved','approved','employee_payroll','2020-01-01');
 `);
  await db.exec(readFileSync('supabase/migrations/20270101020000_employer_registry.sql', 'utf8'));
  await login(worker);
  await assert.rejects(call(), /insufficient_privilege|insufficient privilege/i);
  assert.equal(
    await scalar("select has_table_privilege('authenticated','private.employer_history','update')"),
    false,
  );
  assert.equal(
    await scalar("select has_function_privilege('anon','public.employer_registry(text,jsonb)','execute')"),
    false,
  );
  await login(hr);
  const d = await call(),
    w = person(d);
  assert.equal(w.state, 'Payroll match');
  assert.equal(w.employer, null);
  const args = { person: worker, entity: w.mapped, rev: w.rev, evidence };
  await assert.rejects(call('confirm', { ...args, person: hr }));
  await assert.rejects(call('authorize', args));
  await assert.rejects(call('map', { ...args, target: missing }));
  await assert.rejects(call('confirm', { ...args, evidence: '' }));
  await assert.rejects(call('confirm', { ...args, entity: d.units.find((x) => x.id === b).entity }));
  const saved = person(await call('confirm', args));
  assert.equal(saved.state, 'Confirmed');
  await assert.rejects(call('flag', args));
  const loc = person(await call('location', { ...args, target: site, rev: saved.rev }));
  assert.equal(loc.location, 'Site A');
  await db.exec(`update public.hris_users set business_unit_id='${b}' where id='${worker}'`);
  const moved = person(await call());
  assert.equal(moved.employer, w.mapped);
  assert.equal(moved.state, 'Conflict');
  assert.equal(await scalar('select employer from private.rsvp_employer($1,$2)', [worker, b]), null);
  await assert.rejects(call('confirm', { ...args, rev: moved.rev, entity: moved.mapped }));
  await assert.rejects(call('location', { ...args, rev: moved.rev, target: site }));
  await db.exec(`update public.hris_users set business_unit_id='${a}' where id='${worker}'`);
  const flag = person(await call('flag', { ...args, rev: person(await call()).rev }));
  assert.equal(flag.state, 'Flagged');
  await assert.rejects(call('resolve', { ...args, rev: flag.rev }));
  await login(board);
  const ok = person(await call('resolve', { ...args, rev: flag.rev }));
  assert.equal(ok.state, 'Confirmed');
  assert.equal(await scalar('select employer from private.rsvp_employer($1,$2)', [worker, a]), 'Company A');
  const today = await scalar("select (now() at time zone 'Asia/Manila')::date::text");
  const auth = { ...args, rev: ok.rev, starts: today, ends: today, mandate: 'Offer letters' };
  await assert.rejects(
    call('authorize', { ...auth, person: board, rev: d.people.find((p) => p.id === board).rev }),
  );
  const signer = (await call('authorize', auth)).authorities[0];
  assert.equal(signer.state, 'Active');
  assert.equal((await call('revoke', { target: signer.id, evidence })).authorities[0].state, 'Revoked');
  await call('map', { target: missing, entity: w.mapped, evidence });
  await assert.rejects(call('map', { target: missing, entity: moved.mapped, evidence }));
  assert.equal((await call('history', { person: worker })).filter((x) => x.event === 'assignment').length, 2);
  await db.exec("update public.user_roles set scope_type='DIRECT_REPORTS'");
  await assert.rejects(call());
  console.log(
    'Employer registry access, evidence, assignment history, notice guard and authority lifecycle passed',
  );
} finally {
  await db.close();
}
