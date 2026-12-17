import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';

// Render the actual screens with synthetic data. Network requests stay on loopback.
const stubs={
 useAuth:'export const useAuth=()=>({user:{id:window.admin?"manager":"staff"}});',
 supabaseClient:'export const supabase={rpc:async(name,args)=>({data:window.respond(name,args.p_action,args.p_data)})}'
};
const buildResult=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {BrowserRouter} from 'react-router-dom';
 import Page from './modules/deliverables/DeliverablesPage';
 import {newPlan,today} from './modules/deliverables/model';
 const labels=['Hiring Update for Back-Office','Hiring Update for Operations','Job Offer (JO) for Approval','Notice to Explain (NTE) for Approval','Personnel Action Notice (PAN) for Approval','Job Request for Approval'];
 const staff=[{id:'e1',name:'Alex Sample',unit:'Operations',code:'A12',linked:true},{id:'e2',name:'Sam Example',unit:'HR',code:'A34',linked:false},{id:'e3',name:'Taylor Demo',unit:'HR',code:'T45',linked:true}];
 const plans=labels.map((name,i)=>({...newPlan('e3'),id:'t'+i,name,revision:1,instructions:'Share the next steps.',due:['10:00','10:00','09:00','10:00','12:00','12:00'][i]}));
 const data=plans.map((p,i)=>({cycle:'00000000-0000-4000-8000-00000000000'+i,plan:p.id,name:p.name,source:i<2?'manual':'offer',day:today(),instructions:p.instructions,
   due_at:today()+'T'+p.due+':00+08:00',note:[0,3].includes(i)?'Round completed':null,
   submitted_at:[0,3].includes(i)?today()+'T08:30:00+08:00':null,channel:'hris',pending_count:i===2?1:null,
   person:staff[i%3].id,employee:staff[i%3].name,room:'HR Team',reminder:'sent'}));
 window.respond=(name,action,p)=>{
   if(name!=='hris_deliverables')throw Error(name);
   window.calls.push(action);
   if(action==='mine')return {manager:window.admin,rows:window.admin?[]:data.slice(1,3),escalations:[]};
   if(action==='submit'){window.sent=p;Object.assign(data.find(x=>x.cycle===p.cycle),{submitted_at:new Date().toISOString(),note:p.clear?'No pending items':p.note});return {at:new Date().toISOString()};}
   if(!window.admin)throw Error('unexpected management call');
   if(action==='monitor')return {rows:window.full?data:[],now:today()+'T09:30:00+08:00'};
   if(action==='settings')return {rooms:window.linked?[{id:'gc',title:'HR Team',enabled:true}]:[],employees:staff,head:'e3',linked:true,plans};
   if(action==='save'){window.saved=p;Object.assign(plans[0],p);return {id:p.id};}
   if(action==='activity')return [{id:2,at:new Date().toISOString(),actor:'Taylor Demo',action:'created',name:plans[0].name,detail:{after:plans[0]}}];
   throw Error(action);
 };
 window.calls=[];window.admin=true;
 const root=createRoot(document.getElementById('app'));
 window.render=()=>root.render(<BrowserRouter><Page/></BrowserRouter>);
 window.render();
`},outdir:'out',bundle:true,platform:'browser',write:false,define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'stubs',setup(b){
 b.onResolve({filter:/.*/},a=>{const k=a.path.split('/').at(-1);if(Object.hasOwn(stubs,k))return {namespace:'test',path:k};});
 b.onLoad({filter:/.*/,namespace:'test'},a=>({contents:stubs[a.path]}));
}}]});
const server=createServer((req,res)=>{
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><style>body{background:#f5f6fa;margin:0;padding:16px;font-family:Arial,sans-serif}</style><main id="app"></main>');
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 const page=await browser.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());page.setDefaultTimeout(5000);
 const see=label=>page.waitForFunction(s=>document.body.innerText.includes(s),{},label);
 const click=(label,selector='button')=>page.$$eval(selector,(els,s)=>{
   const item=els.find(el=>el.innerText.includes(s)&&!el.disabled);
   if(!item)throw Error('Missing '+s);item.click();
 },label);
 const shot=async name=>{if(process.env.DV_SHOTS)await page.screenshot({path:process.env.DV_SHOTS+'/'+name+'.png'});};
 const fits=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('dialog, .form-body')].every(e=>e.scrollWidth<=e.clientWidth)),true);
 await page.setViewport({width:375,height:820});
 await page.goto('http://127.0.0.1:'+server.address().port+'/deliverables');
 await page.addStyleTag({content:buildResult.outputFiles.find(f=>f.path.endsWith('css')).text});
 await page.addScriptTag({content:buildResult.outputFiles.find(f=>f.path.endsWith('js')).text});
 await see('Set up your first reminder');await see('/connectdeliverables@TNGHRIS_BOT');await fits();await shot('first-use');
 assert.equal(await page.$$eval('.plan',els=>els.length),6);
 await click('Set up');await see('Edit schedule');await fits();await shot('schedule');
 await page.type('input[aria-label="Find employees"]','Alex');
 await click('Alex Sample','.people label');
 await page.select('[aria-label="Schedule status"]','active');
 await click('Save & activate');await see('Select an employee and a connected group');
 await page.evaluate(()=>{window.linked=true;});await click('Refresh groups','dialog button');
 await page.waitForSelector('dialog option[value=gc]');await page.select('dialog .group select','gc');
 await click('Selected days');await click('Thu','dialog button');await fits();
 await click('Save & activate');await see('1 active');
 const saved=await page.evaluate(()=>window.saved);
 assert.deepEqual(saved.weekdays,[4]);assert.deepEqual(saved.people,['e1']);assert.equal(saved.room,'gc');assert.equal(saved.follow_minutes,15);
 await click('Activity');await see('Schedule details');await click('Schedule details','summary');await see('Follow up after 15 min');
 await page.evaluate(()=>{window.full=true;});
 await click('Monitor');await see('33.3%');
 await fits();await shot('del-mobile');
 assert.deepEqual(await page.$$eval('.metric strong',items=>items.map(x=>x.innerText)),['6','2','3','1']);
 await page.setViewport({width:1240,height:920});await fits();await shot('del-desktop');
 await click('Overdue');await page.waitForFunction(()=>document.querySelectorAll('.record').length===1);
 await click('Assigned');await click('Compliance by employee','summary');
 await page.select('select[aria-label=Employee]','e1');await see('100%');
 await click('Hiring Update','.record summary');await see('Round completed');
 await page.setViewport({width:360,height:740});
 await page.evaluate(()=>{window.admin=false;window.calls=[];window.render();});
 await see('My deliverables');await fits();await shot('personal');
 assert.equal(await page.$('nav'),null);assert.equal(await page.$('dialog'),null);
 assert.equal(await page.$$eval('button',els=>els.filter(b=>b.innerText==='No pending items').length),1);
 await click('No pending items');await see('via HRIS');
 assert.equal(await page.evaluate(()=>window.sent.clear),true);
 await page.type('textarea','Waiting on the next interview.');await click('Submit update');await see('You’re all caught up');
 assert.equal(await page.evaluate(()=>window.sent.note),'Waiting on the next interview.');
 assert.ok(await page.evaluate(()=>window.calls.every(x=>['submit','mine'].includes(x))));
 assert.deepEqual(errors,[]);
 console.log('PASS manager setup, group refresh, selected days, activity, employee filters, 33.3% compliance, staff-only submission and responsive views.');
}finally{await browser.close();server.close();}
