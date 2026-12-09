import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import ExcelJS from 'exceljs';

const rows=[
 {id:'1',employee_id:'T-001',name:'Ana Test',business_unit:'TFR',location:'Roof',department:'Bar',position:'Bartender',classification:'Seasonal',employment_status:'Regular',date_hired:'2026-01-10',record_status:'Active'},
 {id:'2',employee_id:'T-002',name:'Bea Test',business_unit:'TFR',location:'Office',department:'Bar',position:'Supervisor',classification:'Full-Time',employment_status:'Regular',date_hired:'2026-01-11',record_status:'Active'}
];
const mock={
 useAuth:"const user={id:'HR',role:'HR Manager'};export const useAuth=()=>({user});",
 usePermissions:"const can=()=>true,getAccessibleBusinessUnits=b=>b;export const usePermissions=()=>({can,getAccessibleBusinessUnits});",
 useHRData:"const users=window.rows.map(r=>({...r,businessUnit:r.business_unit,employmentStatus:r.employment_status,status:r.record_status}));export const useUsers=()=>({users,refetchUsers:()=>{}});export const useBusinessUnits=()=>({businessUnits:[{id:'t',name:'TFR'}]});",
 supabaseClient:`export const supabase={from(){return {select(){return {eq:async()=>({data:[]})}}}},rpc(name,args={}){
 if(name==='get_pending_registrations')return {select:async()=>({data:[]})};
 if(name==='employee_classification_directory')return Promise.resolve({data:window.rows});
 if(name==='employee_classification_details')return Promise.resolve({data:{classification:'Seasonal',location:'Roof',canRecruit:true,canHire:false}});
 if(name==='employee_recruitment_records')return Promise.resolve({data:[{offer:'O1',offer_number:'REQ-1',documents:[{kind:'Interview evaluation',name:'Rating record',content:{score:5}}],approvals:[]}]});
 return Promise.resolve({data:[]});}};`
};
for(const k of ['ProfileEditModal','HRReviewQueue','EditableDescription','ProfileWorkbookReview'])mock[k]='export default ()=>null;';
const result=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter} from 'react-router-dom';
import Directory from './pages/employees/EmployeeList';import Records from './components/employees/RecruitmentRecords';
createRoot(document.getElementById('root')).render(<BrowserRouter><Directory/><Records employee="1"/></BrowserRouter>);`},
 bundle:true,platform:'browser',format:'iife',write:false,define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},plugins:[{name:'fixtures',setup(b){
 b.onResolve({filter:/.*/},a=>{const name=a.path.split('/').at(-1);if(Object.hasOwn(mock,name))return {path:name,namespace:'test'};});
 b.onLoad({filter:/.*/,namespace:'test'},a=>({contents:mock[a.path],loader:'ts'}));}}]});
const server=createServer((req,res)=>{if(req.url==='/test.js'){res.setHeader('Content-Type','application/javascript');res.end(result.outputFiles[0].contents);return;}
res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><main id="root"></main><script>window.rows='+JSON.stringify(rows)+'</script><script src="/test.js"></script>');});
server.listen(0,'127.0.0.1');await once(server,'listening');
const browser=await puppeteer.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 const page=await browser.newPage();page.on('console',m=>{if(m.type()==='error')console.error(m.text());});page.on('pageerror',e=>console.error('Browser:',e.message));
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>document.body.innerText.includes('Ana Test')&&document.body.innerText.includes('Rating record'),{timeout:12000}).catch(async e=>{console.error('Fixture DOM:',await page.evaluate(()=>document.body.innerText.slice(0,1500)));throw e;});
 await page.evaluate(()=>{const click=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download.endsWith('.xlsx')){fetch(this.href).then(r=>r.arrayBuffer()).then(b=>window.workbook=Array.from(new Uint8Array(b)));return;}return click.call(this);};});
 async function click(selector,value){await page.$$eval(selector,(els,v)=>{const e=els.find(e=>e.innerText.trim()===v);if(!e)throw Error('Missing '+v);e.click();},value);}
 await click('fieldset label','Seasonal');await page.waitForFunction(()=>!document.querySelector('tbody').innerText.includes('Bea Test'));
 for(const [button,expected] of [['Export to Excel · Filtered employees',1],['Export to Excel · Entire authorized masterlist',2]]){
  await page.evaluate(()=>{window.workbook=null;});await click('button',button);await page.waitForFunction(()=>window.workbook?.length>0);
  const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(await page.evaluate(()=>window.workbook)));
  assert.equal(book.worksheets[0].columnCount,10);assert.equal(book.worksheets[0].actualRowCount,expected+1);assert.equal(book.worksheets[0].getCell('A2').value,'T-001');assert.equal(book.worksheets[0].getCell('G2').value,'Seasonal');
 }
 await click('button','Preview');await page.waitForFunction(()=>document.querySelector('pre')?.innerText.includes('"score": 5'));
}finally{await browser.close();server.close();}
