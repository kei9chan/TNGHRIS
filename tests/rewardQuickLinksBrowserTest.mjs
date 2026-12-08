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
  if(name==='theft_bod_reward_settings'){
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
      'export const useAuth=()=>({user:{id:window.viewer}});':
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
    if(req.method==='GET'){res.end(JSON.stringify({units:venues}));return;}
    let text='';for await(const chunk of req)text+=chunk;const body=JSON.parse(text);
    if(!body.action)posts.push(body);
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
  const link='a[href="/my-inventory-charges"]',reward='a[href="/report-theft/"]';
  assert.equal(await page.$(link),null);
  await page.evaluate(()=>{window.viewer='B';window.draw()});await page.waitForSelector(link);
  await page.evaluate(()=>{window.pause=new Promise(r=>window.finish=r);window.dispatchEvent(new Event('focus'));window.viewer='C';window.draw()});
  await page.waitForFunction(()=>!document.querySelector('a[href="/my-inventory-charges"]'));
  await page.evaluate(()=>{window.finish();window.pause=null});assert.equal(await page.$(link),null);
  assert.equal(await page.$eval(reward,a=>a.referrerPolicy),'no-referrer');
  assert.equal(await page.$eval(reward,a=>a.className.includes('border-amber-500')),true);
  const foodInput='input[type=number]';
  assert.equal((await page.$$eval(foodInput,inputs=>inputs.map(i=>i.value))).at(-1),'1000');
  const inputs=await page.$$(foodInput);await inputs.at(-1).click({clickCount:3});await inputs.at(-1).type('1500');
  await page.click('details button[type=submit], details form button');
  await page.waitForFunction(()=>window.calls.some(c=>c.p_food_drink===1500));
  await page.evaluate(()=>{window.unit='other';window.draw()});
  await page.waitForFunction(()=>document.querySelectorAll('input[type=number]').length===2);
  await page.click(reward);await page.waitForSelector('select');
  assert.equal(requests[0],undefined);
  await page.select('select','roof');
  assert.equal(await page.$$eval('input[name="incident-type"]:checked',a=>a.length),0);
  await page.click('input[name="incident-type"][value="food_drink"]');await page.click('input[name=timing][value=live]');
  await page.waitForFunction(()=>document.querySelector('.reward-total')?.textContent.includes('₱1,000'));
  await page.select('select','other');
  assert.equal(await page.$('input[name="incident-type"]'),null);
  await page.click('input[name=timing][value=live]');
  await page.waitForFunction(()=>document.querySelector('.reward-total')?.textContent.includes('₱4,000'));
  await page.select('select','beach');await page.click('input[name=timing][value=earlier]');
  assert.equal(await page.$eval('button.submit',b=>b.disabled),true);
  await page.click('input[name="incident-type"][value="food_drink"]');
  await page.type('input[placeholder*="Saturday"]','Last Saturday');await page.type('input[placeholder*="Station"]','Fixture kitchen');await page.type('textarea','Fixture report');
  await page.click('button.submit');await page.waitForSelector('.receipt output');
  assert.equal(posts.length,1);assert.equal(posts[0].unit,'beach');assert.equal(posts[0].incident_type,'food_drink');assert.equal(posts[0].offered_amount,1000);
  assert.equal(posts[0].timing,'earlier');assert.equal(posts[0].employee_id,undefined);
  assert.deepEqual(errors,[]);console.log('PASS — private highlighted link, account-specific charges, BU settings, eligible categories, timing, selection resets and a submitted mobile fixture claim.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
