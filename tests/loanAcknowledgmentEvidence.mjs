import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import {createServer} from 'node:http';
import {once} from 'node:events';

const db=new PGlite();
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const own=id(1),scope=id(2),reviewer=id(3),outside=id(4);
const rows=[1,2,3,4].map(n=>id(n+10));
const sql=(q,args=[])=>db.query(q,args);
await db.exec(`create schema private;create schema inventory_recon;create role anon;create role authenticated;
create table public.hris_users(id uuid primary key,full_name text);
create table public.payroll_debts(id uuid primary key,record_number text,status text,scope_id uuid);
create table private.loan_acknowledgments(id uuid primary key,debt_id uuid,employee_id uuid,version int,snapshot jsonb,state text,note text,signature text,signer_name text,responded_at timestamptz,consent_text text);
create function inventory_recon.actor() returns uuid language sql as $$select current_setting('test.actor')::uuid$$;
create function private.loan_can_view(uuid) returns boolean language sql as $$select current_setting('test.actor')='${reviewer}' and $1='${scope}'::uuid$$;
create function private.loan_transfer_consent() returns text language sql as $$select 'Current consent'::text$$;`);
await db.exec('create schema telegram_private;create table telegram_private.jobs(entity_id uuid,category text,state text);create table public.payroll_debt_audit(debt_id uuid,action text,actor_id uuid,reason text,after_value jsonb)');
const signSql=readFileSync('supabase/migrations/20261202225847_loan_three_stage_approval_signature_manual_deductions.sql','utf8');
const start=signSql.indexOf('create function public.sign_loan_acknowledgment');
await db.exec(signSql.slice(start,signSql.indexOf('end $$;',start)+7));
const migration=readdirSync('supabase/migrations').find(n=>n.endsWith('_loan_acknowledgment_evidence_form.sql'));
await db.exec(readFileSync('supabase/migrations/'+migration,'utf8'));
await sql('insert into hris_users values($1,$2)',[own,'Fixture Employee']);
await sql('insert into payroll_debts values($1,$2,$3,$4)',[id(5),'LD-TEST','Draft',scope]);
for (const [i,state] of ['Acknowledged','Acknowledged','Disputed','Pending'].entries()){
 await sql('insert into private.loan_acknowledgments values($1,$2,$3,$4,$5,$6,$7,$8,$9,case when $6=\'Pending\' then null else now() end,$10)',[rows[i],id(5),own,i+1,JSON.stringify({opening:1250,original:1500,paid:250,installment:125,balance_as_of:'2026-12-01'}),state,i===2?'Reported difference':'',i===0?'data:image/png;base64,iVBORw0KGgo=':null,i===0?'Fixture Employee':null,i===0?'Saved consent':null]);
}
const actor=who=>sql("select set_config('test.actor',$1,false)",[who]);
const form=async key=>(await sql('select public.loan_acknowledgment_form($1) as form',[key])).rows[0].form;
await db.exec(`
 create schema auth;create schema storage;create table storage.objects(name text,bucket_id text);
 alter table hris_users add column auth_user_id uuid,add column status text default 'active';
 alter table payroll_debts add column document_name text,add column document_path text;
 create table payroll_debt_documents(debt_id uuid,file_name text,document_title text,source_type text,storage_path text,secure_url text,added_at timestamptz default now());
 create function public.current_hris_user_id() returns uuid language sql as 'select inventory_recon.actor()';
 create function auth.uid() returns uuid language sql as 'select inventory_recon.actor()';
 create function private.payroll_debt_creator(uuid) returns boolean language sql as 'select private.loan_can_view($1)';
`);
await sql('update hris_users set auth_user_id=id');
await sql("insert into hris_users(id,full_name,auth_user_id) values($1,'Reviewer',$1),($2,'Outside',$2)",[reviewer,outside]);
const attachmentsMigration=readdirSync('supabase/migrations').find(n=>n.endsWith('_loan_form_attachments.sql'));
await db.exec(readFileSync('supabase/migrations/'+attachmentsMigration,'utf8'));
const proofPath=id(5)+'/receipt.pdf';
const readable=async path=>(await sql('select private.loan_form_attachment_readable($1) as allowed',[path])).rows[0].allowed;
await actor(own);assert.deepEqual((await form(rows[3])).documents,[]);
await sql("update payroll_debts set document_path=$1,document_name='Original receipt' where id=$2",[proofPath,id(5)]);
assert.equal((await form(rows[0])).documents[0].name,'Original receipt');
await sql("insert into payroll_debt_documents(debt_id,file_name,source_type,storage_path) values($1,'Receipt.pdf','Upload',$2)",[id(5),proofPath]);
await sql("insert into payroll_debt_documents(debt_id,document_title,source_type,secure_url) values($1,'Repayment terms','Link','https://example.invalid/repayment')",[id(5)]);
assert.equal((await form(rows[0])).documents.length,2);
assert.equal(await readable(proofPath),true);assert.equal(await readable(id(5)+'/unregistered.pdf'),false);
assert.equal((await form(rows[3])).can_attach,false);
await actor(reviewer);assert.equal((await form(rows[3])).can_attach,true);assert.equal(await readable(proofPath),true);
await actor(outside);assert.equal(await readable(proofPath),false);
await actor(outside);assert.equal(await form(rows[0]),null);
await actor(reviewer);assert.equal((await form(rows[0])).consent_text,'Saved consent');assert.equal((await form(rows[3])).can_respond,false);
await actor(own);assert.equal((await form(rows[3])).can_respond,true);assert.equal((await form(rows[1])).signature,null);
const harness=`import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Route,Routes} from 'react-router-dom';import {LoanFormLink} from './modules/payroll/LoanFormLink';import Form from './modules/payroll/LoanAcknowledgmentForm';import {ThemeProvider} from './context/ThemeContext';createRoot(document.querySelector('main')).render(<ThemeProvider><BrowserRouter><Routes><Route path="/" element={<LoanFormLink row={{id:'${rows[0]}',state:'Acknowledged',signature:'present'}}/>}/><Route path="/loan-acknowledgments/:id" element={<Form/>}/></Routes></BrowserRouter></ThemeProvider>);`;
const result=await build({stdin:{contents:harness,resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'browser',write:false,
 define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},plugins:[{name:'fixtures',setup(b){
 b.onLoad({filter:/services\/supabaseClient\.ts$/},()=>({contents:"export const supabase={rpc:async(n,a)=> n==='add_payroll_debt_document_link' ? await (await fetch('/add-link',{method:'POST',body:JSON.stringify(a)})).json() : n==='sign_loan_acknowledgment' ? await (await fetch('/sign',{method:'POST',body:JSON.stringify(a)})).json() : ({data:await (await fetch('/fixture/'+a.p_id)).json()})}"}));
 b.onLoad({filter:/hooks\/useAuth\.(tsx|ts)$/},()=>({contents:"export const useAuth=()=>({user:{id:'fixture'}})"}));
 }}]});
