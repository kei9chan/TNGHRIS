// Render the existing dashboard, case detail and device-signing screens against a private fixture database.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import {id,setup,as,rpc} from './fixtures/nteReceiptDatabase.mjs';

const db=await setup();
const people={1:['manager Test','HR Manager'],2:['staff Test','HR Staff'],3:['Ana Test','Employee'],4:['Bea Test','Employee'],7:['manager2 Test','HR Manager']};
const root=process.cwd();
const client=`
const request=async(name,args={})=>{const r=await fetch('/fixture/rpc',{method:'POST',body:JSON.stringify({name,args})});return r.json();};
export const supabase={rpc(name,args){const p=request(name,args);p.abortSignal=()=>p;return p;},auth:{
 getSession:async()=>({data:{session:window.testUser?{access_token:'fixture'}:null}}),
 signOut:async()=>{await fetch('/fixture/logout',{method:'POST'});window.testUser=null;return {error:null};}
}};
export const retryTransientSupabaseRead=fn=>fn();
`;
const harness=`
import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route} from 'react-router-dom';
import {usePersonalServiceDashboard} from './components/dashboard/PersonalServiceAction';
import NTEDetail from './pages/feedback/NTEDetail';import Signing from './modules/nte/InPersonSigning';
import {ThemeProvider} from './context/ThemeContext';
function Dashboard(){return usePersonalServiceDashboard();}
const route=location.pathname==='/nte-signing'?<Signing/>:window.testUser?<BrowserRouter><Routes><Route path="/dashboard" element={<Dashboard/>}/><Route path="/feedback/nte/:nteId" element={<NTEDetail/>}/></Routes></BrowserRouter>:<main>Sign in to HRIS</main>;
createRoot(document.querySelector('main#root')).render(<ThemeProvider>{route}</ThemeProvider>);
`;
const replacements={
 'services/supabaseClient':client,
 'hooks/useAuth':'export const useAuth=()=>({user:window.testUser});',
 'hooks/usePermissions':'export const usePermissions=()=>({can:()=>false});',
 'services/nteService':"export const fetchNTEById=async id=>{const r=await fetch('/fixture/notice/'+id);if(!r.ok)return null;const n=await r.json();return {...n,issuedDate:new Date(n.issuedDate)};};export const processNTEApproval=()=>{},updateNTE=()=>{};",
 'services/incidentReportService':"export const fetchNTEIncidentContext=async id=>({id,caseNumber:'IR-TEST',reportedBy:'fixture',description:'Test incident',chatThread:[]});export const addIncidentReportMessage=()=>{},saveIncidentReport=()=>{};",
 'services/userService':'export const fetchUsers=async()=>[];',
 'services/disciplineService':'export const fetchCodeOfDiscipline=async()=>({entries:[]});',
 'services/resolutionService':'export const fetchResolutionsByIncidentReportId=async()=>[],createResolution=()=>{},updateResolution=()=>{};',
 'services/notificationService':'export const createNotification=()=>{};',
 'services/auditService':'export const logActivity=()=>{};',
 'services/approvalNavigation':'export const decisionSaved=()=>{};',
 'services/nteDocumentPdf':'export const downloadNtePdf=()=>{};',
 'modules/caseQuestions':'export const CaseQuestions=()=>null;',
 'components/feedback/NTEPreview':"export const NTE_SIGNATURE_CSS='';",
};
for(const name of ['ResolutionModal','PrintableNTEResponse','RejectReasonModal','HearingSchedulerModal'])replacements['components/feedback/'+name]='export default ()=>null;';
replacements['NoticeDecision']='export default ()=>null;';
const result=await build({stdin:{contents:harness,resolveDir:root,loader:'tsx'},bundle:true,platform:'browser',format:'iife',write:false,
 define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},plugins:[{name:'local-test-accounts',setup(b){
  b.onResolve({filter:/.*/},args=>{const source=args.path.replace(/^(?:\.\.?\/)+/,'');if(Object.hasOwn(replacements,source))return {path:source,namespace:'fixture'};});
  b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:replacements[args.path],loader:'ts',resolveDir:root}));
 }}]});
