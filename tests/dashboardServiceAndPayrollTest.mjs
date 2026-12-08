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
  service:`export const supabase={rpc:async (name,args)=>{
    if(name==='get_payroll_break_review_inbox')return window.payrollReady?{data:[]}:{error:{message:'canceling statement due to statement timeout'}};
    if(name==='record_nte_receipt'){
      window.saves.push(args);
      if(window.failOnce){window.failOnce=false;return {error:{message:'Could not confirm receipt. Retry.'}};}
      await new Promise(resolve=>setTimeout(resolve,40));window.served.push(args.p_nte_id);return {data:null};
    }
    return {data:Array.from({length:window.caseCount},(_,i)=>({id:'case-'+i,number:'NTE-'+i,employee:'Employee '+i,days:i===0?5:3})).filter(c=>!window.served.includes(c.id))};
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
  await fs.writeFile(path.join(dir,'index.html'),'<meta name="viewport" content="width=device-width"><div id="root"></div><script>window.caseCount=43;window.saves=[];window.served=[];window.failOnce=true</script><script src="app.js"></script>');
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
    await page.click('li:nth-child(2) button');
    assert.equal(await page.$eval('form button[type=submit]',b=>b.disabled),true);
    await page.evaluate(()=>[...document.querySelectorAll('form button')].find(b=>b.textContent==='Cancel').click());
    assert.deepEqual(await page.evaluate(()=>window.saves),[]);
    await page.click('li:nth-child(2) button');
    await page.$eval('input[type=datetime-local]',input=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2026-12-08T11:35');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await page.type('form textarea','Signed copy HR-123');
    await page.click('form button[type=submit]');await page.waitForSelector('form [role=alert]');
    assert.equal(await page.$eval('form textarea',el=>el.value),'Signed copy HR-123');
    await page.evaluate(()=>{const form=document.querySelector('form');form.requestSubmit();form.requestSubmit();});
    await page.waitForFunction(()=>document.querySelector('summary').textContent.includes('(42)'));
    const saves=await page.evaluate(()=>window.saves);
    assert.equal(saves.length,2);assert.deepEqual(saves[1],{p_nte_id:'case-1',p_received_at:'2026-12-08T11:35+08:00',p_proof:'Served personally — Signed copy HR-123'});
    assert.match(await text(),/Receipt recorded for NTE-1/);
    assert.equal(await page.$('details a[href*="case-1#"]'),null);
    assert.equal(await page.$eval('details',d=>d.open),true);
    await page.evaluate(()=>[...document.querySelectorAll('details button')].find(b=>b.textContent==='Next').click());
    assert.match(await text(),/6–10 of 42/);
    await page.evaluate(()=>{window.caseCount=1;window.dispatchEvent(new Event('focus'));});
    await page.waitForFunction(()=>document.querySelector('summary').innerText.includes('(1)'));
    assert.equal(await page.$$eval('details a',xs=>xs.length),1);
    await page.evaluate(()=>{window.caseCount=0;window.dispatchEvent(new Event('focus'));});
    await page.waitForFunction(()=>!document.querySelector('details'));await page.close();
  }
  console.log('Passed mobile and desktop service summary, paging, inline recording, failed save retry, double-submit protection, case link, live refresh, empty queue, payroll error and retry.');
}finally{await browser.close();await fs.rm(dir,{recursive:true,force:true});}
