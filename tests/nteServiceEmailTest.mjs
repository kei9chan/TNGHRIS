import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';

const temp=await mkdtemp(resolve(tmpdir(),'nte-service-test-'));
await build({entryPoints:['server/nteServiceEmail.ts'],outfile:temp+'/email.mjs',bundle:true,platform:'node',format:'esm'});
const {serviceMessage,servicePayload,deliverServiceEmail}=await import(pathToFileURL(temp+'/email.mjs'));
const db=new PGlite();
const employee='10000000-0000-4000-8000-000000000001',hr='10000000-0000-4000-8000-000000000002',head='10000000-0000-4000-8000-000000000003';
const unit='20000000-0000-4000-8000-000000000001',department='30000000-0000-4000-8000-000000000001';
const id=i=>`40000000-0000-4000-8000-${String(i).padStart(12,'0')}`;
await db.exec(`
create schema private;create schema auth;create schema net;create schema cron;
create role anon;create role authenticated;create role service_role;
create table public.hris_users(id uuid primary key,email text,first_name text,status text,is_duplicate boolean,business_unit_id uuid,department_id uuid,reports_to text);
create table public.roles(id text primary key,is_active boolean);
create table public.user_roles(user_id uuid,role_id text,is_active boolean);
create table public.org_chart_assignments(user_id uuid,department_id uuid,business_unit_id uuid,organizational_level text,is_approved boolean,effective_from date,effective_until date);
create table public.ntes(id uuid primary key,recipient_employee_id uuid,nte_code text,nte_number text,body text,approval_version int,status text);
create table private.nte_receipts(nte_id uuid primary key,received_at timestamptz);
create table private.nte_followup_recipients(singleton boolean,hr_email text,copy_email text);
create table private.nte_email_deliveries(kind text,status text,error_code text);
create table public.notifications(user_id text,type text,title text,message text,link text,related_entity_id text,dedupe_key text unique);
create table private.test_events(id serial primary key,nte_id uuid,event text,details jsonb,dedupe_key text unique);
create table net.requests(id bigserial,url text,body jsonb);
create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language plpgsql as $$declare r bigint;begin insert into net.requests(url,body) values(url,body) returning id into r;return r;end$$;
create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.user',true),'')::uuid$$;
create function public.current_hris_user_id() returns uuid language sql as $$select auth.uid()$$;
create function private.can_issue_nte() returns boolean language sql as $$select auth.uid()='${hr}'::uuid$$;
create function private.can_view_nte(uuid) returns boolean language sql as $$select auth.uid() in ('${hr}'::uuid,'${employee}'::uuid)$$;
create function private.resolve_direct_manager_id(uuid) returns uuid language sql as $$select reports_to::uuid from public.hris_users where id=$1$$;
create function private.nte_event(uuid,text,jsonb,text default null) returns void language sql as $$insert into private.test_events(nte_id,event,details,dedupe_key) values($1,$2,$3,$4) on conflict do nothing$$;
insert into public.hris_users values('${employee}','employee@example.test','Maria','Active',false,'${unit}','${department}','${head}'),('${hr}','hr@example.test','HR','Active',false,null,null,null),('${head}','head@example.test','Head','Active',false,'${unit}','${department}',null);
insert into public.roles values('HR Manager',true);insert into public.user_roles values('${hr}','HR Manager',true);
insert into private.nte_followup_recipients values(true,'hr@example.test','bod@example.test');
`);
await db.exec(await readFile('supabase/migrations/20261203204657_nte_service_email_pdf.sql','utf8'));
await db.exec(await readFile('supabase/migrations/20261203220431_nte_service_email_existing_worker.sql','utf8'));
await db.exec(`update private.nte_service_email_settings set enabled=true;select set_config('test.user','${hr}',false);`);
const query=async(sql,args=[])=> (await db.query(sql,args)).rows;
const rpc=async(name,args)=>{try{return {data:(await query(`select public.${name}(${Object.keys(args).map((k,i)=>`${k}=>$${i+1}`).join(',')}) result`,Object.values(args).map(v=>v&&typeof v==='object'?JSON.stringify(v):v)))[0].result,error:null};}catch(error){return {data:null,error};}};
const call=async(name,args)=>{const r=await rpc(name,args);if(r.error)throw r.error;return r.data;};
async function queue(i){await query('insert into public.ntes values($1,$2,$3,$3,$4,1,$5)',[id(i),employee,`NTE-${i}`,'<h1>Original served notice</h1><p>Explain the incident.</p>','Issued']);await query('insert into private.nte_receipts values($1,$2)',[id(i),'2026-12-03T17:30:00Z']);await db.exec('select private.dispatch_nte_service_emails()');return (await query('select token from private.nte_service_emails where nte_id=$1',[id(i)]))[0].token;}
const pdf=Buffer.from('%PDF-1.7\nfixture\n%%EOF');let renders=0,sends=[];
const options={render:async()=>{renders++;return pdf;},from:'HR <hr@example.test>',key:'test-key',fetcher:async(url,request)=>{sends.push(request);return Response.json({id:'provider-fixture'});}};
let token=await queue(1);
await query('insert into private.nte_receipts values($1,now()) on conflict do nothing',[id(1)]);
assert.equal((await query('select count(*)::int n from private.nte_service_emails'))[0].n,1);
assert.equal((await deliverServiceEmail({rpc},token,options)).status,'sent');
assert.equal((await deliverServiceEmail({rpc},token,options)).status,'unavailable');
assert.equal(sends.length,1);assert.equal(renders,1);
const sent=JSON.parse(sends[0].body);
assert.equal(sent.subject,'Confidential | Notice to Explain');
assert.match(sent.text,/Dear Maria,/);assert.match(sent.text,/served to you on December 4, 2026/);
assert.deepEqual(sent.cc,['head@example.test','hr@example.test']);
assert.equal(Buffer.from(sent.attachments[0].content,'base64').toString(),pdf.toString());
await query('update public.ntes set body=$2,status=$3 where id=$1',[id(1),'CHANGED','Issued']);
assert.equal((await query('select snapshot->>\'html\' html from private.nte_service_emails where nte_id=$1',[id(1)]))[0].html,'<h1>Original served notice</h1><p>Explain the incident.</p>');
await assert.rejects(()=>call('retry_nte_service_email',{p_nte_id:id(1)}),/Only a failed/);
const events=await query('select details from private.test_events where nte_id=$1 and event=$2',[id(1),'Served NTE email accepted by provider']);
assert.equal(events[0].details.status,'sent');assert.ok(events[0].details.sentAt);assert.deepEqual(events[0].details.cc,sent.cc);
// Directors are not copied even if they are this employee's reporting head.
await db.exec(`insert into public.roles values('Board of Director',true);insert into public.user_roles values('${head}','Board of Director',true);`);
assert.deepEqual((await query('select private.nte_service_recipients($1) r',[employee]))[0].r.cc,['hr@example.test']);
await db.exec(`delete from public.user_roles where role_id='Board of Director'`);

