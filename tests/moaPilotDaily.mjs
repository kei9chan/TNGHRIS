// Real kiosk, trial and daily-review routines in a local database. All test
// identities, times, permissions, installation keys and observations are fake.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {database} from './moaFixture.mjs'

const {db,hr,kiosk,admin,tablet,uid,one,count,key}=await database()
const migration=name=>readFileSync('supabase/migrations/'+name+'.sql','utf8')
const bu='defed16d-7e65-4570-b9f2-183955d143aa'
const daily=(action='status',day=null,values=null,revision=null)=>one(
  'select public.moa_pilot_daily($1,$2,$3,$4) as value',
  [action,day,values===null?null:JSON.stringify(values),revision])
const save=(state,values,day=state.days.at(-1).date)=>daily('save',day,values,state.revision)
const resume=state=>daily('resume',null,{investigated:true},state.revision)
const pause=state=>daily('pause',null,null,state.revision)
const privileged=sql=>db.exec('reset role;'+sql+';set role authenticated;')
const role=(role,person=40)=>db.exec(`set test.hr='${role}';set test.actor='${uid(person)}'`)
const readOnly=async()=>{
  await db.exec('begin read only;')
  try{return await one('select public.moa_pilot_daily() as value')}
  finally{await db.exec('rollback;')}
}
try{
  await db.exec(`
    set time zone 'America/Los_Angeles';
    create or replace function public.current_hris_user_id() returns uuid language sql stable as
      $$select nullif(current_setting('test.actor',true),'')::uuid$$;
    create table public.payroll_access_scopes(id uuid primary key,kind text,business_unit_id uuid);
    insert into public.payroll_access_scopes values ('${uid(51)}','business_unit','${bu}');
    create function private.payroll_time_permission(uuid,text) returns boolean language sql stable as
      $$select $1='${uid(51)}' and $2='view' and current_setting('test.pay',true)='yes'$$;
  `)
  await db.exec(migration('20261218083200_moa_volunteer_comparison'))
  await db.exec(migration('20261218085000_moa_pilot_daily'))
  await tablet()
  await assert.rejects(daily(),/permission denied/)
  await assert.rejects(db.query('select * from moa_trial.daily_log'),/permission denied/)
  await assert.rejects(db.query("select moa_trial.kiosk_before_daily(null,'status',null,null,false)"),/permission denied/)
  await admin()
  await assert.rejects(db.query('select * from moa_trial.daily_log'),/permission denied/)
  await assert.rejects(db.query("select moa_trial.manage_before_daily('status',null,false)"),/permission denied/)
  await assert.rejects(daily(),/Scoped/)
  await role('HR Staff')
  await assert.rejects(daily(),/Scoped/)
  await db.exec(`set test.scope='${bu}'`)
  await role('Admin')
  await assert.rejects(daily(),/Scoped/)
  await role('HR Staff')
  assert.deepEqual((await daily()).days,[])
  await assert.rejects(daily('pause'),/No active/)
  const pair=await one("select public.moa_pilot_admin() as value")
  const issue=await one("select public.moa_pilot_admin('issue',$1) as value",[pair.revision])
  await tablet()
  assert.ok((await one('select public.moa_pilot_check($1,$2) as value',[key,issue.code])).active)
  await admin()
  const opened=await hr('start',null,true)
  assert.ok(Date.parse(opened.asOf)<Date.parse(opened.until))
  assert.equal(opened.paused,false)
  const fresh=await readOnly()
  assert.equal(fresh.canReviewPay,false)
  assert.equal(fresh.canResume,true)
  assert.equal(fresh.paused,false)
  assert.equal(fresh.days.length,1)
  const day=fresh.days[0].date
  const blank={queueMax:null,missing:null,duplicates:null,payroll:null,wrongTests:null,wrongAccepted:null,
    replayTests:null,replayAccepted:null,escapes:null}
  assert.deepEqual(fresh.days[0],{date:day,completed:0,incomplete:0,inProgress:0,retried:0,totalSeconds:0,
    updatedAt:null,observations:blank})
  for(const input of [null,{},[],{name:'Sam'},{missing:false},{duplicates:-1},{missing:0.5},
    {queueMax:10000},{replayTests:0,replayAccepted:0},{wrongTests:1,wrongAccepted:2},{wrongAccepted:0},
    {queueMax:'2'},{missing:[1]}])await assert.rejects(save(fresh,input),/Invalid|accepted/)
  await assert.rejects(save(fresh,{payroll:null}),/Timekeeping/)
  await assert.rejects(save(fresh,{payroll:1}),/Timekeeping/)
  await assert.rejects(save(fresh,{queueMax:1},'1999-01-01'),/Invalid/)
  await assert.rejects(save(fresh,{queueMax:1},'2999-01-01'),/Invalid/)
  await assert.rejects(daily('save',day,{queueMax:1}),/changed/)
  await assert.rejects(daily('resume',null,{investigated:false},fresh.revision),/Invalid/)
  await assert.rejects(daily('resume',null,{investigated:true,other:1},fresh.revision),/Invalid/)
  await assert.rejects(daily('start'),/Invalid/)
  await assert.rejects(daily(null),/Invalid/)
  const safe=await save(fresh,{queueMax:0,missing:2,duplicates:1,wrongTests:1,wrongAccepted:0})
  assert.notEqual(fresh.revision,safe.revision)
  assert.equal(safe.paused,false)
  await assert.rejects(save(fresh,{missing:1}),/changed/)
  await assert.rejects(pause(fresh),/changed/)
  const changed=await save(safe,{queueMax:null,replayTests:2})
  assert.deepEqual(changed.days[0].observations,{...blank,missing:2,duplicates:1,wrongTests:1,wrongAccepted:0,replayTests:2})
  await assert.rejects(save(changed,{wrongTests:null}),/accepted/)
  assert.ok(changed.days[0].updatedAt)

  const invite=async i=>hr('invite',uid(i),true)
  const startEnrollment=inv=>kiosk('enroll',inv.invitation,null,true)
  const alpha=await invite(1),beta=await invite(2),gamma=await invite(3)
  await tablet()
  const first=await startEnrollment(alpha)
  const activated=await kiosk('confirm',null,first.ticket)
  const punch=()=>kiosk('punch',activated.testId,null,true)
  const t1=await punch()
  assert.ok((await kiosk('retry',null,t1.ticket)).ok)
  assert.ok((await kiosk('confirm',null,t1.ticket)).ok)
  const interrupted=await punch()
  const pending=await startEnrollment(beta)
  await admin()
  const active=await daily()
  const initial=active.days.at(-1)
  assert.equal(initial.completed,1)
  assert.equal(initial.inProgress,1)
  assert.equal(initial.retried,1)
  assert.equal(initial.incomplete,0)
  assert.equal(active.revision,changed.revision)
  const paused=await save(active,{wrongAccepted:1})
  assert.equal(paused.paused,true)
  assert.equal(paused.days.at(-1).inProgress,0)
  assert.equal(paused.days.at(-1).incomplete,1)
  const held=await hr()
  assert.equal(held.paused,true)
  assert.equal(held.members.length,2)
  assert.equal(held.members.some(m=>m.id===pending.slot),false)
  assert.ok(held.people.some(p=>p.id===uid(2)))
  await assert.rejects(invite(4),/paused/)
  await db.exec('reset role')
  assert.equal(await count('shares'),1)
  assert.equal(await count('members'),2)
  await tablet()
  const status=await kiosk()
  assert.equal(status.ok,true)
  assert.equal(status.paused,true)
  assert.deepEqual(status.slots,[first.slot])
  assert.equal(status.until,opened.until)
  assert.deepEqual(await kiosk('status',null,null,false,'b'.repeat(64)),{ok:false})
  for(const check of [punch,()=>startEnrollment(gamma),()=>kiosk('retry',null,interrupted.ticket),
    ()=>kiosk('confirm',null,interrupted.ticket),()=>kiosk('confirm',null,pending.ticket)]){
    assert.deepEqual(await check(),{ok:false,paused:true})
  }
  await admin()
  await role('HR Staff',41)
  const latch=await save(paused,{wrongAccepted:0})
  assert.equal(latch.paused,true)
  assert.equal(latch.canResume,false)
  await assert.rejects(resume(latch),/opener/)
  await role('HR Manager',41)
  await assert.rejects(daily('resume',null,null,latch.revision),/Invalid/)
  assert.equal((await resume(latch)).paused,false)
  await assert.rejects(resume(latch),/changed/)
  assert.equal((await hr()).paused,false)
  await tablet()
  assert.equal((await kiosk('confirm',null,interrupted.ticket)).ok,false)
  assert.equal((await kiosk('confirm',null,pending.ticket)).ok,false)
  assert.equal((await startEnrollment(beta)).ok,false)
  const stillInvited=await startEnrollment(gamma)
  assert.ok(stillInvited.ok)
  assert.ok((await kiosk('cancel',null,stillInvited.ticket)).ok)
  const next=await punch()
  assert.equal(next.action,'out')
  assert.ok((await kiosk('confirm',null,next.ticket)).ok)
  await admin()
  await invite(2)
  await role('HR Staff')
  let current=await daily()
  for(const values of [{replayAccepted:1},{escapes:1},{escapes:2}]){
    const incident=await save(current,values)
    assert.equal(incident.paused,true)
    current=await resume(incident)
    assert.equal(current.paused,false)
  }
  await db.exec("set test.pay='yes'")
  const payrollHold=await save(current,{payroll:1})
  assert.equal(payrollHold.paused,true)
  assert.equal(payrollHold.days.at(-1).observations.payroll,1)
  await db.exec("set test.pay='no'")
  assert.equal((await daily()).days.at(-1).observations.payroll,null)
  await assert.rejects(save(payrollHold,{payroll:0}),/Timekeeping/)
  const otherUpdate=await save(payrollHold,{queueMax:5})
  assert.equal(otherUpdate.days.at(-1).observations.payroll,null)
  await db.exec("set test.pay='yes'")
  const resumed=await resume(otherUpdate)
  assert.equal(resumed.days.at(-1).observations.payroll,1)
  assert.equal((await save(resumed,{queueMax:3})).paused,false)
  const manual=await pause(await daily())
  assert.equal(manual.paused,true)
  await assert.rejects(pause(manual),/already paused/)
  current=await resume(manual)
  assert.equal(current.paused,false)

  // Deliberately exceed the activity feed's limit. Include a cross-midnight
  // retry, an empty date, a timed-out ticket and a scoped-out employee.
  await privileged(`
    update moa_trial.window set opened_at=('${day}'::date-3)::timestamp at time zone 'Asia/Manila';
    update moa_trial.members set consent_at=(select opened_at from moa_trial.window),
      activated=(select opened_at from moa_trial.window) where id='${first.slot}';
    delete from moa_trial.attempts;
    insert into moa_trial.attempts(member,action,started,deadline,tries,confirmed,closed)
    select '${first.slot}',case when i%2=1 then 'in' else 'out' end,t,t+interval '5 minutes',1,t+interval '8.5 seconds',true
    from generate_series(1,110) i cross join lateral
      (select opened_at+i*interval '2 minutes' t from moa_trial.window) s;
    insert into moa_trial.attempts(member,action,started,deadline,tries,confirmed,closed)
    select '${first.slot}','in',t,t+interval '5 minutes',2,t+interval '9 seconds',true
    from (select opened_at+interval '23 hours 59 minutes 58 seconds' t from moa_trial.window) s;
    insert into moa_trial.attempts(member,action,started,deadline,tries,closed)
    select '${first.slot}','out',opened_at+interval '2 days',opened_at+interval '2 days 5 minutes',2,false from moa_trial.window;
    insert into moa_trial.members(employee,invited_by,invited_at,consent_at,activated,access_hash)
    select '${uid(14)}','${uid(40)}',opened_at,opened_at,opened_at,'hidden' from moa_trial.window;
    insert into moa_trial.attempts(member,action,started,deadline,tries,confirmed,closed)
    select id,'in',activated,activated+interval '5 minutes',2,activated+interval '2 seconds',true
    from moa_trial.members where employee='${uid(14)}';
  `)
  const report=await readOnly()
  assert.equal(report.days.length,4)
  assert.equal(report.days.at(-1).date,day)
  assert.deepEqual(report.days.map(d=>[d.completed,d.incomplete,d.inProgress,d.retried,d.totalSeconds]),
    [[111,0,0,1,944],[0,0,0,0,0],[0,1,0,1,0],[0,0,0,0,0]])
  assert.deepEqual(report.days[1].observations,blank)
  assert.equal(report.days.at(-1).observations.queueMax,3)
  assert.equal((await hr()).events.length,100)
  for(const secret of [activated.testId,first.share,first.ticket,first.slot,uid(1),'Demo','hidden',alpha.invitation])
    assert.ok(!JSON.stringify(report).includes(secret))
  const previous=await save(report,{missing:0},report.days[0].date)
  assert.equal(previous.days[0].observations.missing,0)
  assert.equal(previous.days.at(-1).observations.missing,2)
  await db.exec('reset role')
  assert.ok(await count('daily_log')>8)
  assert.ok(await one("select bool_and(investigated and paused=false) as value from moa_trial.daily_log where action='resume'"))
  assert.equal(await one("select count(*)::int as value from moa_trial.daily_log where observations->>'wrongAccepted'='1'"),1)
  await admin()
  const onHold=await pause(previous)
  await hr('remove',first.slot,true)
  assert.equal((await daily()).days[0].completed,0)
  await tablet()
  assert.equal((await kiosk()).slots.includes(first.slot),false)
  await admin()
  await hr('end',null,true)
  assert.deepEqual((await daily()).days,[])
  await db.exec('reset role')
  assert.equal(await count('daily_log'),0)
  await admin()
  await hr('start',null,true)
  await assert.rejects(resume(onHold),/changed/)
  const again=await daily()
  assert.equal(again.paused,false)
  assert.notEqual(again.revision,onHold.revision)
  await save(again,{missing:0})
  await privileged("update moa_trial.window set until_at=now()-interval '1 second'")
  assert.deepEqual((await daily()).days,[])
  await assert.rejects(pause(again),/No active/)
  await privileged('select moa_trial.sweep()')
  await db.exec('reset role')
  assert.equal(await count('daily_log'),0)
  await admin()
  await hr('start',null,true)
  await pause(await daily())
  const device=await one('select public.moa_pilot_admin() as value')
  await one("select public.moa_pilot_admin('release',$1) as value",[device.revision])
  await db.exec('reset role')
  assert.equal(await count('daily_log'),0)
  assert.equal(await count('window'),0)
  console.log('PASS: scoped MOA daily report, Manila dates, full rollup, retries, validation, payroll visibility, holds, replay denial, audit, withdrawal and cleanup.')
} catch(e){console.error(e.message,e.where||'',e.position||'',e.stack?.split('\n').slice(-5).join('\n'));process.exitCode=1}
finally{await db.close()}
