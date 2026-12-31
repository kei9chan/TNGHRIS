import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import assert from 'node:assert/strict';
const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {HolidayPlanning,HolidayDate} from './components/payroll/HolidayPlanning';
createRoot(document.getElementById('root')).render(<HolidayPlanning week="2099-01-05" scope="direct" open={()=>{}}>
 <HolidayDate date="2099-01-06"/>
</HolidayPlanning>);
`},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'fixtures',setup(b){
 b.onResolve({filter:/supabaseClient$/},()=>({path:'stub',namespace:'test'}));
 b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const supabase={rpc:(name,args)=>window.rpc(name,args)}'}));
}}]});
const browser=await puppeteer.launch({args:chromium.args,executablePath:process.env.CHROME_PATH||await chromium.executablePath()});
try{
 const page=await browser.newPage();
 await page.setViewport({width:360,height:740,isMobile:true,hasTouch:true});
 await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>');
 await page.evaluate(()=>{
  const plans=['2001-01-01','2099-01-06','2099-01-07'].flatMap(date=>['A','B','C'].map(unit=>({
   unit,branch:unit,date,event:date,title:'Sample',version:1,revision:1,required:null,selected:[],
   people:[{employee:'work',person:'Working',ready:true,detail:'Published'},{employee:'off',person:'Rest',ready:false,detail:'Rest day'}]
  })));
  window.writes=[];
  window.rpc=async(name,args)=>{
   if(args.p_save){
    writes.push({name,...args.p_save});
    const p=plans.find(p=>p.event===args.p_save.event&&p.unit===args.p_save.unit);
    Object.assign(p,args.p_save);p.revision++;
   }
   return {data:plans};
  };
 });
 await page.addScriptTag({content:outputFiles[0].text});
 await page.waitForSelector('summary');
 const body=()=>page.evaluate(()=>document.body.innerText);
 assert.match(await body(),/Optional planning/);assert.match(await body(),/HOLIDAY/);
 assert.doesNotMatch(await body(),/Sample|Choose duty staff|below target/);
 await page.click('summary');
 assert.equal(await page.$$eval('details details',nodes=>nodes.length),3);
 assert.doesNotMatch(await body(),/2001-01-01 · Sample/);
 await page.click('details details summary');
 const click=t=>page.evaluate(text=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(text)).click(),t);
 await click('Use published shifts');
 assert.deepEqual(await page.evaluate(()=>writes),[]);
 await click('Save duty plan');
 await page.waitForFunction(()=>writes.length===1);
 const [saved]=await page.evaluate(()=>writes);
 assert.deepEqual(saved.selected,['work']);assert.equal(saved.required,1);assert.equal(saved.name,'holiday_builder_week');
 await click('2001-01-01');
 await page.waitForFunction(()=>document.querySelector('fieldset').disabled);
 console.log('PASS collapsed holidays, date selection, shift prefill, no auto-save, no past edits.');
}finally{await browser.close()}
