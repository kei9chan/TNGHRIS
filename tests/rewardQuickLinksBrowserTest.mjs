import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';

const venues = [
  {id:'roof',name:'The Fun Roof',standard_amount:5000,live_amount:10000,live_enabled:true,food_drink_amount:1000},
  {id:'beach',name:'Inflatable Island Beach Club',standard_amount:5000,live_amount:10000,live_enabled:true,food_drink_amount:1000},
  {id:'other',name:'Other venue',standard_amount:2000,live_amount:4000,live_enabled:true,food_drink_amount:null},
];
const dashboard = `
import React from 'react'; import {createRoot} from 'react-dom/client'; import {MemoryRouter} from 'react-router-dom';
import QuickLinks from './components/dashboard/QuickLinks'; import Rates from './modules/operations/TheftRewardRates';
const root=createRoot(document.querySelector('main'));
window.draw=()=>root.render(<MemoryRouter><QuickLinks/><Rates key={window.unit} unit={window.unit} expanded/></MemoryRouter>);
window.viewer='A';window.unit='roof';window.calls=[];window.draw();`;
const sdk=`
export const supabase={rpc:async (name,args)=>{
  if(name==='has_my_inventory_charge'){
    const visible=window.viewer==='B';if(window.pause)await window.pause;
    return {data:visible};
  }
  if(name==='theft_bod_settings'){
    window.calls.push(args);
    return {data:{revision:args.p_version===null?1:2,standard_amount:5000,live_amount:10000,live_enabled:true,
      food_drink_amount:args.p_unit==='other'?null:args.p_food_drink??1000}};
  }
  throw Error(name);
}};`;
const app = await build({stdin:{contents:dashboard,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'browser',jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'fixture',setup(b){
    b.onResolve({filter:/\/useAuth$|\/usePermissions$|supabaseClient$/},a=>({path:a.path.split('/').pop(),namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='supabaseClient'?sdk:a.path==='useAuth'?
      'export const useAuth=()=>({user:{id:window.viewer,businessUnitId:"roof"}});':
      'export const usePermissions=()=>({can:()=>true,workflowCan:()=>true,getIrAccess:()=>({canCreate:true})});'}));
  }}]});
