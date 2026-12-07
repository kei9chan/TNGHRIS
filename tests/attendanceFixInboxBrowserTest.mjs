import assert from 'node:assert/strict';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import {fixturePlugin,fixture} from './approvalUiFixtures.mjs';

const batch = {id:'test-fix',scope_id:'test-scope',business_unit_id:'test-bu',scope_name:'Sample BU',
  date_from:'2026-10-11',date_to:'2026-10-25',eligible:60,status:'pending_bod',submitted_at:'2026-12-04T02:19:00Z',filename:'Attendance.xlsx'};
const queues = Object.fromEntries([...Object.keys(fixture),'pendingPayPackageApprovals','leaveTypes'].map(k=>[k,[]]));
const client = {
  name:'attendance-fixture',setup(b) {
    b.onResolve({filter:/supabaseClient$/},()=>({path:'client',namespace:'test-rpc'}));
    b.onLoad({filter:/.*/,namespace:'test-rpc'},()=>({contents:`
      const batch=${JSON.stringify(batch)};
      let pending=true;
      export const supabase={from:()=>({select:()=>Promise.resolve({data:[]})}),rpc:async(name,args)=>{
        if(name==='get_pending_attendance_fix_batches')return {data:pending?[batch]:[]};
        if(name==='get_actual_attendance_import_reviews'){
          if(args.p_scope!==batch.scope_id||args.p_from!==batch.date_from||args.p_to!==batch.date_to)throw Error('Wrong cutoff');
          return {data:[{...batch,hr_approved_by_name:'Fixture HR',evidenceChanged:sessionStorage.getItem('stale')==='yes',canAct:true,preview:{rows:[],ready:60,duplicates:0}}]};
        }
        if(name==='refresh_actual_attendance_import'){
          if(args.p_review!==batch.id)throw Error('Wrong refresh');
          pending=false;return {data:{status:'pending_hr_manager'}};
        }
        if(name==='review_actual_attendance_import'){
          if(sessionStorage.getItem('fail')==='yes') return {error:{message:'Fixture lock: reopen the batch.'}};
          if(args.p_review!==batch.id||args.p_action!=='approve')throw Error('Wrong decision');
          pending=false;return {data:{status:'approved'}};
        }
        return {data:[]};
      }};
    `}));
  }
};
const bundle=await build({stdin:{contents:`
  import React from 'react';import {createRoot} from 'react-dom/client';
  import {BrowserRouter,Routes,Route} from 'react-router-dom';
  import Widget from './components/dashboard/ApprovalWidget';import Center from './pages/ApprovalCenter';
  globalThis.inboxFixture=${JSON.stringify(queues)};globalThis.attendanceFixture=[];
  createRoot(document.getElementById('root')).render(<BrowserRouter><Routes><Route path="/dashboard" element={<Widget/>}/><Route path="*" element={<Center/>}/></Routes></BrowserRouter>);
`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'},plugins:[client,fixturePlugin()]});
const browser=await puppeteer.launch({executablePath:await chromium.executablePath(),args:chromium.args});
try {
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewport({width:375,height:812});
  await page.setRequestInterception(true);
  page.on('request',r=>r.respond(r.url().endsWith('/bundle.js')?{contentType:'application/javascript',body:bundle.outputFiles[0].text}:{contentType:'text/html',body:'<div id="root"></div><script src="/bundle.js"></script>'}));
  await page.goto('https://fixture.invalid/dashboard');
  const link='a[href="/approvals?type=attendance_fix&item=test-fix"]';
  try {
    await page.waitForSelector(link,{timeout:5000});
    assert.match(await page.$eval('#approval-inbox-title',el=>el.textContent),/Needs your approval\s*1/);
    await page.click(link);
    await page.waitForFunction(()=>document.body.innerText.includes('Approve and apply 60 fixes'),{timeout:5000});
    assert.match(await page.$eval('#pending-approvals',el=>el.innerText),/Sample BU · 2026-10-11 – 2026-10-25/);
    await page.evaluate(()=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Approve and apply 60 fixes').click());
    await page.waitForFunction(()=>document.body.innerText.includes('Attendance fixes approved and applied.'),{timeout:5000});
    await page.goBack();
    await page.waitForFunction(()=>location.pathname==='/dashboard');
    assert.equal(await page.$(link),null);
    await page.evaluate(()=>sessionStorage.setItem('fail','yes'));
    await page.reload();await page.waitForSelector(link);await page.click(link);
    const button=async label=>(await page.waitForFunction(name=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent===name),{timeout:5000},label)).asElement();
    await (await button('Approve and apply 60 fixes')).click();
    await page.waitForFunction(()=>document.querySelector('[role="alert"]')?.textContent.includes('Fixture lock'));
    assert.ok(await page.$eval('[role="alert"]',el=>el.parentElement.textContent.includes('Approve and apply 60 fixes')));
    await page.evaluate(()=>sessionStorage.setItem('stale','yes'));
    await page.reload();
    await (await button('Refresh and send to HR')).click();
    await page.waitForFunction(()=>document.body.innerText.includes('sent to the HR Manager for a new review.'));

  } catch(error) {throw new Error([error.message,...errors,await page.$eval('body',el=>el.innerText.slice(0,400))].join('\n'));}
  assert.deepEqual(errors,[]);
  console.log('PASS: mobile dashboard counts one batch; direct review loads its cutoff, applies a fixture decision and removes the item.');
}finally{await browser.close();}
