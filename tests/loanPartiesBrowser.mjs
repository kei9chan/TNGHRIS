// Smoke-test the isolated preview with the project's pinned browser and actual routes.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';

const server=createServer(async(req,res)=>{
  const path=req.url==='/'?'/index.html':req.url;
  if(!/^\/(sql\/)?[\w.-]+\.(js|css|html|wasm|json|data)$/.test(path)){res.writeHead(404).end();return;}
  try{
    const mime={js:'text/javascript',css:'text/css',html:'text/html',wasm:'application/wasm',json:'application/json'};
    const file=await readFile('dist'+path);
    res.writeHead(200,{'Content-Type':mime[path.split('.').pop()]||'application/octet-stream'}).end(file);
  }catch{res.writeHead(404).end();}
});
const browser=await puppeteer.launch({headless:true,args:chromium.args,executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chromium.executablePath()});
try{
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const p=await browser.newPage(),external=[],errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(base+'/'))external.push(r.url());});
  p.on('console',msg=>{if(msg.type()==='error')console.log('Preview check',msg.text().slice(0,200));});
  await p.goto(base);
  const visible=text=>p.waitForFunction(t=>document.body.innerText.includes(t),{},text);
  await visible('DEMO-01');
  await visible('Finance verification · Company loans');await p.waitForFunction(()=>document.body.innerText.toLowerCase().includes('priority 1 · review first'));
  const labels=await p.evaluate(()=>document.body.textContent);
  assert.match(labels,/ATHOUSANDCONCEPTS INC\. · Trade name The Dessert Museum/);
  assert.doesNotMatch(labels,/TNG|corporat/i);
  const click=(id,selector)=>p.evaluate((ref,sel)=>[...document.querySelectorAll('tr')].find(r=>r.textContent.includes(ref)).querySelector(sel).click(),id,selector);
  await click('DEMO-01','button');
  await visible('48 paydays');await visible('separate signed supplement');
  const openReview=label=>p.evaluate(t=>[...document.querySelectorAll('summary')].find(s=>s.textContent.includes(t)).click(),label);
  await openReview('Prepare a correction supplement');
  await visible('Proposed terms');await visible('Payroll deduction authority is reviewed separately');await visible('Assigned to Sample 8');
  assert.doesNotMatch(await p.evaluate(()=>document.body.innerText),/Sign and send to employee|Verify terms and balance for HR/);
  await p.type('textarea[aria-label="Reason for the correction"]','Example of a correction');
  await openReview('Prepare a correction supplement');
  await p.waitForFunction(()=>!document.querySelector('textarea[aria-label="Reason for the correction"]'));
  await openReview('Prepare a correction supplement');await visible('Proposed terms');
  assert.equal(await p.$eval('textarea[aria-label="Reason for the correction"]',el=>el.value),'');
  await p.type('textarea[aria-label="Reason for the correction"]','Review sample credits');
  await p.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Save draft revision').click());
  await visible('Saved a new internal revision');
  await openReview('Prepare a correction supplement');
  await p.waitForFunction(()=>!document.querySelector('textarea[aria-label="Reason for the correction"]'));
  await openReview('Prepare a correction supplement');await visible('Revision 2');
  assert.equal(await p.$eval('textarea[aria-label="Reason for the correction"]',el=>el.value),'Review sample credits');
  await click('DEMO-04','button');await visible('Preview agency acknowledgment');
  await openReview('Preview agency acknowledgment');await visible('SSS loan statement');
  await visible('Keep the existing remittance deadlines');
  await click('DEMO-01','a');
  await visible('outside the original acknowledgment');
  assert.doesNotMatch(await p.$eval('article',el=>el.innerText),/ATHOUSANDCONCEPTS/);
  await p.setViewport({width:390,height:844});
  await p.click('a');await visible('DEMO-02');await click('DEMO-02','button');
  await visible('Trade name · The Dessert Museum');
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  console.log('PASS loan labels, isolated original, review blocks, narrow screen and no external requests');
}finally{await browser.close();server.close();}
