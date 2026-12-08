import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import {id,setup,invoke} from './fixtures/loanCsvDatabase.mjs';
const dir=await mkdtemp(join(tmpdir(),'loan-csv-test-')),db=await setup();
const file=join(dir,'mixed.csv');
await writeFile(file,'employee_id,type,name,original_amount,current_balance,amount_paid,installments_paid,repayment_option,deduction_amount,remaining_term,deduction_start_date,original_date\nTNG-010,Company Loan,Ana Cruz,"2,000.00","1,500.00",500,2.00,remaining_cutoffs,500,3,2026-12-20,2026-05-01\nTNG-020,SSS Salary Loan,Ben Diaz,"3,000.00",–,-,-,,250,12,2026-12-20,\nTNG-099,HDMF Salary Loan,Cam Reyes,1000,900,100,1,,100,9,2026-12-20,\n');
const harness=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import Import from './modules/payroll/LoanCsvImport';import Review,{useLoanCsvReviewCount} from './modules/payroll/LoanCsvReview';
function App(){const [open,set]=useState(true),[revision,refresh]=useState(0),[all,setAll]=useState(false);const count=useLoanCsvReviewCount(all?null:'${id(10)}',revision,true);return <><output>Review count {count}</output><button onClick={()=>set(true)}>Import existing records</button>{open&&<Import scope="${id(10)}" onClose={()=>set(false)} onSaved={wide=>{setAll(wide);refresh(v=>v+1)}}/>}<Review all={all} onAll={setAll} scope="${id(10)}" revision={revision} onChanged={()=>refresh(v=>v+1)}/></>;}createRoot(document.querySelector('#root')).render(<App/>);`;
const src=await build({stdin:{contents:harness,resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'browser',format:'iife',write:false,define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'fixture',setup(b){
 b.onLoad({filter:/services\/supabaseClient\.ts$/},()=>({contents:"export const supabase={rpc:async(name,args={})=>(await fetch('/rpc',{method:'POST',body:JSON.stringify({name,args})})).json()};",loader:'ts'}));
}}]});
let pending=Promise.resolve();const faults=[];
const server=createServer(async(req,res)=>{
 if(req.url==='/app.js'){res.setHeader('Content-Type','application/javascript');res.end(src.outputFiles[0].text);return;}
 if(req.url==='/rpc'){const chunks=[];for await(const chunk of req)chunks.push(chunk);const {name,args}=JSON.parse(Buffer.concat(chunks));
   const work=pending.then(()=>invoke(db,1,name,args));pending=work.catch(()=>{});res.setHeader('Content-Type','application/json');
   try{res.end(JSON.stringify({data:await work,error:null}));}catch(e){res.end(JSON.stringify({error:{message:e.message}}));}return;}
 res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><main id="root"></main><script src="/app.js"></script>');
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const browser=await puppeteer.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage'],executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chromium.executablePath()});
const p=await browser.newPage();p.setDefaultTimeout(12000);p.on('pageerror',e=>faults.push(e.message));
async function text(t){await p.waitForFunction(v=>document.body.innerText.includes(v),{polling:75},t);}
async function click(t){const el=await p.waitForFunction(v=>Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()===v&&!e.disabled)||false,{polling:75},t);await el.asElement().click();}
try{
 await p.goto('http://127.0.0.1:'+server.address().port);
 await (await p.waitForSelector('input[type=file]')).uploadFile(file);
 await text('1 ready for payroll drafts · 1 need loan details · 1 need employee matching');
 await p.select('select','selected');await text('1 ready for payroll drafts · 0 need loan details · 2 need employee matching');await p.select('select','all');
 await click('Save 2 matched rows as drafts');await text('1 payroll drafts created · 1 saved for review · 0 already saved.');
 await click('Match employee');
 const match=await p.waitForFunction(()=>[...document.querySelectorAll('label')].find(e=>e.textContent.startsWith('Employee for row 4'))?.querySelector('select')||false,{polling:75});
 await match.asElement().select(id(8));await click('Save 1 matched row as drafts');await text('0 payroll drafts created · 1 saved for review · 0 already saved.');
 await click('Done');await text('Review count 2');await p.click('input[type=checkbox]');await text('Review count 0');await p.click('input[type=checkbox]');await text('SSS Salary Loan');await text('HDMF Salary Loan');
 await click('Review loan details');await text('Complete imported loan');assert(await p.evaluate(()=>[...document.querySelectorAll('button')].find(x=>x.textContent==='Create payroll draft').disabled));
 await click('Save corrections');await p.waitForFunction(()=>!document.querySelector('[aria-label="Complete imported loan"]'));
 await click('Import existing records');await (await p.waitForSelector('input[type=file]')).uploadFile(file);
 await click('Save 2 matched rows as drafts');await text('0 payroll drafts created · 0 saved for review · 2 already saved.');
 assert.deepEqual(faults,[]);console.log('PASS browser: mixed-scope preview, incomplete staging, unresolved employee retained, explicit mapping, correction form, and duplicate upload.');
} catch(e){console.error((await p.evaluate(()=>document.body.innerText)).slice(-2200));throw e;}
finally{await browser.close();await new Promise(resolve=>server.close(resolve));await db.close();await rm(dir,{recursive:true,force:true});}
