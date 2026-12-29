import assert from 'node:assert/strict';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import postcss from 'postcss';
import tailwind from 'tailwindcss';

const fixtures={
 useAuth:'export const useAuth=()=>({user:{id:"employee",name:"Test"}})',
 usePermissions:'export const usePermissions=()=>({can:()=>true})',
 ApprovalNavigation:'export const ApprovalDialogNavigation=()=>null',
 Gate:'export const useAcknowledgmentGate=()=>({});export const GateMessage=()=>null',
 useAttendanceClock:'export const useAttendanceClock=()=>({day:window.day,elapsed:0})',
 nteService:'export const fetchEligibleNTEApprovers=async()=>[]',
 memoService:'export const fetchMemos=async()=>[]'
};
const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';
 import {MemoryRouter,Routes,Route,Link,useLocation} from 'react-router-dom';
 import {StaffWeek} from './components/dashboard/StaffWeek';
 import Clock from './components/attendance/AttendanceClock';
 import Help from './modules/schedule-help';
 import Mine from './pages/payroll/MySchedule';
 import Punches from './pages/payroll/MissedPunches';
 import Issues from './pages/payroll/AttendanceRequests';
 const Ticket=()=>useLocation().state.openNewTicketModal?'New ticket':'Missing state';
 createRoot(document.getElementById('root')).render(<MemoryRouter>
 <Link to="/">Dashboard</Link> <Link to="/clock?help=1">Help menu</Link>
 <Routes>
 <Route path="/" element={<StaffWeek viewer="employee"/>}/>
 <Route path="/clock" element={<Clock/>}/>
 <Route path="/payroll/schedule-requests" element={<Help/>}/>
 <Route path="/payroll/my-schedule" element={<Mine/>}/>
 <Route path="/payroll/missed-punches" element={<Punches/>}/>
 <Route path="/payroll/attendance-requests" element={<Issues/>}/>
 <Route path="/helpdesk/tickets" element={<Ticket/>}/>
 </Routes></MemoryRouter>);
 `},bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','import.meta.env.VITE_SUPABASE_URL':'"https://test.invalid"','import.meta.env.VITE_SUPABASE_ANON_KEY':'"test"'},plugins:[{name:'fixture',setup(b){
 b.onResolve({filter:/\/(useAuth|usePermissions|useAttendanceClock|ApprovalNavigation|Gate|nteService|memoService)$/},a=>({namespace:'fixture',path:a.path.split('/').pop()}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:fixtures[a.path]}));
}}]});
const css=(await postcss([tailwind({content:['./components/dashboard/StaffWeek.tsx','./components/attendance/*.tsx','./components/ui/Modal.tsx','./modules/schedule-help/*.tsx','./pages/payroll/{MySchedule,MissedPunches,AttendanceRequests}.tsx']})]).process('@tailwind base;@tailwind utilities;',{from:undefined})).css;
const browser=await puppeteer.launch({args:chromium.args,executablePath:process.env.CHROME_PATH||await chromium.executablePath()});
const p=await browser.newPage();
const errors=[]; p.on('pageerror',e=>errors.push(e.message));
p.setDefaultTimeout(5000);
try{
 await p.setViewport({width:Number(process.env.PHONE_WIDTH||360),height:760,isMobile:true,hasTouch:true});
 await p.setRequestInterception(true);
 p.on('request',r=>r.url()==='https://test.invalid/'?r.respond({contentType:'text/html',body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'}):r.abort());
 await p.goto('https://test.invalid/');
 await p.addStyleTag({content:css});
 await p.evaluate(()=>{
  const NativeDate=Date;
  window.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:['2026-12-29T02:00:00Z']))}static now(){return new NativeDate('2026-12-29T02:00:00Z').getTime()}};
  const today='2026-12-29';
  const rest='2027-01-10',work='2027-01-04';
  window.calls=[];window.punches=[];
  window.fetch=async(url,init)=>{
   const name=String(url).split('/').pop().split('?')[0],args=JSON.parse(init.body||'{}');
   calls.push({name,args});
   if(window.stall===name)return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error('aborted'))));
   const entries=[rest,work].map(date=>({date,kind:(date===rest)!==!!window.approved?'rest':'work',name:(date===rest)!==!!window.approved?'Rest Day':'Day shift',start:'09:00',end:'18:00'}));
   const weeks=[{week:'2027-01-04',employeeId:'employee',activeVersion:window.approved?2:1,before:entries}];
   const data={actor:'employee',eligible:true,today,managerName:'Supervisor',templates:[{id:'shift',name:'Day',start:'09:00',end:'18:00'}],credits:[],weeks,requests:window.pending?[{id:'swap',kind:'move_off',work_date:rest,off_date:work,status:'pending_manager',employeeName:'Test',isOwn:true,revision:1,history:[],original:{}}]:[]};
   if(name==='submit_schedule_help')window.pending=true;
   if(name==='submit_missed_punch')punches.push({employee_id:'employee',id:punches.length,action:args.p_action,work_date:args.p_date,actual_time:args.p_actual,status:'pending',audit:[],reason:args.p_reason});
   const response={get_my_published_weeks:weeks,staff_calendar_dates:[{date:rest,title:'Holiday',kind:'Regular'}],get_schedule_request_form:data,get_schedule_help:data,submit_schedule_help:'swap',get_attendance_channels:{config:{web_allowed:true},sites:[]},submit_missed_punch:'test',get_missed_punches:punches,get_attendance_issues:{rows:[],canManage:false},get_my_attendance_history:{days:[]}};
   if(!(name in response))throw Error('Unexpected call '+name);
   return new Response(JSON.stringify(response[name]),{status:200,headers:{'Content-Type':'application/json'}});
  };
 });
 await p.addScriptTag({content:outputFiles[0].text});
 const wait=(s,timeout=5000)=>p.waitForFunction(t=>document.body.innerText.includes(t),{timeout},s);
 const click=async s=>{
  const found=await p.waitForFunction(t=>[...document.querySelectorAll('button,a')].find(b=>b.innerText.trim().startsWith(t)&&b.offsetWidth&&!b.disabled),{},s);
  await found.asElement().tap();
 };
 const fits=async()=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 const check=async(date,label)=>p.waitForFunction((date,label)=>document.querySelector('[data-date="'+date+'"]')?.getAttribute('aria-label').includes(label),{},date,label);
 const menu=async()=>{await click('Help menu');await wait('Schedule change / replacement off')};
 const old='2027-01-10',next='2027-01-04';
 await check(old,'Rest day holiday');await check(next,'Work');await fits();
 await p.tap('[data-date="'+old+'"]');await wait('Change this rest day');
 if(process.env.PREVIEW_DIR)await p.screenshot({path:process.env.PREVIEW_DIR+'/calendar.png',fullPage:true});
 await click('Change this rest day');await wait('New schedule request');await fits();
 assert.equal(await p.$eval('form select:nth-of-type(1)',s=>s.value),'move_off');
 assert.deepEqual(await p.$$eval('form select',ls=>ls.map(s=>s.value)),['move_off',old,'','']);
 await p.select('form label:nth-of-type(3) select','shift');
 await p.select('form label:nth-of-type(4) select',next);
 await wait('After approval');
 for(const field of await p.$$('form textarea'))await field.type('Test coverage');
 if(process.env.PREVIEW_DIR)await p.screenshot({path:process.env.PREVIEW_DIR+'/form.png',fullPage:true});
 await click('Submit for supervisor approval');await wait('Awaiting supervisor approval');await fits();
 assert.deepEqual(await p.evaluate(()=>calls.filter(c=>c.name==='submit_schedule_help').map(c=>[c.args.p_work_date,c.args.p_off_date,c.args.p_template])),[[old,next,'shift']]);
 await click('Dashboard');await check(old,'Rest day');await check(next,'Work');
 await p.evaluate(()=>{window.approved=true;window.dispatchEvent(new Event('focus'))});
 await check(old,'Work');await check(next,'Rest day');
 await click('My published schedule');await wait('Published · Version 2');
 assert.match(await p.$$eval('article',a=>a[0].innerText),/Rest Day/);
 assert.match(await p.$$eval('article',a=>a[6].innerText),/Day shift/);
 console.log('PASS mobile rest/holiday, preselection, submit once, pending isolation, both dates on approval and My Schedule');
 await menu();await p.evaluate(()=>window.stall='get_schedule_request_form');
 await click('Schedule change / replacement off');await wait('Could not load',15000);
 await p.evaluate(()=>window.stall=null);await click('Retry');await wait('New schedule request');
 await p.select('form select','use_credit');await wait('no verified replacement days');
 await p.select('form select','record_work');await wait('Actual hours worked');
 await p.select('form select','work_off');await wait('Shift you will work');
 console.log('PASS delayed read, retry and all four schedule request modes');
 for(const label of ['Missed punch','Incorrect attendance record']){
  await menu();await click(label);await wait('Actual time (Manila)');
  await p.$eval('input[type=datetime-local]',el=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'2026-12-29T08:30');el.dispatchEvent(new Event('input',{bubbles:true}))});
  await p.type('textarea','Test time');await click('Submit for Manager Approval');await wait('Sent to your manager');await click('Done');
 }
 assert.deepEqual(await p.evaluate(()=>punches.map(t=>t.reason)),['Test time','Correction: Test time']);
 await menu();await click('Unable to record');await wait('Clock settings are unavailable');
 await click('Report the unrecorded punch');await wait('Fix a missed punch');await p.tap('[aria-label="Close modal"]');
 await p.evaluate(()=>window.day={workDate:'2026-12-29',serverTime:'2026-12-29T02:00:00Z',timezone:'Asia/Manila',state:'not_started',requiresClock:true,events:[],schedule:{entries:[],published:false}});
 await click('Dashboard');await menu();await click('Unable to record');await click('Open clock method settings');
 await p.waitForSelector('#clock-method-settings[open]');await menu();await click('Unable to record');await click('Get technical help');await wait('New ticket');
 for(const [link,heading] of [['My schedule changes','Awaiting supervisor approval'],['Attendance reports','No attendance requests in this view'],['Punch corrections','Correction: Test time']]){
  await menu();await click('My attendance requests');await click(link);await wait(heading);
 }
 assert.deepEqual(errors,[]);
 console.log('PASS missed punch and correction without clock data, settings, ticket route and all three history destinations');
}catch(e){console.error(errors,await p.evaluate(()=>document.body.innerText.slice(0,860)));throw e}
finally{await browser.close()}