// Ambiguous network result: retry uses identical payload/key, without rendering
// a newly edited notice or using changed sender/recipient data.
token=await queue(2);sends=[];renders=0;
assert.equal((await deliverServiceEmail({rpc},token,{...options,fetcher:async(url,req)=>{sends.push(req);throw Error('network timeout');}})).status,'failed');
assert.equal((await query('select count(*)::int n from public.notifications'))[0].n,1);
await query('update public.ntes set body=$2 where id=$1',[id(2),'EDITED AFTER SERVICE']);
await call('retry_nte_service_email',{p_nte_id:id(2)});
token=(await query('select token from private.nte_service_emails where nte_id=$1',[id(2)]))[0].token;
await deliverServiceEmail({rpc},token,{...options,from:'Changed <new@example.test>'});
assert.equal(renders,1);assert.equal(sends.length,2);assert.equal(sends[0].body,sends[1].body);assert.equal(sends[0].headers['Idempotency-Key'],sends[1].headers['Idempotency-Key']);

// Missing routing fails closed, alerts HR, and can be corrected before sending.
await query('update public.hris_users set email=null where id=$1',[head]);token=await queue(3);
assert.equal(await call('claim_nte_service_email',{p_token:token}),null);
assert.match((await call('get_nte_service_email',{p_nte_id:id(3)})).error,/head email/);
await query('update public.hris_users set email=$2 where id=$1',[head,'head@example.test']);
await call('retry_nte_service_email',{p_nte_id:id(3)});

// Expired uncertain provider attempts cannot be resent even by HR.
token=await queue(4);await deliverServiceEmail({rpc},token,{...options,fetcher:async()=>{throw Error('timeout');}});
await query("update private.nte_service_emails set provider_attempt_at=now()-interval '25 hours' where nte_id=$1",[id(4)]);
await assert.rejects(()=>call('retry_nte_service_email',{p_nte_id:id(4)}),/Safe retry window ended/);
assert.equal((await call('get_nte_service_email',{p_nte_id:id(4)})).canRetry,false);

// Employee may download own archived PDF but cannot retry or see CC routing.
await db.exec(`select set_config('test.user','${employee}',false)`);
const own=await call('get_nte_service_email',{p_nte_id:id(1),p_include_pdf:true});assert.equal(own.cc,null);assert.equal(own.canRetry,false);assert.ok(own.attachment.content);
await assert.rejects(()=>call('retry_nte_service_email',{p_nte_id:id(3)}),/Only authorized/);
await db.exec(`select set_config('test.user','${id(99)}',false)`);
await assert.rejects(()=>call('get_nte_service_email',{p_nte_id:id(1)}),/NTE unavailable/);
await db.exec('set role authenticated');
await assert.rejects(()=>query('select public.claim_nte_service_email($1)',[token]),/permission denied/);
await db.exec('reset role');

assert.equal(serviceMessage({firstName:'Maria',servedAt:'2026-12-03T17:30:00Z'}).text,`Dear Maria,\n\nAttached is a copy of the Notice to Explain served to you on December 4, 2026. Please refer to the notice for instructions and the deadline for submitting your written explanation.\n\nIf you fail to submit your written explanation within the period stated in the notice, you will be deemed to have waived your opportunity to submit a written explanation. The Company will then resolve the matter based on the incident report and available evidence.\n\nThank you,\n\nHuman Resources Department`);
assert.throws(()=>servicePayload({number:'test'},Buffer.from('HTML'),'test'),/pdf_invalid/);
await db.close();await rm(temp,{recursive:true,force:true});
console.log('PASS: service trigger, exact copy/date, PDF payload, recipient deduplication, immutable snapshot, idempotent retries, failure alerts, expiration guard and authorization');
