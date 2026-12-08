import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';

const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dashboard-tasks-'));
const fixtures={
  auth:`export const useAuth=()=>({user:{id:'hr',role:'HR Manager'}});`,
  service:`export const supabase={rpc:async name=>{
    if(name==='get_payroll_break_review_inbox')return window.payrollReady?{data:[]}:{error:{message:'canceling statement due to statement timeout'}};
    return {data:Array.from({length:window.caseCount},(_,i)=>({id:'case-'+i,number:'NTE-'+i,employee:'Employee '+i,days:i===0?5:3}))};
  }};`
};
const browser=await puppeteer.launch({executablePath:process.env.CHROME_EXECUTABLE||await chromium.executablePath(),args:chromium.args,headless:true});
try{
  await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';
    import {usePersonalServiceAction} from './components/dashboard/PersonalServiceAction';import Inbox from './modules/payroll/PayrollAttendanceInbox';
    function Dashboard(){return <><Inbox/><section aria-label="Action Items">{usePersonalServiceAction()}</section></>}
    createRoot(document.getElementById('root')).render(<MemoryRouter><Dashboard/></MemoryRouter>);`,resolveDir:process.cwd(),loader:'tsx'},
    bundle:true,outfile:path.join(dir,'app.js'),plugins:[{name:'fixtures',setup(b){
      b.onResolve({filter:/services\/supabaseClient$|hooks\/useAuth$/},a=>({path:a.path.endsWith('useAuth')?'auth':'service',namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:fixtures[a.path]}));
    }}]});
  await fs.writeFile(path.join(dir,'index.html'),'<meta name="viewport" content="width=device-width"><div id="root"></div><script>window.caseCount=43</script><script src="app.js"></script>');
  for(const width of [390,1365]){
    const page=await browser.newPage();await page.setViewport({width,height:840});
    await page.goto('file://'+path.join(dir,'index.html'));
    await page.waitForSelector('summary');const text=()=>page.evaluate(()=>document.body.innerText);
    assert.match(await text(),/personal service \(43\)/);assert.match(await text(),/Longest wait 5 days/);
    assert.doesNotMatch(await text(),/Employee 0|0 batches|0 attendance dates|statement timeout/);
    assert.match(await text(),/Payroll attendance approvals could not load/);
    await page.evaluate(()=>{window.payrollReady=true;document.querySelector('[role=alert] button').click();});
    await page.waitForFunction(()=>!document.querySelector('[aria-label="Payroll attendance approvals"]'));
    await page.click('summary');assert.equal(await page.$$eval('details a',xs=>xs.length),5);
    assert.match(await page.$eval('details a',a=>a.getAttribute('href')),/\/case-0#nte-receipt$/);
    await page.evaluate(()=>[...document.querySelectorAll('details button')].find(b=>b.textContent==='Next').click());
    assert.match(await text(),/6–10 of 43/);
    await page.evaluate(()=>{window.caseCount=1;window.dispatchEvent(new Event('focus'));});
    await page.waitForFunction(()=>document.querySelector('summary').innerText.includes('(1)'));
    assert.equal(await page.$$eval('details a',xs=>xs.length),1);
    await page.evaluate(()=>{window.caseCount=0;window.dispatchEvent(new Event('focus'));});
    await page.waitForFunction(()=>!document.querySelector('details'));await page.close();
  }
  console.log('Passed mobile and desktop service summary, paging, case link, live refresh, empty queue, payroll error and retry.');
}finally{await browser.close();await fs.rm(dir,{recursive:true,force:true});}
