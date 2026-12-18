// CPU-only, isolated PGlite with synthetic attendance. No connections or personal data.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {database} from './moaFixture.mjs'

const {db,one,uid,admin,tablet,hr}=await database()
const migration=name=>readFileSync('supabase/migrations/'+name+'.sql','utf8')
function routine(file,name,wrapper=false){
  const sql=migration(file)
  const start=sql.search(new RegExp('create (?:or replace )?function private[.]'+name+'[(]','i'))
  const body=sql.slice(start)
  const delim=body.match(/\$(?:function)?\$/)?.[0]
  const end=body.indexOf(delim+';',body.indexOf(delim)+delim.length)
  assert.ok(start>=0&&end>0,file+' / '+name)
  const rename=wrapper ? sql.match(/alter function private\.interpret_payroll_time\(jsonb,date,date\) rename to \w+;/i)[0] : ''
  return db.exec(rename+body.slice(0,end+delim.length+1))
}

const bu='defed16d-7e65-4570-b9f2-183955d143aa'
const rpc=()=>one('select public.moa_volunteer_comparison() as value')
const root=async sql=>db.exec('reset role;'+sql+';set role authenticated;')
const anchor=Date.now()
const day=n=>new Date(anchor+8*3600000-(4-n)*86400000).toISOString().slice(0,10)
const at=(time,n=0)=>day(n)+'T'+time+'+08:00'
const iso=t=>new Date(t).toISOString()
const emp=uid(1),session=uid(23),scope=uid(30)
const baseEvents=[
  ['CLOCK_IN','22:00',0],['START_BREAK','02:00',1],['END_BREAK','03:00',1],['CLOCK_OUT','07:00',1]
].map(([type,t,n],i)=>({id:'event-'+i,type,timestamp:at(t,n)}))
const shift={id:uid(50),employeeId:emp,date:day(0),kind:'work',published:true,start:'22:00',end:'07:00',
  endDayOffset:1,breakMinutes:60,flexible:false}