let chain=Promise.resolve();
function exclusive(fn){const run=chain.then(fn);chain=run.catch(()=>{});return run;}
const failures=[];
const server=createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://localhost').pathname;
  const who=Number(/(?:^|; )fixture=(\d+)/.exec(req.headers.cookie||'')?.[1]||0);
  const json=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
  if(path==='/fixture/logout'){res.setHeader('Set-Cookie','fixture=; HttpOnly; Path=/; Max-Age=0');return json({});}
  if(path==='/fixture/app.js'){res.setHeader('Content-Type','application/javascript');res.end(result.outputFiles[0].text);return;}
  if(path==='/fixture/rpc'){
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const {name,args}=JSON.parse(Buffer.concat(chunks));
   try{const data=await exclusive(()=>as(db,who,()=>rpc(db,name,args)));return json({data,error:null});}
   catch(e){return json({data:null,error:{message:e.message}});}
  }
  if(path.startsWith('/fixture/notice/')){
   const nid=path.split('/').at(-1);
   const n=await exclusive(async()=>{
    await as(db,who,()=>rpc(db,'get_nte_response_workflow',{p_nte_id:nid}));
    return (await db.query('select * from ntes where id=$1',[nid])).rows[0];
   }).catch(()=>null);
   if(!n)return json({},403);
   return json({id:n.id,employeeId:n.recipient_employee_id,employeeName:n.recipient_name_snapshot,nteNumber:n.nte_number,
    incidentReportId:n.incident_report_id,status:n.status,body:n.body,issuedDate:n.created_at,details:'Test allegation',approverSteps:[],workflowHistory:[],disciplineCodeIds:[]});
  }
  const person=people[who];
  const user=person?{id:id(who),name:person[0],role:person[1],roles:[person[1]]}:null;
  res.setHeader('Content-Type','text/html');res.setHeader('Cache-Control','no-store');
  res.end('<!doctype html><meta charset="utf-8"><style>canvas{width:360px;height:125px}iframe{height:120px}</style><main id="root"></main><script>window.testUser='+JSON.stringify(user)+'</script><script src="/fixture/app.js"></script>');
 }catch(e){res.statusCode=500;res.end(e.message);failures.push(e.message);}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const browser=await puppeteer.launch({headless:true,protocolTimeout:30000,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows'],executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chromium.executablePath()});
async function open(who,path='/dashboard'){
 const ctx=await browser.createBrowserContext();await ctx.setCookie({url:base,name:'fixture',value:String(who),httpOnly:true});
 const p=await ctx.newPage();p.setDefaultTimeout(12000);p.on('pageerror',e=>failures.push(e.message));await p.goto(base+path);return p;
}
async function has(p,phrase){await p.waitForFunction(t=>document.body.innerText.includes(t),{polling:100},phrase);}
async function click(p,selector,phrase){
 const handle=await p.waitForFunction((s,t)=>Array.from(document.querySelectorAll(s)).find(e=>e.textContent.trim()===t&&!e.disabled)||false,{polling:100},selector,phrase);
 await handle.asElement().click();
}
async function field(p,label,value){
 const handle=await p.waitForFunction(t=>Array.from(document.querySelectorAll('label')).find(e=>e.textContent.trim().startsWith(t))?.querySelector('select,input,textarea')||false,{polling:100},label);
 const node=handle.asElement();const type=await node.evaluate(e=>e.tagName);
 if(type==='SELECT')await node.select(value);
 else if(value===true)await node.click();
 else await node.type(value);
}
let current;
try{
 const manager=current=await open(1);
 await manager.waitForSelector('button[aria-label="Assign staff for Test BU"]');
 await manager.click('button[aria-label="Assign staff for Test BU"]');
 await manager.click('input[aria-label="Select NTE-TEST-31"]');
 await field(manager,'Assign 1 selected to',id(2));
 await click(manager,'button','Assign selected');await has(manager,'staff Test · 1');
 await has(manager,'1 notice assigned to staff Test');
 await manager.reload();
 await manager.waitForFunction(()=>Array.from(document.querySelectorAll('tbody tr')).some(row=>row.cells[3]?.textContent.includes('staff Test · 1')));
 await manager.click('button[aria-label="Assign staff for Test BU"]');
 await manager.click('fieldset input[type=checkbox]');
 await field(manager,'Assign ',id(2));
 await click(manager,'button','Assign selected');
 await manager.waitForSelector('button[aria-label="Change assignee for Test BU"]');
 await manager.reload();
 await manager.waitForSelector('button[aria-label="Change assignee for Test BU"]');
 const other=current=await open(7);await other.waitForSelector('button[aria-label="Change assignee for Test BU"]');
 const staff=current=await open(2);await has(staff,'My NTEs to Serve');
 await has(staff,'NTE-TEST-31');await click(staff,'a','Record service');
 await has(staff,'Issued document 31');await click(staff,'button','Record personal service');
 await field(staff,'Location or channel','HR office');await field(staff,'I verified the employee',true);
 await click(staff,'button','Present NTE to employee');await has(staff,'Download your copy');
 assert.equal(new URL(staff.url()).pathname,'/nte-signing');
 assert.equal(await staff.$('iframe[title="Full issued Notice to Explain"]')!==null,true);
 assert.equal((await staff.cookies()).some(c=>c.name==='fixture'),false);
 const blocked=await staff.browserContext().newPage();await blocked.goto(base+'/dashboard');await has(blocked,'Sign in to HRIS');
 assert.equal(await blocked.$('#nte-personal-service'),null);
 await blocked.close();await staff.bringToFront();console.log('Handoff blocked HR dashboard and presented the correct issued PDF.');
 const canvas=await staff.waitForSelector('canvas',{visible:true});const box=await canvas.boundingBox();
 await staff.mouse.move(box.x+20,box.y+30);await staff.mouse.down();await staff.mouse.move(box.x+135,box.y+62,{steps:8});await staff.mouse.up();
 console.log('Drew receipt signature.');await click(staff,'button','Sign and confirm receipt');await has(staff,'Receipt saved');await click(staff,'button','Return device to HR · sign in');await has(staff,'Sign in to HRIS');
 const staffState=await exclusive(()=>as(db,1,()=>rpc(db,'get_nte_response_workflow',{p_nte_id:id(31)})));
 assert.equal(staffState.attempts[0].source,'Signed in person on HR device');assert.equal(staffState.attempts[0].entered_by,id(2));
 for(const [n,outcome,label] of [[32,'refused_signature','Received a copy but declined to sign'],[33,'unavailable','Employee unavailable / service not completed']]){
  current=manager;await manager.bringToFront();await manager.goto(base+'/feedback/nte/'+id(n));await click(manager,'button','Record personal service');
  await field(manager,'Outcome',outcome);await field(manager,'Location or channel','HR office');await field(manager,'Service notes','Fixture witness recorded '+outcome);
  await click(manager,'button','Save record');await has(manager,label);await has(manager,'Formal service pending');
  assert(!(await manager.evaluate(()=>document.body.innerText)).includes('Employee Acknowledged'));
 }
 const emp=current=await open(4,'/feedback/nte/'+id(34));await has(emp,'Issued document 34');
 await has(emp,'Confirm receipt');await has(emp,'Submit written explanation');
 await click(emp,'button','Confirm receipt');await has(emp,'Employee Acknowledged');
 await emp.goto(base+'/feedback/nte/'+id(31));await has(emp,'NTE review unavailable');
 assert.deepEqual(failures,[]);
 console.log('PASS browser: assignment persisted across refresh and another HR account; assignee used real device handoff and pointer signature; sign-in required; refusal and failed attempt stayed pending; employee receipt and case isolation.');
}catch(e){if(current)console.error((await current.evaluate(()=>document.body.innerText).catch(()=>'' )).slice(-2500));throw e;}
finally{await browser.close();await new Promise(resolve=>server.close(resolve));await db.close();}
