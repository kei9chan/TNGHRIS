// Disposable database only. Use the installed comparison and proposal checks with simulated identities.
import {readFileSync,readdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
const dir='supabase/migrations/';
const read=p=>readFileSync(p,'utf8');
const source=read(dir+'20260906074753_payroll_comparison_pilot_phase9.sql');
const migration=read(process.argv[2]||dir+readdirSync(dir).find(p=>p.endsWith('_payroll_pilot_progress.sql')));
const db=new PGlite();
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const uid=n=>"'"+id(n)+"'";
const run=(scope=id(1),month='2020-12-01')=>db.query(
  'select public.get_payroll_pilot_progress($1,$2) data',[scope,month]).then(r=>r.rows[0].data);
const deny=p=>assert.rejects(p,e=>e.code==='42501');
const portion=(start,end)=>{const i=source.indexOf(start),j=source.indexOf(end,i);assert(i>=0&&j>i);return source.slice(i,j)};
const fixture=cmd=>db.exec('reset role;'+cmd+';set role authenticated');
const flag=(k,v)=>db.query('select set_config($1,$2,false)',['fixture.'+k,v]);
const pair=[{from:'2020-11-11',to:'2020-11-25',releaseDate:'2020-12-05'},{from:'2020-11-26',to:'2020-12-10',releaseDate:'2020-12-20'}];
try{
 await db.exec(`
 create schema auth;create schema private;create role anon;create role authenticated;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('fixture.actor',true),'')::uuid$$;
 create function private.payroll_actor_id() returns uuid language sql as $$select auth.uid()$$;
 create function private.payroll_gross_permission(uuid,text) returns boolean language sql as $$select auth.uid()=${uid(2)}::uuid and $2='view'$$;
 create function private.payroll_time_permission(uuid,text) returns boolean language sql as $$select current_setting('fixture.no_time',true) is distinct from 'yes'$$;
 create function private.workflow_user_has_role(uuid,text) returns boolean language sql as $$select $1=${uid(3)}::uuid and $2='Finance Staff'$$;
 create function public.get_normal_payroll_periods(uuid,int) returns jsonb language sql as $$select current_setting('fixture.periods')::jsonb$$;
 create table public.hris_users(id uuid primary key);
 create table public.payroll_access_scopes(id uuid primary key,kind text,name text,processing_mode text);
 create table public.payroll_net_runs(id uuid primary key,scope_id uuid,date_from date,date_to date,source_snapshot jsonb);
 create table public.payroll_approval_runs(id uuid primary key,scope_id uuid,net_run_id uuid,special_run_id uuid,source_snapshot jsonb,mode text,submitted_at timestamptz);
 create table public.payroll_output_processes(id bigserial,scope_id uuid,code text,owner_id uuid,process_ref text);
 create function private.payroll_approval_state(uuid) returns jsonb language plpgsql as $$
 begin
   if current_setting('fixture.restricted',true)='yes' then raise exception 'Restricted employee' using errcode='42501';end if;
   return (select jsonb_build_object('id',id,'scopeId',scope_id,'source',source_snapshot,'current',current_setting('fixture.stale',true) is distinct from 'yes',
     'step',coalesce(current_setting('fixture.step',true)::int,6),'mode',mode,'paid',false,'returned',current_setting('fixture.returned',true) is not distinct from 'yes')
     from public.payroll_approval_runs where id=$1);
 end $$;
 insert into public.hris_users values${[2,3,4,5,6,7].map(n=>'('+uid(n)+')').join(',')};
 insert into public.payroll_access_scopes values(${uid(1)},'business_unit','Gootopia - SM MOA','off'),(${uid(9)},'business_unit','Other','shadow');
 ${portion('create table public.payroll_comparisons','create table public.payroll_pilot_activations')}
 ${portion('create function private.payroll_comparison_ready','create function public.accept_payroll_comparison')}
 ${portion('create function private.payroll_pilot_dates','create function public.propose_payroll_pilot')}
 ${portion('create function private.payroll_check_proposal','create function public.approve_payroll_pilot')}
 begin;${migration}
 commit;set role anon;`);
 await deny(run());await db.exec('reset role;set role authenticated');await deny(run());
 await flag('actor',id(3));await deny(run());await flag('actor',id(2));await deny(run(id(9)));
 await flag('no_time','yes');await deny(run());await flag('no_time','no');
 await assert.rejects(run(id(1),'2020-12-03'),/contribution month/);
 for(const periods of [[pair[0]],[pair[1],pair[1]],pair.concat(pair)]){
   await flag('periods',JSON.stringify(periods));await assert.rejects(run(),/calendar|configured/);
 }
 await flag('periods',JSON.stringify(pair));
 const empty=await run();assert.equal(empty.mode,'off');assert.equal(empty.linked,null);
 assert(empty.periods.every(x=>x.run===null));assert.deepEqual(empty.procedures,[]);
 await fixture(`update payroll_access_scopes set processing_mode='shadow';
 insert into payroll_approval_runs values(${uid(33)},${uid(1)},null,${uid(34)},'{"kind":"special"}','shadow',now())`);
 for(const [i,p] of pair.entries()){
   const raw=JSON.stringify({...p,version:1,kind:'regular',employeeName:'Private Name',hash:'source'});
   const net=JSON.stringify({review:{payDate:p.releaseDate,contributionMonth:'2020-12-01',cutoff:String(i+1),previousRunId:i?id(10):''}});
   await fixture(`insert into payroll_net_runs values(${uid(10+i)},${uid(1)},'${p.from}','${p.to}','${net}');
    insert into payroll_approval_runs values(${uid(20+i)},${uid(1)},${uid(10+i)},null,'${raw}','shadow','2020-12-21'),
    (${uid(40+i)},${uid(1)},${uid(10+i)},null,'${raw}','live','2020-12-22');
    insert into payroll_comparisons values(${uid(30+i)},${uid(20+i)},${uid(1)},'source','[{},{}]','{}',
       '[{"resolved":true,"difference":"0","amount":"32460.27"},{"resolved":true,"difference":"-0.01"}]','input',${uid(3)},now());
    insert into payroll_comparison_acceptances values(${uid(30+i)},'hr',${uid(4)},'private note',now()),(${uid(30+i)},'finance',${uid(5)},'private note',now())`);
 }
 const both=await run();assert(both.linked);
 assert(both.periods.every(x=>x.run.matches&&x.run.step===6&&x.run.comparison.hr&&x.run.comparison.finance&&x.run.comparison.differences===1));
 assert.doesNotMatch(JSON.stringify(both),/32460|Private Name|private note|actor|employee|hash|source|amount/i);
 await flag('restricted','yes');await deny(run());await flag('restricted','no');
 for(const [k,value,restore] of [['stale','yes','no'],['returned','yes','no'],['step','5','6']]){
   await flag(k,value);assert((await run()).periods.every(x=>!x.run.comparison.ready&&!x.run.comparison.hr));await flag(k,restore);
 }
 await fixture(`update payroll_net_runs set source_snapshot=jsonb_set(source_snapshot,'{review,previousRunId}','"wrong"') where id=${uid(11)}`);
 assert.equal((await run()).linked,false);
 await fixture(`update payroll_net_runs set source_snapshot=jsonb_set(source_snapshot,'{review,previousRunId}','"${id(10)}"') where id=${uid(11)};
 insert into payroll_output_processes(scope_id,code,owner_id,process_ref)
 select ${uid(1)},code,${uid(3)},'sample' from unnest(array['bank','sss','philhealth','pagibig','special_pay','1601_c','1604_c','2316']) code`);
 const refs=JSON.stringify(Object.fromEntries(['handoverRef','legacyStoppedRef','taxOpeningRef','contributionOpeningRef','loanOpeningRef','inFlightPaymentsRef','coverageRef'].map(k=>[k,'evidence'])));
 const proof=`${uid(1)},${uid(30)},${uid(31)},'2020-12-11','2020-12-25','${refs}'`;
 await fixture(`insert into payroll_pilot_proposals values(${uid(50)},${proof},private.payroll_pilot_proof(${proof}),${uid(3)},now());
   insert into payroll_pilot_decisions values(${uid(50)},${uid(6)},'decision',now()),(${uid(50)},${uid(7)},'decision',now())`);
 const ok=await run();assert.deepEqual(ok.proposal,{current:true,votes:2});assert.equal(ok.procedures.length,8);
 await fixture(`insert into payroll_output_processes(scope_id,code,owner_id,process_ref) values(${uid(1)},'bank',${uid(4)},'changed')`);
 const changed=await run();assert.equal(changed.proposal.current,false);assert.equal(changed.procedures.length,7);
 await fixture(`insert into payroll_comparisons values(${uid(32)},${uid(21)},${uid(1)},'source','[{}]','{}',
      '[{"resolved":false,"difference":"-0.01"}]','newer',${uid(3)},now()+interval '1 day')`);
 const next=await run();assert.equal(next.periods[1].run.comparison.unresolved,1);assert.equal(next.proposal,null);
 assert(!next.periods[1].run.comparison.finance);
 await fixture(`insert into payroll_approval_runs select ${uid(60)},scope_id,net_run_id,null,source_snapshot||'{"version":2}',mode,now() from payroll_approval_runs where id=${uid(20)}`);
 const newer=(await run()).periods[0].run;assert.equal(newer.version,2);assert.equal(newer.comparison,null);
 await fixture(`update payroll_access_scopes set name='Gootopia - SM MOA'`);await deny(run());
 console.log('PASS isolated pilot calendar, scope and employee denial, whole month, latest version, source changes, independent signoffs, link, owner and proposal invalidation');
} catch(e){console.error(e.message,e.where||'',e.stack?.slice(0,390));process.exitCode=1}finally{await db.close()}
