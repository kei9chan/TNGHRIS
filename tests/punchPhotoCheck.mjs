// Run the real public submission functions in a private, in-memory DB.
// The payroll recorder is a stub. No camera, employee or real attendance.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parallelPilot} from './moaFixture.mjs'
const {db,one,admin,tablet,uid}=await parallelPilot()
const source=file=>readFileSync('supabase/migrations/'+file+'.sql','utf8')
const original=source('20260912221101_punch_station')
const cut=(start,stop)=>original.slice(original.indexOf(start),original.indexOf(stop))
const bu='defed16d-7e65-4570-b9f2-183955d143aa'
const issue=code=>one("select public.punch_station_credential($1,$2,'001234',null,true,'issue badge') as value",[uid(1),code])
const verify=(badge,pin)=>one("select public.punch_station_auth('tablet',$1,'T1',$2,false) as value",[badge,pin])
const submit=(id,check,offline=null,token='tablet',photo='/9j/AA==',ticket=null)=>one(
  "select public.punch_station_submit_checked($1,$2,$3,'CLOCK_IN',$4,now(),$5,$6) as value",
  [token,uid(id),ticket,photo,offline,check])
const read=()=>one('select public.punch_station_admin() as value')
try{
  await db.exec(`
   set test.scope='${bu}';set test.hr='HR Manager';
   create function private.attendance_admin() returns boolean language sql as $$select current_setting('test.hr')='HR Manager'$$;
   create function private.effective_role_ids(uuid) returns table(role_id text) language sql as $$select 'Employee'::text$$;
   alter table public.hris_users add column is_duplicate boolean default false,add column first_name text;
   create table public.attendance_devices(id uuid primary key,business_unit_id uuid,active boolean);
   insert into public.attendance_devices values ('${uid(50)}','${bu}',true);
   create table public.attendance_device_audit(device_id uuid,actor uuid,detail jsonb);
   create table public.attendance_clock_events(id uuid primary key);
   ${cut('create table punch_station.credentials','-- Images live')}
   create function punch_station.device(text) returns uuid language sql as $$select case when $1='tablet' then '${uid(50)}'::uuid end$$;
   create function punch_station.context(uuid) returns jsonb language sql as $$select '{"workDate":"2026-12-18","requiresClock":true,"state":"not_started"}'::jsonb$$;
   create function punch_station.record(uuid,text,uuid,timestamptz,date,uuid) returns uuid language sql as $$
    insert into public.attendance_clock_events(id) values($3) returning id$$;
   ${cut('create function public.punch_station_submit','create function public.punch_station_review')}
   ${cut('create function public.punch_station_admin','create function public.punch_station_supervisor_action')}
   ${cut('create function public.punch_station_photo','do $$declare f record')}
   revoke all on function public.punch_station_photo(uuid) from public,anon;
   grant execute on function public.punch_station_photo(uuid) to authenticated;
  `)
  await db.exec('begin;'+source('20261218091000_punch_profile_setup')+source('20261218111000_punch_photo_check')+'commit;')
  await db.exec(`
    create schema vault;
    create table vault.decrypted_secrets(decrypted_secret text,name text);
    create function vault.create_secret(text,text,text) returns void language sql as $$insert into vault.decrypted_secrets values ($1,$2)$$;
    create schema storage;
    create table storage.objects(id uuid default gen_random_uuid(),name text,bucket_id text default 'employee-profile-photos');
    create table public.employee_profile_photos(id uuid primary key,employee_id uuid,storage_path text,created_at timestamptz default clock_timestamp());
    alter table public.attendance_devices add column name text,add column kind text default 'qr', add column site_id uuid;
    create table public.sites(id uuid,name text,business_unit_id uuid);
    create table public.business_units(id uuid,name text);
    insert into public.business_units values ('${bu}','MOA'),('${uid(62)}','Example BU');
    insert into public.sites values ('${uid(63)}','Second site','${uid(62)}');
    insert into public.attendance_devices(id,business_unit_id,active) values ('${uid(64)}','${uid(62)}',true);
    update public.hris_users set business_unit_id='${uid(62)}' where id='${uid(13)}';
    ${cut('create table punch_station.devices','create table punch_station.credentials')}
    ${cut('create function public.punch_station_pair','create function public.punch_station_credential')}
  `)
  await db.exec('begin;'+source('20261219010000_moa_punch_audit')+source('20261219020100_station_unit_workspace')+'commit;')
  await admin()
  await assert.rejects(issue('DEMO0001'),/punch_no_sample_badge/)
  await issue('01234567890123456789')
  await assert.rejects(submit(71,'one'),/permission denied/)
  await tablet()
  await assert.rejects(read(),/permission denied/)
  await assert.rejects(one('select public.punch_station_photo($1) as value',[uid(71)]),/permission denied/)
  assert.ok((await submit(71,'one',null,'invalid')).error)
  assert.ok((await submit(71,'one','DEMO0001')).error)
  assert.ok((await verify(null,'1234')).error)
  const code='01234567890123456789'
  const a=await verify(code,null)
  assert.ok(a.ticket)
  await assert.rejects(submit(71,'multiple',null,'tablet','',a.ticket),/JPEG/)
  assert.equal((await submit(71,'multiple',null,'tablet',undefined,a.ticket)).status,'Accepted')
  assert.equal((await submit(71,'one',null,'tablet',undefined,a.ticket)).status,'Accepted')
  assert.ok((await submit(72,'one',null,'tablet',undefined,a.ticket)).error)
  const b=await verify(null,'001234')
  assert.equal((await submit(72,'none',null,'tablet',undefined,b.ticket)).status,'Accepted')
  assert.equal((await submit(73,'other',code)).status,'Pending HR verification')
  assert.equal((await submit(74,'one',code)).status,'Pending HR verification')
  assert.equal((await one("select public.punch_station_submit('tablet',$1,null,'CLOCK_IN','/9j/AA==',now(),$2) as value",[uid(75),code])).status,'Pending HR verification')
  await submit(75,'one',code)
  await admin()
  const report=await read()
  assert.deepEqual(report.captures.sort((a,b)=>a.id.localeCompare(b.id)).map(c=>c.photo_check),['multiple','none','unavailable','one',null])
  assert.ok(report.captures.every(c=>!('photo' in c)&&!('badge_hash' in c)))
  assert.equal((await one('select public.punch_station_photo($1) as value',[uid(71)])),'/9j/AA==')
  await issue('REPLACED001')
  await tablet()
  assert.ok((await verify(code,null)).error)
  await admin()
  await db.exec("set test.scope='outside'")
  assert.deepEqual((await read()).captures,[])
  await assert.rejects(one('select public.punch_station_photo($1) as value',[uid(71)]),/Scoped/)
  await db.exec("set test.hr='Employee'")
  await assert.rejects(read(),/HR\/Admin/)
  await db.exec('reset role')
  assert.equal(await one('select count(*)::int as value from public.attendance_clock_events'),2)
  const unit=id=>one('select public.punch_station_workspace($1) as value',[id])
  await tablet();await assert.rejects(unit(null),/permission denied/)
  await admin();await assert.rejects(unit(null),/Scoped/)
  await db.exec(`set test.hr='HR Manager';set test.scope='${bu}'`)
  const moa=await unit(null)
  assert.equal(moa.selected,bu)
  assert.equal(moa.people.length,11)
  assert.equal(moa.devices.length,1)
  assert.equal(moa.captures.length,5)
  assert.equal(moa.matching,true)
  await assert.rejects(unit(uid(62)),/unavailable/)
  await db.exec(`set test.scope='${uid(62)}'`)
  const other=await unit(uid(62))
  assert.equal(other.matching,false)
  assert.equal(other.people[0].id,uid(13))
  assert.equal(other.devices[0].id,uid(64))
  assert.equal(other.captures.length,0)
  assert.equal(other.attempts.length,0)
  assert.equal((await unit(null)).selected,uid(62))
  await testAudit()
  console.log('PASS: ID and PIN checks, demo rejection, photo requirement, retry, new and legacy offline, scope, flags, no AI attendance decisions.')
}finally{await db.close()}

