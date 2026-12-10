import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import {fixture,fixturePlugin} from './approvalUiFixtures.mjs';

const destination='/dashboard?section=pending-approvals';
const contents=`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter, Routes, Route, Navigate, useLocation} from 'react-router-dom';
import Login from './pages/Login';
import {useAuth} from './hooks/useAuth';
const Inbox=React.lazy(()=>import('./components/dashboard/ApprovalWidget'));
function Dashboard(){
 const {user}=useAuth(),location=useLocation();
 if(!user)return <Navigate to="/login" replace state={{from:location.pathname+location.search}}/>;
 return <><header style={{height:'140vh'}}>Dashboard</header><React.Suspense fallback="Loading"><Inbox/></React.Suspense><footer style={{height:'110vh'}}/></>;
}
createRoot(document.querySelector('main')).render(<BrowserRouter><Routes><Route path="/dashboard" element={<Dashboard/>}/><Route path="/login" element={<Login/>}/></Routes></BrowserRouter>);
`;
const mocks={
 useAuth:`import {useSyncExternalStore} from 'react';const sub=f=>{window.addEventListener('signed',f);return()=>window.removeEventListener('signed',f)};
 export function useAuth(){const signed=useSyncExternalStore(sub,()=>window.signed);return {user:signed?{id:'fixture',status:'Active'}:null,login:async()=>{window.signed=true;window.dispatchEvent(new Event('signed'));return {id:'fixture'};}}}`,
 AuthContext:'export class DeviceConflictError extends Error{};export class SupabaseAuthError extends Error{};',
 PayrollAttendanceInbox:'export default ()=>null;',
 useAttendanceFixBatches:'export const useAttendanceFixBatches=()=>({batches:[]});',
 approvalPageLoader:'export const warmApprovalPage=()=>{};',
};
const bundle=await build({stdin:{contents,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'browser',
 define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},plugins:[{name:'digest-session',setup(b){
  b.onResolve({filter:/.*/},a=>{const key=a.path.split('/').at(-1);if(Object.hasOwn(mocks,key))return {path:key,namespace:'digest-mock'};});
  b.onLoad({filter:/.*/,namespace:'digest-mock'},a=>({contents:mocks[a.path],resolveDir:process.cwd()}));
 }},fixturePlugin()]});
const server=createServer((req,res)=>{
 if(req.url==='/app.js'){res.setHeader('content-type','application/javascript');return res.end(bundle.outputFiles[0].contents);}
 res.setHeader('content-type','text/html');res.end('<!doctype html><main></main><script src="/app.js"></script>');
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const browser=await puppeteer.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
try{
 const origin='http://127.0.0.1:'+server.address().port;
 for(const signed of [false,true]){
  const page=await browser.newPage();page.setDefaultTimeout(10000);
  page.on('pageerror',error=>console.error(error.message));
  await page.evaluateOnNewDocument((signed,rows)=>{window.signed=signed;window.inboxFixture=rows;window.attendanceFixture=[];},signed,
    {...(signed?fixture:Object.fromEntries(Object.keys(fixture).map(k=>[k,[]]))),pendingPayPackageApprovals:[]});
  await page.goto(origin+destination);
  if(!signed){await page.waitForSelector('input[type=email]');await page.type('input[type=email]','test@example.invalid');await page.type('input[type=password]','fixture');await page.click('button[type=submit]');}
  await page.waitForFunction(()=>document.activeElement?.id==='pending-approvals' && window.scrollY>0);
  assert.equal(page.url(),origin+destination);
  const section=await page.$eval('#pending-approvals',el=>el.innerText);
  assert.match(section,/Pending Approvals/);
  assert.match(section,signed?/Leave/:/You have no pending approvals/);
  await page.close();
 }
}finally{await browser.close();server.close();}
