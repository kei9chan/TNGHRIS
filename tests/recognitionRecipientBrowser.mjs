import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';

const id='00000000-0000-4000-8000-000000000030';
const old='/evaluation/awards?letter='+id, canonical='/my-recognition/letters/'+id;
const app=readFileSync('App.tsx','utf8');
const guard=app.slice(app.indexOf('const ProtectedRoute:'),app.indexOf('const AppRoutes:'));
const route=app.split('\n').find(line=>line.includes('path="my-recognition/letters/:awardId"'));
assert.ok(route);
const harness=`
import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route,Navigate,Outlet,useLocation} from 'react-router-dom';
import {recognitionLetterDestination} from './services/recognitionLetterLinks';import {useAuth} from './hooks/useAuth';
import RecognitionLetter from './pages/evaluation/RecognitionLetter';import Login from './pages/Login';
const usePermissions=()=>({can:()=>false}),usePermissionsContext=()=>({effectiveRbac:{authorized:true}});
const getApprovalRequestId=()=>null,isPayrollAccessRoute=()=>false,isStaffPayrollRoute=()=>false;
const routePermissions=[['/evaluation/awards','Evaluation','manage']];
`+guard+`
createRoot(document.querySelector('main')).render(<BrowserRouter><Routes><Route path="/login" element={<Login/>}/>
<Route path="/" element={<ProtectedRoute><Outlet/></ProtectedRoute>}>
`+route+`
<Route path="evaluation/awards" element={<ProtectedRoute><p>Awards management</p></ProtectedRoute>}/>
<Route path="notifications" element={<p>Notifications</p>}/></Route></Routes></BrowserRouter>);`;
const replacements={
 useAuth:`import {useSyncExternalStore} from 'react';const subscribe=fn=>{window.addEventListener('signed',fn);return()=>window.removeEventListener('signed',fn);};
 export const useAuth=()=>{const signed=useSyncExternalStore(subscribe,()=>window.signed);
 return {user:signed?{id:'LOGIN-ID',status:'Active'}:null,login:async()=>{window.signed=true;window.dispatchEvent(new Event('signed'));return {id:'LOGIN-ID',status:'Active'};}}};`,
 AuthContext:'export class DeviceConflictError extends Error{};export class SupabaseAuthError extends Error{};',
 evaluationService:'export async function resolveCurrentHrisUserId(){return window.profile;}',
 supabaseClient:`export const supabase={from(table){
 if(table!=='award_letters')throw Error('Unexpected table '+table);const filters={};const q={select(){return q},eq(k,v){filters[k]=v;return q;},
 async maybeSingle(){const allowed=filters.award_id===window.award&&filters.state==='Issued'&&filters['snapshot->>employeeId']==='RECIPIENT'&&window.profile==='RECIPIENT';
 return {data:allowed?{award_id:filters.award_id,state:'Issued',snapshot:{employeeId:'RECIPIENT'}}:null,error:null};}};return q;}};`,
 commendationService:`export async function downloadLetter(){window.downloads++;return new Blob(['Fixture letter'],{type:'text/plain'});}
 export async function letterAction(id,action){window.actions.push(action);return {award_id:id,snapshot:{employeeId:'RECIPIENT'},acknowledged_at:action==='acknowledge'?new Date().toISOString():null};}`,
 Modal:"import React from 'react';export default function Modal({title,children,footer}){return <section><h1>{title}</h1>{children}{footer}</section>}",
};
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:harness},bundle:true,write:false,platform:'browser',
 define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},plugins:[{name:'test-session',setup(b){
 b.onResolve({filter:/.*/},a=>{const k=a.path.split('/').at(-1);if(Object.hasOwn(replacements,k))return {path:k,namespace:'fixture'};});
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:replacements[a.path],resolveDir:process.cwd(),loader:'tsx'}));}}]});
const server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents);}
 res.setHeader('Content-Type','text/html');res.end('<!doctype html><main></main><script src="/app.js"></script>');});
server.listen(0,'127.0.0.1');await once(server,'listening');
const browser=await puppeteer.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
const url='http://127.0.0.1:'+server.address().port;
async function pageFor(who,signed=true){const page=await browser.newPage();page.setDefaultTimeout(10000);
 await page.evaluateOnNewDocument((p,s,id)=>{window.profile=p;window.signed=s;window.award=id;window.downloads=0;window.actions=[];},who,signed,id);
 page.on('pageerror',e=>console.error('browser',e.message));return page;}
try{
 const p=await pageFor('RECIPIENT',false);await p.goto(url+old);
 await p.waitForSelector('input[type=email]');await p.type('input[type=email]','employee@example.invalid');await p.type('input[type=password]','fixture');
 await p.click('button[type=submit]');await p.waitForSelector('a[download]');
 assert.equal(new URL(p.url()).pathname,canonical);
 await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Acknowledge Receipt')&&!b.disabled));
 assert.deepEqual(await p.evaluate(()=>window.actions),['open']);
 await p.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Acknowledge Receipt')).click());
 await p.waitForFunction(()=>document.body.innerText.includes('Receipt acknowledged'));
 const employee=await pageFor('RECIPIENT');await employee.goto(url+'/evaluation/awards');await employee.waitForSelector('h1');assert.match(await employee.$eval('h1',e=>e.innerText),/Access denied/);
 const other=await pageFor('OTHER');await other.goto(url+canonical);await other.waitForSelector('[role=alert]');
 assert.equal(await other.evaluate(()=>window.downloads),0);assert.equal(await other.$('a[download]'),null);
 assert.deepEqual(await other.evaluate(()=>window.actions),[]);
}finally{await browser.close();server.close();}
