import assert from 'node:assert/strict';
import { build } from 'esbuild';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';

const harness = `
import React from 'react'; import {createRoot} from 'react-dom/client'; import {MemoryRouter} from 'react-router-dom';
import FaqBot from './components/helpdesk/FaqBot';
const root=createRoot(document.querySelector('main'));
window.draw=()=>root.render(<MemoryRouter initialEntries={['/helpdesk/knowledge-base']}><FaqBot/></MemoryRouter>);
window.draw();`;
const sdk = `
const rows={
 kb_articles:[{id:'doc',title:'Paid leave',slug:'paid-leave',category_id:'hr',content:'Apply in HRIS.',tags:null}],
 discipline_entries:[{code:'A-1',category:'Attendance',description:'Reporting an absence'}],
 discipline_categories:[]
};
export const supabase={
 from(table){
  const q={select(){return q},order(){return q},eq(){return q},or(){return q},is(){return q},then(ok,err){
    window.calls.push(table);return Promise.resolve(table==='kb_articles' && window.failArticles?{error:{message:'offline'}}:{data:rows[table]}).then(ok,err);
  }};return q;
 },
 async rpc(name){
   window.calls.push(name);
   if(name==='faq_unlinked_telegram_roster'){
     if(window.failRoster)return {error:{code:'57014'}};
     return {data:{total:14,checkedAt:'2026-12-01T00:00:00Z',units:[{unit:'Unit One',names:Array.from({length:window.remaining},(_,i)=>'Person '+(i+1))},{unit:'Unit Two',names:['Last Person']}]}};
   }
   if(name==='telegram_account')return {data:{connected:false}};
   if(name==='faq_published_memos')return {data:[{title:'Attendance memo',id:'memo',body:'Reporting an absence',tags:null}]};
   throw Error(name);
 }
};`;
const artifact = await build({
  stdin:{contents:harness,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,platform:'browser',jsx:'automatic',logLevel:'silent',
  define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'fixtures',setup(b){
    b.onResolve({filter:/supabaseClient$|\/useAuth$|\/PermissionsContext$/},args=>({path:args.path.split('/').pop(),namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='supabaseClient'?sdk:
      args.path==='useAuth'?"export const useAuth=()=>({user:{id:window.viewer}})":
      "export const usePermissionsContext=()=>({effectiveRbac:{authorized:true,roles:[window.viewer],dataScope:{type:'GLOBAL'},features:{Employees:['view'],Helpdesk:['view'],CodeOfDiscipline:['view']}}})"}));
  }}],
});
const browser = await puppeteer.launch({args:chromium.args,executablePath:await chromium.executablePath(),headless:true});
try {
  const page = await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
  await page.setContent('<main></main>');
  await page.evaluate(()=>{window.viewer='Board of Director';window.calls=[];window.remaining=12;});
  await page.addScriptTag({content:artifact.outputFiles[0].text});
  const wait = text => page.waitForFunction(value=>document.querySelector('[role="dialog"]')?.innerText.includes(value),{},text);
  const open = async()=>{await page.waitForSelector('[aria-label="Open FAQ Bot"]');await page.click('[aria-label="Open FAQ Bot"]');};
  const ask = async text=>{await page.type('[aria-label="Ask a question"]',text);await page.keyboard.press('Enter');};
  const click = text=>page.evaluate(s=>[...document.querySelectorAll('button')].find(b=>b.textContent===s).click(),text);

  await open(); assert.deepEqual(await page.evaluate(()=>window.calls),[]);
  await click('Who hasn’t connected to Telegram?'); await wait('13 of 14');
  await page.click('summary'); await wait('Person 12');
  await page.type('input[type=search]','last person'); await wait('Last Person');
  assert.equal(await page.$$eval('details',d=>d.length),1);
  await page.evaluate(()=>{window.failRoster=true;}); await click('Refresh list'); await wait('could not load');
  assert.equal(await page.$$eval('details',d=>d.length),0);
  await page.evaluate(()=>{window.failRoster=false;window.remaining=11;}); await click('Retry'); await wait('12 of 14');
  await ask('Can you list down all the people now yet connected to our Telegram?');
  await page.waitForFunction(()=>document.querySelectorAll('section[aria-label*="connected"]').length===2);
  await ask('What is the policy on paid leave?');await wait('Paid leave');
  assert.equal(await page.$eval('a[href*="paid-leave"]',a=>a.getAttribute('href')),'/helpdesk/knowledge-base?article=paid-leave');
  await page.evaluate(()=>{window.failArticles=true;}); await ask('How do I find attendance?');
  await wait('Couldn’t search articles'); await wait('Reporting an absence'); await wait('Attendance memo');
  await page.evaluate(()=>{window.viewer='Employee';window.draw();}); await open();
  assert.equal(await page.$$eval('details',d=>d.length),0);
  await ask('Sino ang hindi pa naka-connect sa Telegram?');await wait('staff list is restricted');
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c==='faq_unlinked_telegram_roster').length),4);
  await ask('How do I connect Telegram?');await wait('You haven’t connected your HRIS account');
  assert.equal(await page.$$eval('a[href="/my-profile"]',a=>a.length),2);
  assert.deepEqual(errors,[]);
  console.log('PASS — mobile FAQ, complete searchable roster and refresh, typo and Filipino questions, policy links, partial source failure, personal status and account switching.');
} finally {await browser.close();}
