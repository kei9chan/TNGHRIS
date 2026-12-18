import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parallelPilot} from './moaFixture.mjs'

const {db,uid,hr,kiosk,key,admin,tablet,one,count}=await parallelPilot()
const setup=(action='status',pin=null)=>one('select public.my_punch_station($1,$2) as value',[action,pin])
const actor=i=>db.exec("set test.actor='"+uid(i)+"'")
const credential=(pin,active=true)=>one("select public.punch_station_credential($1,'TEST0123',$2,'12345678',$3,'test change') as value",[uid(1),pin,active])
const auth=(pin,supervisor=false,badge=null)=>one("select public.punch_station_auth('device',$3,'T1',$1,$2) as value",[pin,supervisor,badge])
try{
  const old=readFileSync('supabase/migrations/20260912221101_punch_station.sql','utf8')
  await db.exec(`
    set test.scope='defed16d-7e65-4570-b9f2-183955d143aa';set test.hr='HR Manager';
    create or replace function public.current_hris_user_id() returns uuid language sql as $$select current_setting('test.actor')::uuid$$;
    create function private.attendance_admin() returns boolean language sql as $$select current_setting('test.actor')='${uid(40)}'$$;
    create function private.effective_role_ids(uuid) returns table(role_id text) language sql as $$select 'Manager'::text$$;
    alter table public.hris_users add column is_duplicate boolean default false,add column first_name text;
    create table public.attendance_devices as select '${uid(60)}'::uuid as id,business_unit_id,true as active from public.hris_users where id='${uid(1)}';
    alter table public.attendance_devices add primary key(id);
    create table public.attendance_device_audit(device_id uuid,actor uuid,detail jsonb);
    ${old.slice(old.indexOf('create table punch_station.credentials'),old.indexOf('create table punch_station.captures'))}
    create function punch_station.device(text) returns uuid language sql as $$select '${uid(60)}'::uuid$$;
    create function punch_station.context(uuid) returns jsonb language sql as $$select '{}'::jsonb$$;
    update punch_station.moa_pilot set device_hash=punch_station.hash('moa-install:${key}'),valid_until=now()+interval '30 days';
  `)
  await db.exec('begin;'+readFileSync('supabase/migrations/20261218091000_punch_profile_setup.sql','utf8')+'commit;')
  await tablet()
  await assert.rejects(setup(),/permission denied/)
  await admin()
  await actor(12)
  await assert.rejects(setup(),/Active employee/)
  await actor(1)
  assert.equal((await setup()).face,'closed')
  await assert.rejects(setup('request'),/unavailable/)
  await assert.rejects(credential('012345'),/Scoped/)
  for(const code of ['1234','12345','1234567','12345x',null])await assert.rejects(setup('pin',code),/six digits/)
  const saved=await setup('pin','012345')
  assert.equal(saved.hasPin,true)
  assert.equal(saved.enabled,false)
  assert.ok(!JSON.stringify(saved).includes('012345'))
  await assert.rejects(setup('pin','123456'),/reset/)
  assert.ok((await auth('012345')).error)
  await actor(2)
  assert.equal((await setup()).hasPin,false)
  await actor(40)
  await assert.rejects(credential('1234'),/six digits/)
  await credential(null)
  assert.ok((await auth('012345')).ticket)
  assert.ok((await auth('0123')).error)
  assert.ok((await auth('12345678',true)).supervisor)
  assert.ok((await auth(null,false,'TEST0123')).ticket)
  await credential('000009')
  assert.ok((await auth('012345')).error)
  assert.ok((await auth('000009')).ticket)
  await db.exec("reset role")
  assert.ok(!(await one("select string_agg(detail::text,',') as value from public.attendance_device_audit")).includes('000009'))
  await admin()
  await hr('start',null,true)
  await actor(13)
  assert.equal((await setup()).face,'outside')
  await assert.rejects(setup('request'),/unavailable/)
  await actor(1)
  assert.equal((await setup()).face,'open')
  assert.equal((await setup('request')).face,'requested')
  assert.equal((await setup('cancel')).face,'open')
  await setup('request')
  await actor(2)
  assert.equal((await setup()).pending,false)
  await actor(40)
  assert.deepEqual((await hr()).people.filter(p=>p.requested).map(p=>p.id),[uid(1)])
  await assert.rejects(hr('invite',uid(1),false),/identity/)
  await db.exec('reset role;update moa_trial.window set paused=true;set role authenticated')
  await assert.rejects(hr('invite',uid(1),true),/paused/)
  await actor(1)
  assert.equal((await setup()).face,'paused')
  await db.exec('reset role;update moa_trial.window set paused=false;set role authenticated')
  await actor(40)
  const {invitation}=await hr('invite',uid(1),true)
  await actor(1)
  assert.equal((await setup()).face,'invited')
  assert.equal((await setup()).pending,false)
  await tablet()
  const ticket=await kiosk('enroll',invitation,null,true)
  await admin()
  assert.equal((await setup()).face,'scanning')
  await tablet()
  assert.ok((await kiosk('confirm',null,ticket.ticket,true)).ok)
  await admin()
  assert.equal((await setup()).face,'enrolled')
  await actor(2);await setup('request')
  await actor(40);await hr('end',null,true)
  await db.exec('reset role')
  assert.equal(await count('registration_requests'),0)
  console.log('PASS: self only, first PIN, access gate, six digits, reset, badge, supervisor, requests, pause, witnessed enrollment and expiry.')
}finally{await db.close()}
