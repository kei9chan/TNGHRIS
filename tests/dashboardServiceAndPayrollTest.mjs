import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dashboard-tasks-'));
const fixtureSdk = String.raw`
  async function rpc(name, args) {
    if (name === 'get_payroll_break_review_inbox') {
      return window.payrollReady ? {data: []} : {error: {message:'canceling statement due to statement timeout'}};
    }
    if (name === 'record_nte_attempt') {
      window.saves.push(args);
      if (window.failReceipt) {
        window.failReceipt = false;
        return {error: {message:'Could not confirm receipt. Retry.'}};
      }
      await new Promise(resolve => setTimeout(resolve, 40));
      window.served.push(args.p_nte_id);
      return {data: null};
    }
    if (name === 'manage_nte_service') {
      window.commands.push(args);
      if (args.p_action === 'assign') {
        for (const item of args.p_cases) window.owners[item.id] = args.p_assignee;
      }
      return {data: {affected: args.p_cases.length, notified: 1, telegramQueued: 1}};
    }
    if (name !== 'get_nte_service_worklist') throw Error('Unexpected RPC ' + name);
    window.worklistReads++;
    if (window.serviceGate) await window.serviceGate;
    if (window.timeouts > 0) {
      window.timeouts--;
      return {error: {code:'57014', message:'canceling statement due to statement timeout'}};
    }
    if (window.serviceError) return {error: {message:'Service unavailable for this test'}};
    const mode = {'HR Manager':'manager', 'HR Staff':'staff', 'Board of Director':'monitor'}[window.testRole];
    const cases = Array.from({length:window.caseCount}, (_,i) => ({
      id:'case-'+i, number:'NTE-'+i, employee:'Employee '+i, days:i===0?5:3,
      unitId:i%2?'B':'A', unit:i%2?'Unit B':'Unit A', version:1, revision:0, canRecord:mode!=='monitor',
      assignee:window.owners['case-'+i]||null, owner:window.owners['case-'+i]?'Assigned HR':null
    })).filter(c => !window.served.includes(c.id));
    return {data: {mode, cases:mode==='staff'?cases.filter(c=>c.assignee==='staff'):cases,
      staff:mode==='manager' ? [
        {id:'staff', name:'Assigned HR', eligible:cases.map(c=>c.id)},
        {id:'only-b', name:'Unit B HR', eligible:cases.filter(c=>c.unitId==='B').map(c=>c.id)}
      ] : []}};
  }
  export const createClient = () => ({rpc(name, args) {
    const result = rpc(name, args);
    result.abortSignal = () => result;
    return result;
  }});
`;
const base = 'file://' + path.join(dir, 'index.html');
const panel = '#nte-personal-service';
const unitButton = (unit, label='Assign staff') => panel + ' button[aria-label="' + label + ' for ' + unit + '"]';
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_EXECUTABLE || await chromium.executablePath(), args: chromium.args, headless:true
});
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

