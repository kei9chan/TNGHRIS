// Isolated PostgreSQL fixtures. Never log in to a live employee account.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {build} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';
const dir='supabase/migrations/';
const read=file=>readFileSync(file,'utf8');
const sql=read(dir+'20260906071358_payroll_payments_reports_phase8.sql');
const closeout=read(process.argv[2]||dir+readdirSync(dir).find(s=>s.endsWith('_payroll_closeout.sql')));
const id=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const model=await build({entryPoints:['modules/payroll/closeoutModel.ts'],bundle:true,format:'esm',platform:'node',write:false});
const {summarize}=await import('data:text/javascript;base64,'+Buffer.from(model.outputFiles[0].contents).toString('base64'));
const db=new PGlite();
const call=async (name,...args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as result',args)).rows[0].result;
const fetch=async()=>{
  const snapshot=await call('get_payroll_closeout',id(20));
  summarize(snapshot,id(20)); // Verify the SQL response against the actual UI reader.
  return snapshot;
};
const denied=promise=>assert.rejects(promise,e=>e.code==='42501');
const set=(key,value)=>db.query("select set_config($1,$2,false)",['test.'+key,value]);
const source={kind:'regular',net:'120.10',employees:[{employeeId:id(5),employeeName:'Sample',net:'120.10'}],
  from:'2020-05-11',to:'2020-05-25',payDate:'2020-06-05',editors:[],version:2};
try{
  await db.exec(`
    create schema private;create schema auth;create role anon;create role authenticated;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
    create function public.current_hris_user_id() returns uuid language sql as $$select auth.uid()$$;
    create function private.payroll_actor_id() returns uuid language sql as $$select auth.uid()$$;
    create function private.payroll_gross_permission(uuid,text) returns boolean language sql as $$select $1='${id(1)}'::uuid and auth.uid() in ('${id(2)}','${id(3)}')$$;
    create function private.workflow_user_has_role(uuid,text) returns boolean language sql as $$select $1='${id(2)}'::uuid$$;
    create function public.check_payroll_operation(text,uuid,text) returns boolean language sql as $$select auth.uid()='${id(2)}'::uuid$$;
    create function private.payroll_bank_hash(uuid) returns text language sql as $$select 'test-hash'$$;
    create table public.payroll_access_scopes(id uuid primary key,name text,kind text,processing_mode text);
    create table public.hris_users(id uuid primary key);
    create table public.payroll_approval_runs(id uuid primary key,scope_id uuid,net_run_id uuid,special_run_id uuid,
      mode text,source_snapshot jsonb,settlement_key text);
    create table public.payroll_payment_verifications(id uuid primary key);
    create table public.payroll_disbursements(id uuid primary key,scope_id uuid,run_id uuid,settlement_key text,paid_on date,recorded_at timestamptz,amount numeric);
    create table public.payroll_released_payslips(id uuid primary key,run_id uuid,employee_id uuid,released_at timestamptz);
    create table public.payroll_loan_postings(id uuid primary key,disbursement_id uuid,employee_id uuid,amount numeric,account_ref text,ledger_id uuid);
    create table public.payroll_loan_ledger(id uuid primary key,employee_id uuid,account_ref text,balance numeric,revision int);
    create function private.payroll_approval_state(p uuid) returns jsonb language plpgsql as $$
    begin
      if current_setting('test.denied',true)='yes' then raise exception 'Employee scope' using errcode='42501'; end if;
      return (select jsonb_build_object('id',id,'scopeId',scope_id,'mode',mode,'source',source_snapshot,
        'step',coalesce(current_setting('test.step',true)::int,6),'returned',current_setting('test.returned',true)='yes',
        'current',current_setting('test.stale',true) is distinct from 'yes') from public.payroll_approval_runs where id=p);
    end $$;
    create function private.confirmed_slip_visible(uuid) returns boolean language sql as $$select current_setting('test.visible',true)='yes'$$;
    insert into payroll_access_scopes values('${id(1)}','Gootopia - SM MOA','business_unit','live');
    insert into hris_users values('${id(2)}'),('${id(5)}');
    insert into payroll_payment_verifications values('${id(6)}');
  `);
  await db.query('insert into payroll_approval_runs values($1,$2,$3,null,$4,$5,$6)',[id(20),id(1),id(99),'live',source,'regular']);
  // Use repository tables, position math, event guards, returns, and the actual workspace reader.
  await db.exec(sql.slice(sql.indexOf('create table'),sql.indexOf('do $$')));
  const part=(start,end)=>sql.slice(sql.indexOf('create function '+start),sql.indexOf(end,sql.indexOf('create function '+start)));
  await db.exec(part('private.payroll_payment_position','create function public.create_payroll_payment_batch'));
  await db.exec(part('public.record_payroll_payment_outcome','-- Preserve the installed'));
  await db.exec(part('public.get_payroll_payment_workspace','create function private.payroll_payment_bank_snapshot'));
  await db.exec(part('public.complete_payroll_payment_batch','-- Compatibility endpoint'));
  await db.exec(read('tests/payrollPhase8Guards.sql'));
  await db.exec('begin;'+closeout+'commit;set role anon');
  await denied(fetch());
  await db.exec('reset role;set role authenticated');
  await denied(fetch());await set('actor',id(4));await denied(fetch());
  await set('actor',id(2));await set('returned','no');await set('visible','no');
  await set('step','5');await denied(fetch());await set('step','6');
  await set('returned','yes');await denied(fetch());await set('returned','no');
  await set('denied','yes');await denied(fetch());await set('denied','no');
  await denied(call('get_payroll_closeout',id(90)));
  const first=await fetch();
  assert.equal(first.canRelease,true);assert.equal(first.receipt,null);assert.deepEqual(first.slips,[]);
  assert.equal(first.batch,null);assert.equal(first.rows[0].available,'120.10');
  assert.equal((await db.query("select has_schema_privilege('private','usage') ok")).rows[0].ok,false);
  const fixture=async cmd=>db.exec('reset role;'+cmd+';set role authenticated');
  await fixture(`insert into payroll_payment_batches(id,run_id,scope_id,settlement_key,reference,created_by)
     values('${id(10)}','${id(20)}','${id(1)}','regular','batch-1','${id(2)}');
     insert into payroll_payment_attempts(id,batch_id,scope_id,employee_id,amount,reference,scheduled_on,bank_hash,verification_id,created_by)
     values('${id(11)}','${id(10)}','${id(1)}','${id(5)}',120.10,'reference','2020-06-05','test-hash','${id(6)}','${id(2)}');
     insert into payroll_released_payslips values('${id(12)}','${id(20)}','${id(5)}',now())`);
  const pending=await fetch();
  assert.equal(pending.slips[0].visible,false);assert.equal(pending.attempts[0].amount,'120.10');
  assert.equal(pending.totals.pending,'120.10');assert.equal(pending.rows[0].available,'0.00');
  assert.doesNotMatch(JSON.stringify(pending),/bank_hash|verification_id|source_snapshot|actor_id/);
  await assert.rejects(call('complete_payroll_payment_batch',id(10),'pending'),/Every employee/);
  await set('actor',id(3));const view=await fetch();assert(!view.canRelease&&!view.canRecordOutcome);
  await set('actor',id(2));await set('stale','yes');const stale=await fetch();
  assert(!stale.canRelease && stale.canRecordOutcome);await set('stale','no');
  const outcome=(expected,status,request)=>call('record_payroll_payment_outcome',id(11),expected,status,'2020-06-05','voucher','local evidence',id(request));
  const event=await outcome(0,'confirmed',40);
  assert.equal(await outcome(0,'confirmed',40),event);
  await assert.rejects(outcome(0,'failed',41),/changed/);
  await set('visible','yes');
  const confirmed=await fetch();
  assert.equal(confirmed.receipt,null);assert.equal(confirmed.slips[0].visible,true);
  assert(confirmed.rows[0].complete);assert.equal(confirmed.attempts[0].events.length,1);
  await fixture(`insert into payroll_disbursements values('${id(21)}','${id(1)}','${id(20)}','regular',current_date,now(),120.10);
    insert into payroll_loan_postings values('${id(24)}','${id(21)}','${id(5)}',25,'fixture','${id(23)}')`);
  assert.equal((await fetch()).receipt.amount,'120.10');
  await outcome(event,'returned',42);
  const returned=await fetch();
  assert.equal(returned.attempts[0].status,'returned');assert.equal(returned.rows[0].available,'120.10');
  assert.equal(returned.loanPending,true);assert(returned.receipt);assert(returned.slips[0].visible);
  await fixture(`insert into payroll_loan_ledger values('${id(23)}','${id(5)}','fixture',100,1);
    insert into payroll_payment_attempts(id,batch_id,scope_id,employee_id,amount,reference,scheduled_on,bank_hash,verification_id,created_by,reissue_of)
    values('${id(13)}','${id(10)}','${id(1)}','${id(5)}',120.10,'replacement','2020-06-06','test-hash','${id(6)}','${id(2)}','${id(11)}')`);
  await assert.rejects(call('complete_payroll_payment_batch',id(10),'not yet'),/Every employee/);
  await call('record_payroll_payment_outcome',id(13),0,'confirmed','2020-06-06','verified','reissued',id(43));
  const ready=summarize(await fetch(),id(20));
  assert(ready.canComplete&&!ready.done);
  for(let i=0;i<2;i++)assert.equal(await call('complete_payroll_payment_batch',id(10),'restore'),id(21));
  const restored=await fetch();
  assert(!restored.loanPending && summarize(restored,id(20)).done);
  assert.deepEqual(restored.receipt,returned.receipt);
  await db.exec('reset role');
  assert.deepEqual((await db.query('select kind from payroll_loan_posting_adjustments order by kind')).rows,
    [{kind:'reissue_restore'},{kind:'return_reversal'}]);
  await db.exec('set role authenticated');
  await fixture("update payroll_approval_runs set mode='shadow'");
  const test=await fetch();assert(!test.canRelease&&!test.canRecordOutcome);
  await fixture("update payroll_approval_runs set special_run_id=net_run_id");await denied(fetch());
  await fixture("update payroll_approval_runs set special_run_id=null;update payroll_access_scopes set name='Other'");
  await denied(fetch());
  console.log('PASS isolated payment guards, scope and employee denial, duplicate outcomes, reserved amounts, receipts, loan reversals and separate payslip visibility');
}catch(e){console.error(e.message,e.where||'',e.stack?.split('\n').slice(0,3));process.exitCode=1}
finally{await db.close()}