const portal=await build({entryPoints:['report-theft/main.tsx'],bundle:true,write:false,outdir:'fixture',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
const posts=[],requests=[];
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname==='/dashboard'){res.setHeader('Content-Type','text/html');res.end('<main></main><script src="/test.js"></script>');return;}
  if(url.pathname==='/test.js'){res.setHeader('Content-Type','text/javascript');res.end(app.outputFiles[0].contents);return;}
  if(url.pathname==='/api/report-theft'){
    res.setHeader('Content-Type','application/json');
    if(req.method==='GET'){
      const unit=venues.find(v=>v.id===url.searchParams.get('unit'));
      if(!unit)res.statusCode=404;
      res.end(JSON.stringify({unit}));return;
    }
    let text='';for await(const chunk of req)text+=chunk;const body=JSON.parse(text);
    if(!body.action){assert.equal(body.unit,undefined);posts.push({...body,unit:url.searchParams.get('unit')});}
    res.end(JSON.stringify(body.action?{files:[]}:{received_at:'2026-12-01T00:00:00Z'}));return;
  }
  if(url.pathname==='/report-theft/'){
    requests.push(req.headers.referer);res.setHeader('Content-Type','text/html');
    res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/main.css"><main id="root"></main><script src="/main.js"></script>');return;
  }
  const file=portal.outputFiles.find(f=>path.basename(f.path)===url.pathname.slice(1));
  if(file){res.setHeader('Content-Type',url.pathname.endsWith('.css')?'text/css':'text/javascript');res.end(file.contents);return;}
  res.statusCode=404;res.end();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await puppeteer.launch({headless:true,executablePath:await chromium.executablePath(),args:chromium.args});
try{
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewport({width:390,height:844});await page.goto(origin+'/dashboard');
  await page.waitForSelector('input[type=number]');
  const link='a[href="/my-inventory-charges"]',reward='a[href="/report-theft/?unit=roof"]';
  assert.equal(await page.$(link),null);
  await page.evaluate(()=>{window.viewer='B';window.draw()});await page.waitForSelector(link);
  await page.evaluate(()=>{window.pause=new Promise(r=>window.finish=r);window.dispatchEvent(new Event('focus'));window.viewer='C';window.draw()});
  await page.waitForFunction(()=>!document.querySelector('a[href="/my-inventory-charges"]'));
  await page.evaluate(()=>{window.finish();window.pause=null});assert.equal(await page.$(link),null);
  assert.equal(await page.$eval(reward,a=>a.referrerPolicy),'no-referrer');
  assert.equal(await page.$eval(reward,a=>a.className.includes('border-amber-500')),true);
  const controls=await page.$$('input[type=number]');assert.equal(controls.length,2);
  await controls[0].click({clickCount:3});await controls[0].type('5500');
  await page.click('details form button');
  await page.waitForFunction(()=>window.calls.some(c=>c.p_standard===5500));
  await page.click(reward);await page.waitForSelector('.offer');assert.equal(requests[0],undefined);
  assert.equal(await page.$('select'),null);
  assert.equal(await page.$eval('.offer h2',el=>el.textContent),'Rewards for The Fun Roof');
  assert.equal(await page.$('input[name="incident-type"]'),null);
  await page.click('input[name=timing][value=live]');
  await page.type('input[placeholder*="Station"]','Test kitchen');
  await page.click('button[lang="fil"]');
  await page.waitForFunction(()=>document.documentElement.lang==='fil'&&document.body.innerText.includes('Nangyayari ngayon'));
  assert.ok(await page.$eval('.reward-total',e=>e.textContent.includes('₱10,000')&&e.textContent.includes('₱5,000')));
  assert.equal(await page.$eval('input[placeholder*="kusina"]',e=>e.value),'Test kitchen');
  assert.equal(await page.$eval('input[name=timing][value=live]',e=>e.checked),true);
  await page.click('input[name=timing][value=earlier]');
  await page.type('input[placeholder*="Sabado"]','Sabado');await page.type('textarea','Fixture report');
  assert.equal(await page.$eval('.reward-total strong',e=>e.textContent),'₱5,000');
  await page.click('button.submit');await page.waitForSelector('.receipt output');
  assert.equal(posts.length,1);assert.equal(posts[0].unit,'roof');assert.equal(posts[0].offered_amount,5000);
  assert.equal(posts[0].timing,'earlier');assert.equal(posts[0].employee_id,undefined);
  assert.ok(await page.$eval('.receipt',e=>e.textContent.includes('Natanggap ang report mo')));
  for(const suffix of ['', '?unit=missing','?unit=roof&unit=beach']){
    await page.goto(origin+'/report-theft/'+suffix);await page.waitForFunction(()=>document.querySelector('[role=status]')&&!document.body.innerText.includes('Loading venue'));
    assert.equal(await page.$('form button.submit'),null);
    assert.equal(await page.$('select'),null);assert.ok(await page.$('a[href="#claim"]'));
  }
  await page.goto(origin+'/report-theft/?unit=beach&lang=fil#qr');
  await page.waitForSelector('.poster img');
  assert.ok(await page.$eval('.offer h2',el=>el.textContent.includes('Inflatable Island Beach Club')));
  assert.equal(await page.$('select'),null);
  await page.goto(origin+'/report-theft/#claim');await page.waitForSelector('input[placeholder*="32-character"]');
  assert.deepEqual(errors,[]);console.log('PASS — private highlighted link, account-specific charges, BU settings, retired food reward, bilingual timing, preserved drafts and a submitted mobile fixture claim.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
