import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';

const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dashboard-tasks-'));
const fixtures={
  auth:`export const useAuth=()=>({user:{id:'hr',role:window.testRole,roles:window.testRole==='Board of Director'?['Admin']:[]}});`,
  service:`export const supabase={rpc:async (name,args)=>{
    if(name==='get_payroll_break_review_inbox')return window.payrollReady?{data:[]}:{error:{message:'canceling statement due to statement timeout'}};
    if(name==='record_nte_receipt'){
      window.saves.push(args);
      if(window.failOnce){window.failOnce=false;return {error:{message:'Could not confirm receipt. Retry.'}};}
      await new Promise(resolve=>setTimeout(resolve,40));window.served.push(args.p_nte_id);return {data:null};
    }
    if(name==='manage_nte_service'){
      window.commands.push(args);
      if(args.p_action==='assign')for(const item of args.p_cases)window.owners[item.id]=args.p_assignee;
      return {data:{affected:args.p_cases.length,notified:1,telegramQueued:1}};
    }
    const mode=window.testRole==='HR Manager'?'manager':window.testRole==='HR Staff'?'staff':'monitor';
    const cases=Array.from({length:window.caseCount},(_,i)=>({id:'case-'+i,number:'NTE-'+i,employee:'Employee '+i,days:i===0?5:3,
      unitId:i%2?'B':'A',unit:i%2?'Unit B':'Unit A',version:1,revision:0,canRecord:mode!=='monitor',
      assignee:window.owners['case-'+i]||null,owner:window.owners['case-'+i]?'Assigned HR':null})).filter(c=>!window.served.includes(c.id));
    return {data:{mode,cases:mode==='staff'?cases.filter(c=>c.assignee==='staff'):cases,staff:mode==='manager'?[{id:'staff',name:'Assigned HR',eligible:cases.map(c=>c.id)}]:[]}};
  }};`
};
const browser=await puppeteer.launch({executablePath:process.env.CHROME_EXECUTABLE||await chromium.executablePath(),args:chromium.args,headless:true});
try{
  await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';
    import Monitor,{usePersonalServiceAction} from './components/dashboard/PersonalServiceAction';import Inbox from './modules/payroll/PayrollAttendanceInbox';
    function Dashboard(){return <><Inbox/><Monitor/><section aria-label="Action Items">{usePersonalServiceAction()}</section></>}
    createRoot(document.getElementById('root')).render(<MemoryRouter><Dashboard/></MemoryRouter>);`,resolveDir:process.cwd(),loader:'tsx'},
    bundle:true,outfile:path.join(dir,'app.js'),plugins:[{name:'fixtures',setup(b){
      b.onResolve({filter:/services\/supabaseClient$|hooks\/useAuth$/},a=>({path:a.path.endsWith('useAuth')?'auth':'service',namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:fixtures[a.path]}));
    }}]});
  await fs.writeFile(path.join(dir,'index.html'),'<meta name="viewport" content="width=device-width"><div id="root"></div><script>window.testRole=new URLSearchParams(location.search).get("role")||"HR Manager";window.caseCount=43;window.saves=[];window.commands=[];window.owners={"case-1":"staff"};window.served=[];window.failOnce=true</script><script src="app.js"></script>');
  for(const width of [390,1365]){
    const page=await browser.newPage();await page.setViewport({width,height:840});
    await page.goto('file://'+path.join(dir,'index.html'));
    await page.waitForSelector('summary');const text=()=>page.evaluate(()=>document.body.innerText);
    assert.match(await text(),/personal service \(43\)/);assert.match(await text(),/Longest wait 5 days/);
    assert.doesNotMatch(await text(),/Employee 0|0 batches|0 attendance dates|statement timeout/);
    assert.match(await text(),/Payroll attendance approvals could not load/);
    await page.evaluate(()=>{window.payrollReady=true;document.querySelector('[role=alert] button').click();});
    await page.waitForFunction(()=>!document.querySelector('[aria-label="Payroll attendance approvals"]'));
    await page.click('summary');assert.equal(await page.$$eval('details a',xs=>xs.length),10);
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
    assert.match(await text(),/Receipt recorded for Employee 1/);
    assert.equal(await page.$('details a[href*="case-1#"]'),null);
    assert.equal(await page.$eval('details',d=>d.open),true);
    await page.evaluate(()=>[...document.querySelectorAll('details button')].find(b=>b.textContent==='Next').click());
    assert.match(await text(),/11–20 of 42/);
    await page.select('details select','A');
    await page.click('fieldset input[type=checkbox]');
    await page.select('fieldset select','staff');
    const clickText=label=>page.evaluate(label=>[...document.querySelectorAll('details button')].find(b=>b.textContent===label)?.click(),label);
    await clickText('Assign selected');
    await page.waitForFunction(()=>document.querySelector('[role=status]')?.textContent.includes('22 notices assigned'));
    let commands=await page.evaluate(()=>window.commands);
    assert.equal(commands[0].p_cases.length,22);assert(commands[0].p_cases.every(c=>Number(c.id.split('-')[1])%2===0));
    await page.click('fieldset input[type=checkbox]');await clickText('Remind assigned staff');
    await page.waitForFunction(()=>window.commands.length===2);await clickText('Send notice via Telegram');await clickText('Send employee link');
    await page.waitForFunction(()=>window.commands.length===3);
    assert.equal(await page.$eval('summary',s=>s.innerText.includes('(42)')),true);
    await page.select('details select','all');
    await page.evaluate(()=>{window.caseCount=1;window.dispatchEvent(new Event('focus'));});
    await page.waitForFunction(()=>document.querySelector('summary').innerText.includes('(1)'));
    assert.equal(await page.$$eval('details a',xs=>xs.length),1);
    await page.evaluate(()=>{window.caseCount=0;window.dispatchEvent(new Event('focus'));});
    await page.waitForFunction(()=>!document.querySelector('details'));await page.close();
  }
  for(const role of ['Board of Director','HR Staff']){
    const page=await browser.newPage();await page.goto('file://'+path.join(dir,'index.html')+'?role='+encodeURIComponent(role)+'#nte-personal-service');
    await page.waitForSelector('details[open]');const html=await page.$eval('details',d=>d.innerText);
    assert.doesNotMatch(html,/Assign selected|Select all/);
    if(role==='Board of Director'){assert.match(html,/monitoring \(43\)/);assert.doesNotMatch(html,/Record personal service|Send notice via Telegram/);}
    else{assert.match(html,/My personal service assignments \(1\)/);assert.match(html,/Record personal service/);}
    await page.close();
  }
  console.log('Passed mobile and desktop BU selection across pages, assignment, reminders, employee links, HR-only receipts, director monitoring, receipt retry, double-submit and payroll retry.');
}finally{await browser.close();await fs.rm(dir,{recursive:true,force:true});}
