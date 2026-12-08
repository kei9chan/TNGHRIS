import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const migration = (await readdir('supabase/migrations')).find(f => f.endsWith('_faq_telegram_connection_roster.sql'));
const board = randomUUID(), hr = randomUUID(), member = randomUUID(), other = randomUUID();
const disabled = randomUUID(), duplicate = randomUUID(), resigned = randomUUID(), admin = randomUUID();
const a = randomUUID(), b = randomUUID();
const actor = async id => db.query("select set_config('test.actor',$1,false)", [id]);
const roster = async () => (await db.query('select public.faq_unlinked_telegram_roster() as payload')).rows[0].payload;
try {
  await db.exec(`
    create role anon; create role authenticated; create schema telegram_private; create schema private;
    revoke all on schema telegram_private, private from public;
    create table public.business_units(id uuid primary key,name text);
    create table public.hris_users(id uuid primary key,auth_user_id uuid, full_name text, first_name text, last_name text,
      business_unit_id uuid,business_unit text,department_id uuid,department text,role text,scope text,
      status text default 'Active',employment_status text default 'Regular',is_duplicate bool default false,directory bool default true);
    create table telegram_private.accounts(user_id uuid primary key, daily_summary bool);
    create table telegram_private.links(user_id uuid primary key);
    create table public.memos(id uuid primary key,title text,body text,tags text[],status text,
      target_business_units text[],target_departments text[],target_employee_ids uuid[]);
    create function public.current_hris_user_id() returns uuid language sql stable as $$select current_setting('test.actor',true)::uuid$$;
    create function telegram_private.actor() returns uuid language sql stable as $$select public.current_hris_user_id()$$;
    create function public.current_hris_roles() returns text[] language sql stable as $$select array[role] from public.hris_users where id=public.current_hris_user_id()$$;
    create function public.current_data_scope() returns jsonb language sql stable as $$select jsonb_build_object('type',scope) from public.hris_users where id=public.current_hris_user_id()$$;
    create function public.has_feature_permission(text,text) returns bool language sql stable as $$select directory from public.hris_users where id=public.current_hris_user_id()$$;
    create function private.is_employee_self_service_eligible(uuid) returns bool language sql stable as $$select status='Active' and employment_status<>'Resigned' and not is_duplicate from public.hris_users where id=$1$$;
    create function private.user_is_within_current_scope(uuid) returns bool language sql stable as $$select exists (
      select 1 from public.hris_users viewer join public.hris_users target on target.business_unit_id=viewer.business_unit_id
      where viewer.id=public.current_hris_user_id() and target.id=$1)$$;
    grant select on public.hris_users,public.memos to authenticated;
  `);
  await db.query('insert into business_units values ($1,$2),($3,$4)',[a,'Unit A',b,'Unit B']);
  for (const [id,name,unit,role,scope] of [
    [board,'Board',a,'Board of Director','GLOBAL'],[hr,'HR',a,'HR Staff','HOME_ONLY'],
    [member,'Same Name',a,'Employee','HOME_ONLY'],[other,'Same Name',b,'Employee','HOME_ONLY'],
    [disabled,'Inactive',b,'Employee','HOME_ONLY'],[duplicate,'Duplicate',b,'Employee','HOME_ONLY'],
    [resigned,'Resigned',b,'Employee','HOME_ONLY'],[admin,'Administrator',b,'Admin','GLOBAL'],
  ]) {
    await db.query('insert into hris_users(id,full_name,business_unit_id,role,scope) values ($1,$2,$3,$4,$5)',[id,name,unit,role,scope]);
  }
  await db.query("update hris_users set status='Inactive' where id=$1",[disabled]);
  await db.query('update hris_users set is_duplicate=true where id=$1',[duplicate]);
  await db.query("update hris_users set employment_status='Resigned' where id=$1",[resigned]);
  await db.query("update hris_users set directory=false where id=$1",[admin]);
  await db.query('insert into telegram_private.accounts values ($1,false),($2,true)',[board,hr]);
  await db.query('insert into telegram_private.links values ($1)',[member]);
  for (const [title,status,bus,departments,ids] of [
    ['Everyone','Published',['All'],[],[]],['Scoped','Published',[a],[],[hr]],['Draft','Draft',[],[],[]],
    ['Different employee','Published',[],[],[other]],['Different department','Published',[],['Finance'],[]],
  ]) await db.query('insert into memos values ($1,$2,$2,null,$3,$4,$5,$6)',[randomUUID(),title,status,bus,departments,ids]);

  await db.exec(await readFile('supabase/migrations/'+migration,'utf8'));
  await actor(board); await db.exec('set role authenticated');
  let report = await roster();
  assert.equal(report.total, 5);
  assert.deepEqual(report.units,[{unit:'Unit A',names:['Same Name']},{unit:'Unit B',names:['Administrator','Same Name']}]);
  assert.deepEqual(Object.keys(report).sort(),['checkedAt','total','units']);
  await assert.rejects(db.query('select * from telegram_private.accounts'),/permission denied/);
  await actor(hr);
  assert.deepEqual((await roster()).units,[{unit:'Unit A',names:['Same Name']}]);
  assert.deepEqual((await db.query('select title from public.faq_published_memos() order by title')).rows.map(r=>r.title),['Everyone','Scoped']);
  await actor(member); await assert.rejects(roster(),/access/);
  await actor(admin); await assert.rejects(roster(),/access/);
  await db.exec('reset role;set role anon');
  await assert.rejects(roster(),/permission denied/);
  await db.exec('reset role'); await db.query('insert into telegram_private.accounts values ($1,false)',[member]);
  await actor(hr); await db.exec('set role authenticated');
  report=await roster();
  assert.equal(report.total,3);
  assert.deepEqual(report.units,[]);
  console.log('PASS — global and scoped rosters, access denial, account state, duplicate names, pending links, muted connections, private identifiers and memo audiences.');
} finally { await db.close(); }
