import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import assert from 'node:assert/strict';
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {EmployeePreview} from './modules/documents/DocumentCenter';
 const root=createRoot(document.querySelector('main'));
 const render=(snapshot)=>root.render(<EmployeePreview
   batch={{mode:'agreement',category:'Employment contract',title:'Employment contract'}}
   data={{item:{name:'Sample employee',number:'TEST',employer:'Example Inc.',status:'Needs review'},
   body:'Operations Lead • PHP 25000 monthly • 1 January 2027 • Annex A',token:'fixture',
   protectedContract:true,snapshot}} exit={()=>{}} approve={terms=>render({...terms,recorded:'test',fingerprint:'f'.repeat(64)})}/>);
 render();
`},bundle:true,write:false,plugins:[{name:'offline',setup(b){
 b.onResolve({filter:/Evidence$|Signing$|Handover$|useAuth$|supabaseClient$|^pdf-lib$/},()=>({path:'fixture',namespace:'stub'}));
 b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:"module.exports={}"}));
}}]});
const css=await postcss([tailwind({content:['modules/documents/DocumentCenter.tsx']})]).process('@tailwind base;@tailwind utilities;',{from:undefined});
const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 for(const width of [360,1280]){
 const page=await browser.newPage();
 await page.setOfflineMode(true);await page.setViewport({width,height:900});
 await page.setContent('<main></main>');await page.addStyleTag({content:css.css});await page.addScriptTag({content:bundle.outputFiles[0].text});
 await page.waitForSelector('input[type=date]',{timeout:5000});
 const disabled=()=>page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.innerText.includes('Confirm review')).disabled);
 await page.click('[type=checkbox]');assert(await disabled());
 await page.evaluate(()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
 [...document.querySelectorAll('input:not([type=checkbox])')].forEach((e,i)=>{set.call(e,['Operations Lead','2027-01-01','25000','Annex A'][i]);e.dispatchEvent(new Event('input',{bubbles:true}))})});
 assert(await disabled());await page.click('[type=checkbox]');assert(!(await disabled()));
 await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.innerText.includes('Confirm review')).click());
 await page.waitForFunction(()=>document.body.innerText.includes('SHA-256'),{timeout:3000});
 assert(await page.evaluate(()=>!document.querySelector('input')&&document.body.scrollWidth<=innerWidth));
 console.log('Passed review at',width);await page.close();
 }
}finally{await browser.close()}
