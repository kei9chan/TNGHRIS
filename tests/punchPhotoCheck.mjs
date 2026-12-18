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
  console.log('PASS: ID and PIN checks, demo rejection, photo requirement, retry, new and legacy offline, scope, flags, no AI attendance decisions.')
}finally{await db.close()}
