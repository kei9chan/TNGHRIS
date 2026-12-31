import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';

const sql=fs.readFileSync('supabase/migrations/20261231224500_schedule_followup.sql','utf8');
const db=new PGlite();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const emp=id(1),other=id(2),mgr=id(3);
const setup=fs.readFileSync('tests/schedulePresetVisibilityTest.mjs','utf8').match(/await db.exec\(`([\s\S]*?)`\);/)[1];
await db.exec(setup);
await db.exec(`
 create role service_role;
 alter table hris_users add column email text,add column is_duplicate boolean default false;
 insert into hris_users(id,role,reports_to,email) values
 ('${mgr}','Manager',null,'manager@example.invalid'),('${emp}','Employee','${mgr}','one@example.invalid'),('${other}','Employee','${mgr}','two@example.invalid');
 create table schedule_compliance.tasks(manager_id uuid,week date,deadline timestamptz,completed_at timestamptz);
 create table schedule_compliance.deliveries(id uuid default gen_random_uuid(),manager_id uuid,week date,recipient_id uuid,event text,event_key text unique,status text default 'pending',lease uuid,lease_until timestamptz,updated_at timestamptz,payload jsonb,error text);
 create function schedule_compliance.refresh_task(m uuid,w date) returns jsonb language sql as $$select '{}'::jsonb$$;
 create table cases(employee uuid,week date,exempt boolean default false,frozen boolean default false,publication text default 'Draft',submission text);
 insert into cases(employee,week) select h.id,date_trunc('week',now() at time zone 'Asia/Manila')::date+i from hris_users h cross join (values(0),(7)) w(i) where reports_to is not null;
 create or replace function schedule_compliance.snapshot(m uuid,w date) returns jsonb language sql as $$
 select jsonb_build_object('employees',coalesce(jsonb_agg(jsonb_build_object('id',c.employee,'exempt',c.exempt,'frozen',c.frozen,'publication',c.publication,'submission',c.submission,'selfSubmit',true)),'[]')) from public.cases c join public.hris_users h on h.id=c.employee where c.week=w and h.reports_to=m::text$$;
`);
const section=(a,b)=>sql.slice(sql.indexOf(a),sql.indexOf(b,sql.indexOf(a)));
await db.exec(section('create function schedule_compliance.needs_submission','do $patch$')+
 section('create function schedule_compliance.daily_actions','-- Keep explicit')+
 section('create or replace function public.queue_schedule_compliance_reminders','-- One-time')+
 section('create function public.redeem_schedule_digest','revoke all on function schedule_compliance.dispatch_daily'));
const query=async q=>(await db.query(q)).rows[0].result;
const monday="date_trunc('week',now() at time zone 'Asia/Manila')::date";
const need=()=>query(`select schedule_compliance.needs_submission('${emp}','${mgr}',${monday}) result`);
const hold=e=>query(`select schedule_compliance.earlier_review('${e}','${mgr}',${monday}+7) is not null result`);
const update=changes=>db.exec(`update cases set ${changes} where employee='${emp}' and week=${monday}`);
assert.equal(await need(),true);assert.equal(await hold(emp),true);
await update("submission='Pending'");assert.equal(await need(),false);
await db.exec(`insert into schedule_compliance.submissions(employee_id,manager_id,week,status) values('${emp}','${mgr}',${monday},'Pending');
 update cases set publication='Published' where employee='${other}'`);
assert.equal(await hold(emp),true);assert.equal(await hold(other),false);
await db.exec("update schedule_compliance.submissions set status='Approved'");
await update("submission='Approved'");assert.equal(await hold(emp),false);
await update("submission='Rejected'");assert.equal(await need(),true);
for(const condition of ['exempt=true','frozen=true',"publication='Published'","publication='Awaiting HR review'"]){
 await update(condition);assert.equal(await need(),false);
 await update("exempt=false,frozen=false,publication='Draft'");
}
assert.equal(await query('select public.queue_schedule_compliance_reminders() result'),3);
assert.equal(await query('select public.queue_schedule_compliance_reminders() result'),0);
const redeem=async who=>{
 await db.exec(`update schedule_compliance.deliveries set status='sending',lease='${id(10)}',lease_until=now()+interval '1 minute' where recipient_id='${who}'`);
 return query(`select public.redeem_schedule_digest('${id(10)}') result`);
};
const claim=await redeem(emp);
assert.equal(claim.actions.length,2);
assert.equal(await query(`select public.redeem_schedule_digest('${id(10)}') result`),null);
assert.equal(await redeem(other),null);
await update("submission='Pending'");assert.equal(await redeem(emp),null);
await db.close();
const code=ts.transpileModule(fs.readFileSync('supabase/functions/schedule-daily/index.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
let handler,redeemed=false,sends=0,finished=false;
vm.runInNewContext(code,{exports:{},Response,AbortSignal,Deno:{serve:f=>handler=f,env:{get:()=> 'test'}},fetch:async(url,options)=>{
 const payload=JSON.parse(options.body);
 if(url.endsWith('redeem_schedule_digest')){
  const result=redeemed?null:claim;redeemed=true;return Response.json(result);
 }
 if(url.endsWith('/emails')){
  sends++;
  assert.deepEqual(payload.to,['one@example.invalid']);
  assert.ok(!payload.text.includes(emp));
  for(const a of claim.actions)assert.ok(payload.text.includes('?scheduleWeek='+a.week+'#my-schedule-submission'));
  assert.equal(options.headers['Idempotency-Key'],'schedule-daily/'+claim.id);
  return Response.json({id:'accepted'});
 }
 if(url.endsWith('finish_schedule_compliance_email')){finished=payload.p_provider==='accepted';return new Response(null,{status:204});}
 throw Error('Unexpected request');
}});
const fire=ticket=>handler(new Request('https://example.invalid',{method:'POST',body:JSON.stringify({ticket})}));
assert.equal((await fire('bad')).status,401);
await fire(id(10));await fire(id(10));assert.equal(sends,1);assert.ok(finished);
console.log('PASS daily reminders, scoped holds, closed and frozen weeks, revision, retries, single redemption and private email links.');