const server=createServer(async(req,res)=>{
 if(req.url==='/app.js'){res.setHeader('Content-Type','application/javascript');return res.end(result.outputFiles[0].contents);}
 if(req.url==='/add-link'){
  const parts=[];for await(const part of req)parts.push(part);
  const a=JSON.parse(Buffer.concat(parts));
  if(a.p_id!==id(5)||(await form(rows[3])).can_attach!==true){res.end(JSON.stringify({error:{message:'Denied'}}));return;}
  await sql("insert into payroll_debt_documents(debt_id,document_title,source_type,secure_url) values($1,$2,'Link',$3)",[a.p_id,a.p_title,a.p_url]);
  res.end(JSON.stringify({data:id(20)}));return;
 }
 if(req.url==='/sign'){
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));
  try{await sql('select public.sign_loan_acknowledgment($1,$2,$3)',[body.p_id,body.p_signature,body.p_name]);res.end('{}');}catch(e){res.end(JSON.stringify({error:{message:e.message}}));}return;
 }
 if(req.url.startsWith('/fixture/')){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(await form(req.url.split('/').at(-1))));}
 res.setHeader('Content-Type','text/html');res.end('<!doctype html><main></main><script src="/app.js"></script>');
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const browser=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
try{
 await actor(reviewer);const page=await browser.newPage();page.setDefaultTimeout(8000);const origin='http://127.0.0.1:'+server.address().port;
 await page.goto(origin);await page.waitForSelector('a');await page.click('a');await page.waitForSelector('img[alt="Recorded employee signature"]');
 assert.equal(await page.$eval('section[aria-label="Supporting attachments"] a',a=>a.getAttribute('href')),'https://example.invalid/repayment');
 assert.ok((await page.$eval('section[aria-label="Supporting attachments"]',el=>el.innerText)).includes('Receipt.pdf'));
 assert.equal(page.url(),origin+'/loan-acknowledgments/'+rows[0]);assert.match(await page.$eval('article',el=>el.innerText),/Saved consent/);
 for(const [i,expected] of [[1,'No signature was captured'],[2,'Reported difference'],[3,'Pending employee signature']]){
  await page.goto(origin+'/loan-acknowledgments/'+rows[i]);await page.waitForSelector('article');assert.ok((await page.$eval('article',el=>el.innerText)).includes(expected));assert.equal(await page.$('img'),null);
 }
 await page.click('section[aria-label="Supporting attachments"] summary');
 const addForm='section[aria-label="Supporting attachments"] form';
 await page.type(addForm+' input:not([type=url])','Signed agreement');
 await page.type(addForm+' input[type=url]','https://example.invalid/agreement');
 await page.click(addForm+' button');
 await page.waitForSelector('a[href="https://example.invalid/agreement"]');
 await actor(own);await page.reload();await page.waitForSelector('input[aria-label="Type your signature"]');
 assert.equal(await page.$('section[aria-label="Supporting attachments"] input[type=file]'),null);
 assert.ok(await page.$('a[href="https://example.invalid/agreement"]'));
 await page.type('label input:not([type=checkbox])','Fixture Employee');await page.click('input[type=checkbox]');
 const sign=()=>page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Sign acknowledgment').click());
 await sign();await page.waitForSelector('[role=alert]');assert.equal((await form(rows[3])).state,'Pending');
 await page.type('input[aria-label="Type your signature"]','Fixture Employee');await sign();await page.waitForSelector('img[alt="Recorded employee signature"]');
 assert.equal((await form(rows[3])).signer_name,'Fixture Employee');assert.equal((await sql('select status from payroll_debts')).rows[0].status,'Draft');
 await actor(outside);await page.reload();await page.waitForSelector('[role=alert]');assert.equal(await page.$('article'),null);
}finally{await browser.close();server.close();await db.close();}