try {
  await build({
    stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';
      import Dashboard from './pages/Dashboard';
      createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/dashboard']}><Dashboard/></MemoryRouter>);`,
      resolveDir:process.cwd(), loader:'tsx' },
    bundle:true, outfile:path.join(dir,'app.js'),
    define:{'import.meta.env.VITE_SUPABASE_URL':'"https://example.invalid"', 'import.meta.env.VITE_SUPABASE_ANON_KEY':'"test"'},
    plugins:[{name:'fixtures',setup(b){
      b.onResolve({filter:/^@supabase\/supabase-js$/},()=>({path:'sdk',namespace:'fixture'}));
      b.onResolve({filter:/hooks\/useAuth$/},()=>({path:'auth',namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='sdk' ? fixtureSdk :
        `export const useAuth=()=>({user:{id:'test-user', name:'Test User', role:window.testRole, roles:[window.testRole],
          dashboardType:window.testRole==='Board of Director'?'executive':window.testRole.startsWith('HR ')?'hr':'employee'}});`}));
      b.onResolve({filter:/^\.\.\//},a=>{
        // This legacy suite exercises the dedicated service tools. nteMonitorBrowser covers the lifecycle dashboard.
        if (a.importer.endsWith('/pages/Dashboard.tsx') && a.path.endsWith('/nte/Dashboard'))return {path:'service-tools',namespace:'legacy'};
        if (a.importer.endsWith('/pages/Dashboard.tsx') && !a.path.endsWith('/PersonalServiceAction'))
          return {path:a.path.split('/').pop(),namespace:'other-content'};
      });
      b.onLoad({filter:/.*/,namespace:'legacy'},()=>({contents:"export {usePersonalServiceDashboard as useNteMonitoring} from './components/dashboard/PersonalServiceAction'",resolveDir:process.cwd()}));
      b.onLoad({filter:/.*/,namespace:'other-content'},a=>{
        const contents=a.path.endsWith('Dashboard')
          ? `import React from 'react';import Inbox from './modules/payroll/PayrollAttendanceInbox';
             export default function RoleDashboard({personalServiceAction}){
               return <><Inbox/><section aria-label="Action Items"><h2>Action Items</h2>{personalServiceAction}<p>Other tasks</p></section></>
             }`
          : a.path==='AttendanceClock' ? `import React from 'react';export default ()=> <section aria-label="Attendance">Attendance</section>`
          : 'export const PayTracker=()=>null,usePayrollOverviewAction=()=>({}),CaseFollowups=()=>null,ScheduleHelpCard=()=>null;export default ()=>null;';
        return {contents,loader:'tsx',resolveDir:process.cwd()};
      });
    }}]
  });
  const css = await postcss([tailwindcss({darkMode:'class',content:['./components/dashboard/PersonalServiceAction.tsx','./modules/nte/ServiceReceiptForm.tsx']})])
    .process('@tailwind base; @tailwind components; @tailwind utilities;', {from:undefined});
  await fs.writeFile(path.join(dir,'style.css'),css.css);
  await fs.writeFile(path.join(dir,'index.html'),`<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="style.css"></head><body><div id="root"></div><script>
    const params=new URLSearchParams(location.search);window.testRole=params.get('role')||'HR Manager';
    window.caseCount=43;window.saves=[];window.commands=[];window.owners={'case-1':'staff'};window.served=[];
    window.failReceipt=true;window.worklistReads=0;window.serviceError=params.has('fail');window.timeouts=params.has('timeout')?1:0;
    window.clockOffset=0;const clock=Date.now;Date.now=()=>clock()+window.clockOffset;
    if(params.has('hold'))window.serviceGate=new Promise(r=>window.releaseService=r);
  </script><script src="app.js"></script></body></html>`);

  for (const width of [320, 390, 1365]) {
    const page = await browser.newPage();
    await page.setViewport({width, height:840});
    await page.goto(base);
    await page.waitForSelector(unitButton('Unit A'));
    const text = () => page.$eval(panel, el=>el.innerText);
    const clickAction = label => page.evaluate(label=>{
      const button=[...document.querySelectorAll('#nte-personal-service button')].find(b=>b.textContent.trim()===label);
      if (!button || button.disabled) throw Error('Missing enabled button '+label);
      button.click();
    },label);
    assert.equal(await page.$$eval(panel,els=>els.length),1);
    assert.equal(await page.$eval(panel,el=>el.parentElement.closest('[aria-label="Action Items"]')!==null),true);
    assert.notEqual(await page.$eval('h1',h=>h.nextElementSibling?.id),'nte-personal-service');
    assert.equal(await page.evaluate(()=>window.worklistReads),1);
    assert.equal(await page.$eval(panel+' h3 span',el=>el.textContent),'43');
    assert.match(await text(),/These employees haven’t acknowledged their notices in HRIS/);
    assert.match(await text(),/Longest wait 5 days/);
    assert.doesNotMatch(await text(),/Employee 0|Choose HR staff/);
    assert.deepEqual(await page.$$eval('tbody tr',rs=>rs.map(r=>[r.cells[0].childNodes[0].textContent,r.cells[1].textContent,r.cells[2].textContent])),
      [['Unit A','22','5 days'],['Unit B','21','3 days']]);
    assert(await noOverflow(page));
    await page.waitForSelector('[aria-label="Payroll attendance approvals"] [role=alert]');
    await page.evaluate(()=>{window.payrollReady=true;document.querySelector('[aria-label="Payroll attendance approvals"] button').click();});
    await page.waitForFunction(()=>!document.querySelector('[aria-label="Payroll attendance approvals"]'));

    await page.click(unitButton('Unit B'));
    assert.equal(await page.$eval('fieldset input[type=checkbox]',el=>el.checked),false);
    await page.click('fieldset input[type=checkbox]');
    assert.equal(await page.$eval('fieldset input[type=checkbox]',el=>el.checked),true);
    assert.match(await text(),/Assign 21 selected to/);
    assert.equal(await page.$$eval(panel+' li',els=>els.length),10);
    assert.match(await page.$eval(panel+' li a',a=>a.getAttribute('href')),/\/case-1#nte-receipt$/);
    await page.click(panel+' li button');
    assert.equal(await page.$eval('form',el=>el.checkValidity()),false);
    await clickAction('Cancel');
    assert.deepEqual(await page.evaluate(()=>window.saves),[]);
    await page.click(panel+' li button');
    await page.select('form select','unavailable');
    await page.type('form input[placeholder^="HR office"]','Main office');
    await page.$eval('input[type=datetime-local]',input=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2026-12-08T11:35');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await page.type('form textarea','Signed copy HR-123');
    await page.click('form button[type=submit]');
    await page.waitForSelector('form [role=alert]');
    assert.equal(await page.$eval('form textarea',el=>el.value),'Signed copy HR-123');
    await page.evaluate(()=>{const f=document.querySelector('form');f.requestSubmit();f.requestSubmit();});
    await page.waitForFunction(()=>document.querySelector('#nte-personal-service h3 span').textContent==='42');
    const saves=await page.evaluate(()=>window.saves);
    assert.equal(saves.length,2);
    assert.equal(saves[1].p_nte_id,'case-1');
    assert.equal(saves[1].p_outcome,'unavailable');
    assert.equal(saves[1].p_actual_at,'2026-12-08T11:35+08:00');
    assert.equal(saves[1].p_details.notes,'Signed copy HR-123');
    assert(saves[1].p_command);
    assert.deepEqual(saves[0],saves[1]);
    assert.match(await text(),/Service entry saved for Employee 1/);

    await page.click(unitButton('Unit A'));
    await page.click('fieldset input[type=checkbox]');
    assert.equal(await page.$('fieldset select option[value="only-b"]'),null);
    await clickAction('Next');
    assert.match(await text(),/11–20 of 22/);
    await page.select('fieldset select','staff');await clickAction('Assign selected');
    await page.waitForFunction(()=>document.querySelector('#nte-personal-service [role=status]')?.textContent.includes('22 notices assigned'));
    const commands = await page.evaluate(()=>window.commands);
    assert.equal(commands[0].p_cases.length,22);
    assert(commands[0].p_cases.every(c=>Number(c.id.split('-')[1])%2===0));
    await page.select(panel+' select','assigned');
    await page.click('fieldset input[type=checkbox]');await clickAction('Remind assigned staff');
    await page.waitForFunction(()=>window.commands.length===2);
    await clickAction('Send notice via Telegram');await clickAction('Send employee link');
    await page.waitForFunction(()=>window.commands.length===3);
    assert(await noOverflow(page));
    await clickAction('Close list');
    assert.equal(await page.$(panel+' li'),null);
    assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Change assignee for Unit A');
    await page.evaluate(()=>{window.caseCount=0;window.clockOffset+=20000;window.dispatchEvent(new Event('focus'));});
    await page.waitForFunction(()=>document.querySelector('#nte-personal-service h3 span')?.textContent==='0');
    assert.match(await text(),/No notices awaiting personal service/);
    await page.close();
  }

  for (const role of ['Board of Director','HR Staff']) {
    const page=await browser.newPage();
    await page.goto(base+'?role='+encodeURIComponent(role)+'#nte-personal-service');
    const unit=role==='Board of Director'?'Unit A':'Unit B';
    await page.waitForSelector(unitButton(unit,'View notices'));
    assert.equal(await page.$$eval(panel+' li',items=>items.length),role==='Board of Director'?0:1);
    assert.equal(await page.$eval(panel+' h3 span',e=>e.textContent),role==='Board of Director'?'43':'1');
    await page.click(unitButton(unit,'View notices'));
    const visible=await page.$eval(panel,e=>e.innerText);
    assert.doesNotMatch(visible,/Assign staff|Assign selected|Select all/);
    if (role==='Board of Director') assert.doesNotMatch(visible,/Record personal service|Send notice via Telegram/);
    else assert.match(visible,/Record personal service/);
    await page.close();
  }

  const retryPage=await browser.newPage();
  await retryPage.goto(base+'?hold&fail');
  await retryPage.waitForSelector('[aria-label="Action Items"] '+panel+' [role=status]');
  assert.equal(await retryPage.$(panel+' h3 span'),null);
  await retryPage.evaluate(()=>window.releaseService());await retryPage.waitForSelector(panel+' [role=alert]');
  await retryPage.evaluate(()=>{window.serviceError=false;});await retryPage.click(panel+' [role=alert] button');
  await retryPage.waitForSelector('tbody tr');
  await retryPage.evaluate(()=>{window.serviceError=true;window.clockOffset+=20000;window.dispatchEvent(new Event('focus'));});
  await retryPage.waitForSelector(panel+' [role=alert]');
  assert.equal(await retryPage.$eval(panel+' h3 span',e=>e.textContent),'43');
  await retryPage.goto(base+'?timeout');
  await retryPage.waitForSelector('tbody tr');
  assert.equal(await retryPage.evaluate(()=>window.worklistReads),2);
  await retryPage.goto(base+'?role=Employee');
  await retryPage.waitForSelector('[aria-label="Action Items"]');
  assert.equal(await retryPage.$(panel),null);assert.equal(await retryPage.evaluate(()=>window.worklistReads),0);
  await retryPage.close();
  console.log('Passed Action Items placement, responsive BU table, actual timeout retry, BU-wide assignments, staff and director access, reminders, receipts, and empty/error states.');
} finally {
  await browser.close();
  await fs.rm(dir,{recursive:true,force:true});
}