const src={
  employees:[1,2].map(i=>({id:uid(i),hireDate:day(-10),status:'Active',name:'Synthetic '+i})),
  scheduleDays:[{employeeId:emp,date:day(0),status:'published'}],
  shifts:[shift],events:[{employeeId:uid(2),id:'private',type:'CLOCK_OUT',timestamp:at('06:00',1)}],
  clockRequirements:[],rules:[],ot:[],holidays:[],wfh:[],leave:[],employeeRules:[],officialBusiness:[],
  governmentCalendar:{coverage:[{date_from:day(-5),date_to:day(5)}]},
  // Arbitrary internal values must never enter the response.
  internal:'do-not-return',employeeRulesPrivate:[{amount:12345}]
}
const patch=async(value=src,events=baseEvents)=>{
  await db.exec('reset role')
  await db.query('update private.fixture set src=$1, events=$2',[JSON.stringify(value),JSON.stringify(events)])
  await admin()
}
const row=async()=>{
  const {rows}=await rpc()
  assert.equal(rows.length,1,JSON.stringify(rows))
  return rows[0]
}
try{
  // Run the repository's state machine, real import precedence and pure
  // interpreter chain. Mock only the DB sources, actor and permissions.
  const attendance='20260906125934_employee_attendance_dashboard'
  await routine(attendance,'attendance_next_state')
  await routine('20260906112648_payroll_schedule_versions','payroll_schedule_validate')
  await routine('20260907015502_confirmed_hr_payroll_rules','interpret_payroll_time')
  await routine('20260914164400_official_business_requests','interpret_payroll_time',true)
  await db.exec(migration('20260928200000_attribute_import_punches_to_work_date'))
  await db.exec(migration('20260929124000_imported_day_event_boundaries'))
  for(const file of [
    '20260930034839_attendance_break_batch_decisions','20260930042837_payroll_break_inbox_and_standing_defaults',
    '20260930045717_government_holiday_calendar','20260930073000_unrequested_outside_time_decision',
    '20260930080000_manual_import_ot_and_regular_cap'
  ]) await routine(file,'interpret_payroll_time',true)
  await db.exec(`
    create table public.payroll_access_scopes(id uuid,kind text,business_unit_id uuid);
    insert into public.payroll_access_scopes values('${scope}','business_unit','${bu}');
    create function private.payroll_time_permission(s uuid,a text) returns boolean language sql stable as
      $$ select a='view' and s='${scope}' and current_setting('test.time',true)='yes' $$;
    create table private.fixture(src jsonb,events jsonb);
    insert into private.fixture values('{}','[]');
    create table public.attendance_clock_sessions(id uuid,employee_id uuid,work_date date);
    insert into public.attendance_clock_sessions values('${session}','${emp}','${day(0)}');
    create table public.attendance_clock_adjustments(session_id uuid,revision int,events jsonb);
    create table public.attendance_clock_events(id text,session_id uuid,action text,occurred_at timestamptz,revision int);
    create table private.payroll_actual_days(scope_id uuid,employee_id uuid,batch_id uuid,work_date date,events jsonb,source_row int,day_status text);
  `)
  await routine(attendance,'attendance_session_events')
  await db.exec(`
    create function private.payroll_time_sources_before_actual_import(s uuid,f date,t date) returns jsonb language sql stable as $$
      select src||jsonb_build_object('events', (src->'events')||coalesce((select jsonb_agg(x||jsonb_build_object(
        'clockSessionId','${session}','source','System','employeeId','${emp}'))
        from jsonb_array_elements(coalesce((select private.attendance_session_events('${session}')
          where exists(select 1 from public.attendance_clock_adjustments)), events)) x),'[]'))
      from private.fixture where s='${scope}' and t-f<=17
    $$;
  `)
  await routine('20261208040155_dashboard_payroll_and_service_tasks','payroll_time_sources_before_manual_ot')
  await db.exec('alter function private.payroll_time_sources_before_manual_ot(uuid,date,date) rename to payroll_time_sources;')
  await db.exec(migration('20261218083200_moa_volunteer_comparison'))
  await tablet()
  await assert.rejects(rpc(),/permission denied/)
  await assert.rejects(db.query('select moa_trial.compare()'),/permission denied/)
  await admin()
  await db.exec(`set test.scope='${bu}';set test.hr='Admin'`)
  await assert.rejects(rpc(),/Scoped MOA HR/)
  await db.exec("set test.hr='HR Manager'")
  await assert.rejects(rpc(),/Timekeeping/)
  await db.exec("set test.time='yes';set test.scope='other'")
  await assert.rejects(rpc(),/Scoped MOA HR/)
  await db.exec(`set test.scope='${bu}';set test.hr='HR Staff'`)
  await assert.rejects(db.query("select * from moa_trial.test_days('{}','[]')"),/permission denied/)
  assert.equal((await rpc()).until,null)
  await root(`
    update punch_station.moa_pilot set device_hash='paired',valid_until=now()+interval '15 days';
    insert into moa_trial.window(device_hash,opened_by,opened_at,until_at)
      values('paired','${uid(40)}',now()-interval '6 days',now()+interval '8 days');
    insert into moa_trial.members(id,employee,invited_by,invited_at,activated,consent_at,access_hash)
      select id,id,'${uid(40)}',now()-interval '6 days',now()-interval '5 days',now()-interval '6 days',id::text
      from public.hris_users where id<>'${uid(2)}';
    -- Active and visible but not activated. Also seed inaccessible, inactive,
    -- outside-MOA, resigned and ended users to exercise per-person checks.
    insert into moa_trial.members(id,employee,invited_by,invited_at) values('${uid(2)}','${uid(2)}','${uid(40)}',now());
    insert into moa_trial.attempts(member,action,started,confirmed,deadline,closed)
      select id,'in',now()-interval '2 minutes',now()-interval '1 minute',now(),true from moa_trial.members
      where id in ('${uid(2)}','${uid(12)}','${uid(13)}','${uid(14)}','${uid(15)}','${uid(16)}');
    insert into moa_trial.attempts(member,action,started,confirmed,deadline,closed) values
      ('${emp}','enroll',now()-interval '5 minutes',now()-interval '4 minutes',now(),true),
      ('${emp}','in',now()-interval '5 minutes',null,now(),true),
      ('${emp}','in',now()-interval '6 days',now()-interval '6 days',now(),true),
      ('${emp}','out',now()-interval '2 minutes',now(),now()-interval '1 minute',true)
  `)
  await patch()
  assert.deepEqual((await rpc()).rows,[])
  const punch=(action,t,n)=>`insert into moa_trial.attempts(member,action,started,confirmed,deadline,closed,tries)
    values('${emp}','${action}','${at(t,n)}'::timestamptz-interval '25 seconds','${at(t,n)}','${at(t,n)}'::timestamptz+interval '4 minutes',true,2)`
  await root(punch('in','22:10',0))
  assert.ok((await row()).issues.includes('Missing test clock-out'))
  await root(punch('out','06:55',1))
  await db.exec('begin read only')
  const r=await row()
  await db.exec('commit')
  assert.deepEqual(r.issues,[])
  assert.equal(r.source,'HRIS')
  assert.equal(r.name,'Demo 1')
  assert.equal(r.workDate,day(0))
  assert.equal(iso(r.firstIn),iso(at('22:09:35')))
  assert.equal(iso(r.firstOut),iso(at('06:54:35',1)))
  assert.equal(iso(r.testIn),iso(at('22:10')))
  assert.equal(iso(r.testOut),iso(at('06:55',1)))
  assert.equal(iso(r.shiftStart),iso(at('22:00')))
  assert.equal(iso(r.shiftEnd),iso(at('07:00',1)))
  assert.equal(r.breakMinutes,60)
  assert.equal(r.officialMinutes,480)
  assert.equal(r.testMinutes,465)
  assert.equal(r.officialRegularMinutes,480)
  assert.equal(r.testRegularMinutes,465)
  assert.equal(r.testLateMinutes,5)
  assert.equal(r.testUndertimeMinutes,5)
  assert.doesNotMatch(JSON.stringify(r),/employeeId|eventIds|amount|00000000-|internal|do-not-return|secret|ticket|share|actualAttendanceDays/)
  const edited=structuredClone(baseEvents)
  edited[0].timestamp=at('22:07')
  await root(`insert into public.attendance_clock_adjustments values ('${session}',1,'${JSON.stringify(baseEvents)}'),
    ('${session}',2,'${JSON.stringify(edited)}')`)
  assert.equal((await row()).source,'Corrected')
  assert.equal((await row()).officialMinutes,473)
  const imported=edited.map((e,i)=>({timestamp:i===0?at('22:15'):e.timestamp,type:['ClockIn','BreakStart','BreakEnd','ClockOut'][i]}))
  await root(`insert into private.payroll_actual_days values
    ('${scope}','${emp}','${uid(28)}','${day(0)}','${JSON.stringify(imported)}',2,'Workday')`)
  assert.equal((await row()).source,'Import')
  assert.equal((await row()).officialMinutes,465)
  assert.equal((await row()).officialLateMinutes,10)
  await root("update private.payroll_actual_days set events='[]',day_status='Absent'")
  const empty=await row()
  assert.equal(empty.source,'Import')
  assert.equal(empty.officialIn,null)
  assert.equal(empty.testMinutes,null)
  assert.ok(empty.issues.includes('Missing official clock-in'))
  assert.ok(empty.issues.includes('Missing official clock-out'))
  await root('delete from private.payroll_actual_days;delete from public.attendance_clock_adjustments')
  await patch(src,baseEvents.filter(e=>e.type!=='END_BREAK'))
  assert.ok((await row()).issues.includes('Break sequence needs review'))
  assert.equal((await row()).officialMinutes,null)
  await patch(src,[...baseEvents,{...baseEvents[0],id:'dupe'}])
  assert.ok((await row()).issues.includes('Multiple official punches'))
  assert.equal((await row()).testRegularMinutes,null)
  const outside=structuredClone(baseEvents)
  outside[1].timestamp=at('22:01')
  outside[2].timestamp=at('23:01')
  await patch(src,outside)
  assert.ok((await row()).issues.includes('Break sequence needs review'))
  assert.equal((await row()).testMinutes,null)
  await patch(src,[baseEvents[0],baseEvents[3]])
  assert.equal((await row()).breakMinutes,0)
  assert.ok((await row()).issues.includes('Payroll inputs need review'))
  await patch(src,[
    baseEvents[0],{id:'b1',type:'START_BREAK',timestamp:at('23:25')},
    {id:'b2',type:'END_BREAK',timestamp:at('23:55')},
    {id:'b3',type:'START_BREAK',timestamp:at('02:00',1)},
    {id:'b4',type:'END_BREAK',timestamp:at('02:30',1)},baseEvents[3]
  ])
  assert.equal((await row()).breakMinutes,60)
  assert.equal((await row()).testRegularMinutes,465)
  await patch({...src,events:[...src.events,{...baseEvents[3],employeeId:emp,source:'Manual',managerId:uid(40)}]},
    baseEvents.slice(0,3))
  assert.equal((await row()).source,'Mixed')
  await patch({...src,clockRequirements:[{employeeId:emp,date:day(0),requiresClock:false}]})
  assert.equal((await row()).testMinutes,null)
  assert.ok((await row()).issues.includes('Payroll inputs need review'))
  await patch({...src,shifts:[{...shift,flexible:true,start:null,end:null,paidMinutes:480}]})
  assert.equal(iso((await row()).shiftEnd),iso(at('07:00',1)))
  await patch({...src,shifts:[{...shift,start:'09:00',end:'12:00',endDayOffset:0}]})
  assert.ok((await rpc()).rows.some(r=>r.issues.includes('Outside published shift window')))
  await patch({...src,scheduleDays:src.scheduleDays.map(d=>({...d,status:'unpublished'}))})
  assert.ok((await rpc()).rows.every(r=>r.testMinutes===null))
  assert.ok((await rpc()).rows.some(r=>r.issues.includes('Unpublished shift')))
  await patch({...src,shifts:[],scheduleDays:[]})
  assert.ok((await rpc()).rows.every(r=>r.issues.includes('No timed shift')))
  const adjacent=(await rpc()).rows.find(r=>r.workDate===day(1))
  assert.equal(adjacent.officialIn,null)
  assert.equal(adjacent.officialOut,null)
  await patch({...src,shifts:[shift,{...shift,id:'adjacent',date:day(1),start:'09:00',end:'18:00',endDayOffset:0}],
    scheduleDays:[...src.scheduleDays,{employeeId:emp,date:day(1),status:'published'}]})
  assert.ok((await row()).issues.includes('Overlapping shift windows'))
  assert.equal((await row()).testMinutes,null)
  await patch()
  await root(`update public.hris_users set status='Inactive' where id='${emp}'`)
  assert.deepEqual((await rpc()).rows,[])
  await root(`update public.hris_users set status='Active' where id='${emp}'`)
  assert.equal((await row()).testMinutes,465)
  await root(`update punch_station.moa_pilot set valid_until=now()-interval '1 second'`)
  assert.deepEqual((await rpc()).rows,[])
  await root(`update punch_station.moa_pilot set valid_until=now()+interval '10 days'`)
  assert.equal((await row()).testMinutes,465)
  await root(punch('in','22:20',0))
  assert.ok((await row()).issues.includes('Duplicate test punches'))
  assert.equal((await row()).testIn,null)
  await root(`update moa_trial.window set until_at=now()-interval '1 minute'`)
  assert.equal((await rpc()).until,null)
  assert.deepEqual((await rpc()).rows,[])
  await root(`update moa_trial.window set until_at=now()+interval '1 hour'`)
  await hr('remove',emp,true)
  assert.deepEqual((await rpc()).rows,[])
  await root('update punch_station.moa_pilot set device_hash=null,valid_until=null')
  assert.equal((await rpc()).until,null)
  console.log('MOA shadow comparison passed • scope, consent, read-only, overnight, breaks, corrections/imports, exceptions and revocation')
} finally {await db.close()}
