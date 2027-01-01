import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

export async function setup() {
  const outsider = randomUUID();
  const db = new PGlite();
  const [board, hr, worker, a, b, site, missing] = Array.from({ length: 7 }, () => randomUUID());
  const scalar = async (q, args = []) => Object.values((await db.query(q, args)).rows[0])[0];
  const call = (action = 'read', args = {}) =>
    scalar('select public.employer_registry($1,$2)', [action, JSON.stringify(args)]);
  const login = (id) => db.exec(`set app.viewer='${id}'`);
  const person = (d) => d.people.find((x) => x.id === worker);
  const evidence = 'Fixture record 01';
  await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema employee_lifecycle;create table employee_lifecycle.locations(employee uuid,location text);create schema private;create schema auth;
 create function auth.uid() returns uuid language sql as $$select current_setting('app.viewer')::uuid$$;
 create function public.current_hris_user_id() returns uuid language sql as $$select auth.uid()$$;
 create function public.file_review_access() returns boolean language sql as $$select auth.uid() in ('${board}','${hr}','${outsider}')$$;
 create table public.hris_users(id uuid primary key,auth_user_id uuid,registration_status text,full_name text,employee_id text,status text default 'Active',business_unit_id uuid,department_id uuid,is_duplicate boolean default false);
 create table public.user_roles(user_id uuid,role_id text,is_active boolean default true,scope_type text default 'GLOBAL');
 create table public.role_permissions(role_id text,resource_id text,permissions text[]);
 create table public.resources(id text,is_active boolean default true);
 insert into public.resources(id) values('EmployeeDocuments');
 insert into public.role_permissions values('HR Manager','EmployeeDocuments','{manage}'),('Board of Director','EmployeeDocuments','{manage}');
 create function private.effective_role_ids(who uuid) returns table(role_id text) language sql stable as $$
 select u.role_id from public.user_roles u where u.user_id=who and u.is_active $$;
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
  await login(hr);
  await db.exec(`insert into public.hris_users(id,auth_user_id,full_name,business_unit_id) values ('${outsider}','${outsider}','Other reviewer','${b}');
insert into public.user_roles(user_id,role_id) values ('${outsider}','HR Manager');
update public.hris_users set employee_id='S001' where id='${worker}';
insert into public.hris_users(id,full_name,employee_id,business_unit_id)
select gen_random_uuid(),'Sample '||i,'S'||lpad(i::text,3,'0'),'${a}' from generate_series(2,37) i;
insert into public.hris_users(id,full_name,employee_id,business_unit_id) values(gen_random_uuid(),'Other company','EXT','${b}');
`);
  await db.exec(readFileSync('supabase/migrations/20270101030000_document_drafts.sql', 'utf8'));
  await login(hr);
  const home = await call();
  const w = person(home);
  const confirmEmployer = () => call('confirm', { person: worker, entity: w.mapped, rev: w.rev, evidence });
  const rpc = (action, args = {}) =>
    scalar('select public.document_center($1,$2)', [action, JSON.stringify(args)]);
  return { db, board, hr, worker, outsider, scalar, login, confirmEmployer, rpc, entity: w.mapped, a, b };
}

export async function installHandover(db) {
  await db.exec(`
    create schema telegram_private;
    create table telegram_private.accounts(user_id uuid primary key,chat_id bigint unique);
    create table telegram_private.jobs(id uuid primary key default gen_random_uuid(),user_id uuid,chat_id bigint,
      kind text,category text,entity_id uuid,event_key text,path text,payload jsonb,state text default 'pending',
      attempts integer default 0,unique(user_id,event_key));
    create function telegram_private.deliverable(j telegram_private.jobs) returns boolean language sql as $$select j.category='other'$$;
  `);
  await db.exec(readFileSync('supabase/migrations/20270101040000_document_handover.sql', 'utf8'));
  return (name, action, args = {}) => {
    if (!['doc_handover', 'my_private_documents'].includes(name)) throw Error('Unknown function');
    return db
      .query('select public.' + name + '($1,$2) as result', [action, JSON.stringify(args)])
      .then((x) => x.rows[0].result);
  };
}
