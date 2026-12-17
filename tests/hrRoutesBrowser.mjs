import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';

// The real components use local fixtures only. No credentials or live endpoints.
const stubs={
 useAuth:`export const useAuth=()=>({user:window.actor})`,
 Gate:`export const useAcknowledgmentGate=()=>({}); export const GateMessage=()=>null;`,
 ApprovalNavigation:`export const ApprovalDialogNavigation=()=>null;`,
 supabaseClient:`export const supabase={rpc:async(name,args)=>{
   if(name==='inactive_clock_history'){
     window.historyArgs=args;return {data:{from:'2026-10-01',to:'2026-10-31',events:[
       {day:'2026-10-11',stamp:'2026-10-11T02:00:00Z',kind:'CLOCK_IN',source:'HRIS'},
       {day:'2026-10-11',stamp:'2026-10-11T10:15:00Z',kind:'CLOCK_OUT',source:'HRIS'}]}};
   }
   if(name==='evaluation_removal_workspace')return {data:{enabled:true,head:window.actor.id==='head',pending:window.pending}};
   if(name==='evaluation_removal'){
     window.actions.push(args);const action=args.p_action;
     window.pending=action==='request'?[{id:'req',employee:'past',evaluation:'ev',reason:args.p_reason,
       name:'Sample Person',title:'October review',due:'2026-10-21',requestedBy:'HR colleague',answers:1}]:[];
     return {data:{state:{request:'pending',delete:'direct',approve:'approved',decline:'declined'}[action]}};
   }
   if(name==='get_payroll_calculation_preflight')return {data:{issues:[]}};
   if(name==='list_payroll_approvals')return {data:window.runs};
   if(name==='get_payroll_gross_context')return {data:{scopes:[window.unit]}};
   throw Error('Unexpected API '+name);
 }};`,
};
const result=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import Notice from './modules/payroll/PayrollApprovalNotice';
import {useReviewRemoval,useEvaluationRemovalAction} from './components/evaluation/ReviewRemoval';
import History from './components/employees/InactiveHistory';
const employee={id:'past',employeeId:'X-22',name:'Sample Person',status:'Inactive',employmentStatus:'Resigned'};
const review={employeeId:'past',name:employee.name,evaluation:{id:'ev',name:'October review',status:'InProgress'},due:'2026-10-21'};
function Screen(){
 const removal=useReviewRemoval(()=>window.removed++),action=useEvaluationRemovalAction();
 return <><History users={[employee,{id:'active',name:'Active Example',status:'Active'}]} loading={false} error={null} retry={()=>{}}/>
   {action}{removal.panel}<div id="controls">{removal.button(review)}{removal.button({...review,done:true})}</div><Notice/></>;
}
const root=createRoot(document.getElementById('app'));
window.pending=[];window.actions=[];window.removed=0;window.runs=[];
window.unit={id:'branch-one',name:'Sample branch',mode:'shadow',canCalculate:true,canView:true,canPrepare:true,
 timePackages:[{from:'2026-10-11',to:'2026-10-25',id:'t',version:1}]};
window.show=(id,role,roles=[role])=>{window.actor={id,role,roles};root.render(<BrowserRouter key={id}><Screen/></BrowserRouter>)};
window.show('hr','HR Staff');
`},bundle:true,platform:'browser',write:false,define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},plugins:[{name:'fixtures',setup(b){
 b.onResolve({filter:/.*/},a=>{const name=a.path.split('/').at(-1);if(Object.hasOwn(stubs,name))return {path:name,namespace:'stub'};});
 b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path]}));
}}]});
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<main id="app"></main>');});
server.listen(0,'127.0.0.1');await once(server,'listening');
const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6000);
 await page.setViewport({width:390,height:844});
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.addScriptTag({content:result.outputFiles[0].text});
 const see=label=>page.waitForFunction(text=>document.body.innerText.includes(text),{},label);
 const click=async(label,selector='button')=>page.$$eval(selector,(els,text)=>{
   const item=els.find(e=>e.innerText.includes(text)&&!e.disabled);if(!item)throw Error('Missing '+text);item.click();
 },label);
 await see('Request deletion');
 assert.equal(await page.$$eval('#controls button',buttons=>buttons.length),1,'completed review excluded');
 assert.doesNotMatch(await page.$eval('body',b=>b.innerText),/Active Example|Review payroll/);
 await page.type('input[type=search]','person, sample');await click('Sample Person');await see('Time out');
 const history=await page.$eval('section[aria-label="Time records"]',x=>x.innerText);
 assert.match(history,/10:00/);assert.match(history,/6:15/);
 await click('Show history');await page.waitForFunction(()=>window.historyArgs?.p_employee==='past'&&window.historyArgs.p_from==='2026-10-01');
 await click('Request deletion');await page.waitForSelector('textarea');
 await page.type('textarea','Duplicate of the December review');await click('Send to Jed');await see('Awaiting Jed');
 assert.equal(await page.evaluate(()=>window.removed),0);
 await page.evaluate(()=>window.show('head','HR Manager'));await see('Review request');
 await page.waitForSelector('a[href="/evaluation/reviews?deletions=1"]');await click('Review request');await see('Approve deletion');
 await click('Approve deletion');await see('Review removed');await see('Delete review');
 await click('Delete review','#controls button');await page.waitForSelector('textarea');await page.type('textarea','Outdated review');
 await click('Delete review','[role=dialog] button');await page.waitForFunction(()=>window.removed===2);
 assert.deepEqual(await page.evaluate(()=>window.actions.map(a=>[a.p_action,a.p_request])),[['request',null],['approve','req'],['delete',null]]);
 await page.evaluate(()=>window.show('finance','Manager',['Manager','Finance Staff']));
 await see('Test only');await click('Review payroll');
 assert.equal(new URL(page.url()).pathname+new URL(page.url()).search,'/payroll/run?stage=calculate');
 assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('payroll-workspace-v1:finance'))),{scope:'branch-one',from:'2026-10-11',to:'2026-10-25'});
 await page.evaluate(()=>{window.runs=[{...window.unit.timePackages[0],id:'review',scopeId:window.unit.id,kind:'regular',mode:'shadow',
    stage:'Finance authorization',current:true,canAct:true}];window.dispatchEvent(new Event('focus'));});
 await page.waitForSelector('a[href="/payroll/approvals?run=review"]');
 assert.doesNotMatch(await page.$eval('body',b=>b.innerText),/Review payroll/);
 assert.deepEqual(errors,[]);
 console.log('PASS: mobile clock history, staff request, HR action, approval and direct removal, dual-role Finance selection and approval route.');
}finally{await browser.close();server.close();}