async function testAudit(){
 const review=(a,id=null,photo=null,v=null,note=null)=>one('select public.punch_moa_review($1,$2,$3,$4,$5) as value',[a,id,photo,v,note])
 const vec=Array(128).fill(.1)
 const upload=async k=>db.exec(`reset role;insert into storage.objects(name) values ('img${k}');
   insert into public.employee_profile_photos(id,employee_id,storage_path) values('${uid(k)}','${uid(1)}','img${k}');set role authenticated;`)
 const badge='REPLACED001'
 const submitMoa=async (n,pin=false,offline=false,check='one')=>{
   await tablet()
   const ticket=offline?null:(await verify(pin?null:badge,pin?'001234':null)).ticket
   return one("select public.punch_station_submit_moa('tablet',$1,$2,'CLOCK_IN','/9j/AA==',now(),$3,$4) as value",[uid(n),ticket,offline?badge:null,check])
 }
 const finish=(n,job,v,issue=null,device='tablet')=>one('select public.punch_station_finish_moa($1,$2,$3,$4,$5) as value',[device,uid(n),job,issue,v])
 const outcome=async n=>{await admin();const r=await review('list');return [...r.checks,...r.history].find(c=>c.id===uid(n))?.outcome}
 await db.exec(`set test.scope='${bu}';set test.hr='HR Staff'`)
 await admin()
 await assert.rejects(issue(badge),/Admin or HR Head/)
 await assert.rejects(one('select public.punch_station_pair($1) as value',[uid(50)]),/Admin or HR Head/)
 await db.exec("set test.hr='HR Manager'")
 assert.equal((await review('counts')).missing,11)
 assert.equal((await submitMoa(80)).auditJob,undefined)
 await assert.rejects(review('list'),/permission denied/)
 assert.equal(await outcome(80),'no_reference')
 await upload(410)
 assert.equal((await review('counts')).pending,1)
 await assert.rejects(review('approve',uid(1),uid(411),vec),/changed/)
 await assert.rejects(review('approve',uid(1),uid(410),[1]),/refresh/i)
 await review('approve',uid(1),uid(410),vec)
 assert.equal((await review('counts')).approved,1)
 await assert.rejects(one('select encrypted as value from punch_station.moa_reference'),/permission denied/)
 const a=await submitMoa(81)
 assert.equal(a.status,'Accepted')
 assert.ok(a.auditJob)
 assert.deepEqual(await finish(81,a.auditJob,vec,null,'invalid'),{})
 await finish(81,'invalid',vec)
 assert.equal(await outcome(81),'waiting')
 await tablet()
 await finish(81,a.auditJob,vec)
 await finish(81,a.auditJob,vec.map(x=>-x))
 assert.equal(await outcome(81),'similar')
 const b=await submitMoa(82,true)
 await finish(82,b.auditJob,vec.map(x=>-x))
 assert.equal(await outcome(82),'different')
 await review('follow_up',uid(82),null,null,'Check with supervisor')
 await assert.rejects(review('cleared',uid(82),null,null,'Second review'),/available/)
 const c=await submitMoa(83,false,true)
 assert.equal(c.status,'Pending HR verification')
 await finish(83,c.auditJob,vec.map(x=>x+.045))
 assert.equal(await outcome(83),'uncertain')
 await review('cleared',uid(83),null,null,'Confirmed employee')
 const d=await submitMoa(84,true)
 await upload(411)
 assert.equal((await review('counts')).approved,0)
 await tablet()
 await finish(84,d.auditJob,vec)
 assert.equal(await outcome(84),'changed')
 await review('approve',uid(1),uid(411),vec)
 await submitMoa(85,false,false,'multiple')
 assert.equal(await outcome(85),'multiple')
 const f=await submitMoa(86,true)
 await db.exec(`reset role;update punch_station.moa_checks set expires_at=now()-interval '1 minute' where capture_id='${uid(86)}';set role anon;`)
 await finish(86,f.auditJob,vec)
 assert.equal(await outcome(86),'unavailable')
 await review('revoke',uid(1),uid(411))
 assert.equal((await review('counts')).approved,0)
 await db.exec("set test.scope='outside'")
 assert.equal((await review('list')).access,false)
 await db.exec('reset role')
 assert.equal(await one('select count(*)::int as value from public.attendance_clock_events'),8)
 assert.equal(await one("select status as value from punch_station.captures where id=$1",[uid(83)]),'Pending HR verification')
 console.log('PASS: MOA reference encryption, access, ID, PIN, uncertainty, offline, expiry, review, replacement and no AI change to clock events.')
}
