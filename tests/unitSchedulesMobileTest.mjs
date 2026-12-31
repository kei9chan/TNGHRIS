import assert from 'node:assert/strict';
import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import postcss from 'postcss';
import tailwind from 'tailwindcss';

const fixtures={
 useAuth:'export const useAuth=()=>({user:window.viewer})',
 ApprovalNavigation:'export const ApprovalDialogNavigation=()=>null',
 Gate:'export const useAcknowledgmentGate=()=>({});export const GateMessage=()=>null',
 employeeHelpRead:'export const employeeHelpRead=(...args)=>window.read(...args)'
};
const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';
 import {MemoryRouter} from 'react-router-dom';
 import Unit from './pages/payroll/UnitSchedules';
 import MySchedule from './pages/payroll/MySchedule';
 const root=createRoot(document.getElementById('root'));
 window.mount=personal=>root.render(<MemoryRouter>{personal?<MySchedule/>:<Unit/>}</MemoryRouter>);
 `},bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'fixture',setup(b){
 b.onResolve({filter:/\/(useAuth|ApprovalNavigation|Gate|employeeHelpRead)$/},a=>({namespace:'fixture',path:a.path.split('/').pop()}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:fixtures[a.path]}));
}}]});
const css=(await postcss([tailwind({content:['./components/payroll/PublishedMonth.tsx','./components/ui/Modal.tsx','./pages/payroll/{MySchedule,UnitSchedules}.tsx']})]).process('@tailwind base;@tailwind utilities;',{from:undefined})).css;
const browser=await puppeteer.launch({args:chromium.args,executablePath:process.env.CHROME_PATH||await chromium.executablePath()});
try{
 const p=await browser.newPage();
 p.setDefaultTimeout(4000);
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.setViewport({width:360,height:760,isMobile:true,hasTouch:true});
 await p.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>');
 await p.addStyleTag({content:css});
 await p.evaluate(()=>{
  const Original=Date;
  window.Date=class extends Original{constructor(...args){super(...(args.length?args:[Original.parse('2026-12-31T03:00Z')]))}static now(){return +new window.Date()}};
  window.viewer={id:'viewer',role:'Employee'};
  window.calls=[];
  const entries=[{kind:'rest',date:'2026-12-31',name:'Rest day'},{kind:'work',date:'2027-01-01',area:'Sample desk',start:'20:00',end:'04:00',endDayOffset:1}];
  const base={department:'Sample',position:'Sample',entries,events:[{label:'WFH',from:'2027-01-01',to:'2027-01-01'}]};
  window.read=async(name,args)=>{
   calls.push([name,args]);
   if(name==='get_my_published_weeks')return [{employeeId:'viewer',week:'2026-12-28',activeVersion:1,before:entries}];
   if(name!=='get_unit_published_schedule')throw Error('Unexpected request');
   const unit=args.p_unit||'A';
   const people=unit==='A'?[{...base,id:'d',name:'Direct',canEdit:true,direct:true},{...base,id:'v',name:'Observer',canEdit:false},{...base,id:'o',name:'Operations',canEdit:true}]:[{...base,id:'b',name:'Second'}];
   return {viewer:window.wrong?'someone':'viewer',unit,units:[{id:'A',name:'A'},{id:'B',name:'B'}],people:people.filter(x=>!args.p_employee||args.p_employee===x.id)};
  };
 });
 await p.addScriptTag({content:outputFiles[0].text});
 const see=async text=>p.waitForFunction(t=>document.body.innerText.includes(t),{},text);
 const click=async label=>{await p.waitForSelector('[aria-label="'+label+'"]');await p.click('[aria-label="'+label+'"]')};
 const press=async text=>p.evaluate(t=>[...document.querySelectorAll('button')].find(b=>b.innerText===t).click(),text);
 const fits=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && [...document.querySelectorAll('[role="dialog"] *')].every(e=>e.getBoundingClientRect().right<=innerWidth+1)));
 await p.evaluate(()=>mount(false));await see('manager access required');
 assert.equal(await p.evaluate(()=>calls.length),0);
 await p.evaluate(()=>{viewer.roles=['Business Unit Manager'];mount(false)});
 for(const text of ['My direct reports','Other employees I can schedule','Other teams · View only','Sample desk','WFH','(+1 day)'])await see(text);
 await fits();
 await p.type('input','observer');await p.waitForFunction(()=>document.querySelectorAll('article').length===1);
 await click('Month view for Observer');await see('December 2026');await p.waitForSelector('[aria-pressed=true]');await fits();
 assert.equal(await p.$$eval('[role=dialog] button[aria-pressed]',els=>els.length),31);
 assert.equal(await p.$$eval('[role=dialog] a',els=>els.length),0);
 await click('Next month');await see('January 2027');await p.waitForSelector('[aria-pressed=true]');
 assert.match(await p.$eval('[role=dialog]',e=>e.innerText),/Sample desk/);
 assert.deepEqual(await p.evaluate(()=>calls.at(-1)[1]),{p_start:'2027-01-01',p_unit:'A',p_employee:'v'});
 await click('Previous month');await see('December 2026');await click('Close modal');
 await p.select('select','B');await see('Second');assert.ok(!await p.evaluate(()=>document.body.innerText.includes('Observer')));
 await p.evaluate(()=>window.wrong=true);await click('Next week');await see('Unit schedules unavailable');
 assert.ok(!await p.evaluate(()=>document.body.innerText.includes('Second')));
 await p.evaluate(()=>window.wrong=false);await press('Retry');await see('Second');
 await p.evaluate(()=>mount(true));await see('My Published Schedule');await press('Month');await see('Change this rest day');await fits();
 await click('Next month');await see('January 2027');await p.waitForSelector('button[aria-pressed].min-h-16');
 assert.equal(await p.evaluate(()=>calls.at(-1)[1].p_count),5);
 await press('Week');await see('Previous week');
 assert.deepEqual(errors,[]);
 console.log('PASS mobile role gate, grouped access, overnight, area, WFH, search, month boundary, unit switch, mismatched viewer, retry and personal month.');
}finally{await browser.close()}
