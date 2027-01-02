import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import assert from 'node:assert/strict';
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import Review from './modules/documents/AssignmentReview';
 createRoot(document.querySelector('main')).render(<Review viewer="one"/>);
`},bundle:true,write:false,plugins:[{name:'stub',setup(b){
 b.onResolve({filter:/supabaseClient$/},()=>({path:'offline',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`
 export const supabase={auth:{onAuthStateChange:fn=>{window.eventFn=fn;return {data:{subscription:{unsubscribe(){}}}}}},
 rpc:async(name,{operation,payload})=>{
 if(name!=='assignment_review')throw Error();
 if(operation==='save'){window.saved=payload;return {data:1}}
 if(operation==='access')return {data:window.owner}
 if(operation!=='list')throw Error();
 return {data:{today:'2027-01-02',companies:[{id:'a',name:'Company A',officers:[]},{id:'b',name:'Company B',officers:[]}],
 people:Array.from({length:150},(_,i)=>({id:'person'+i,name:'Sample '+i,home:'a',mapped:'a',state:'Review',original:i<29,support:i<64,classification:i<2?'Consultant':'Full-Time',shifts:3,links:['NTE issuer / Company B'],payroll:['Company A','Company B'],units:[],signals:[],...(i===1?{state:'Confirmed',confirmed:'a',draft:{kind:'support',scope:'Inventory handover',control:'home',start:'2027-01-10',end:'2027-01-31',evidence:'PRIVATE NOTE',host:'b'}}:{})}))}}
 }};
 `}))
}}]});
const css=await postcss([tailwind({content:['modules/documents/AssignmentReview.tsx','modules/documents/AssignmentPacket.tsx']})]).process('@tailwind base;@tailwind utilities;',{from:undefined});
const b=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{for(const width of [360,1280]){
 const p=await b.newPage();await p.setOfflineMode(true);await p.setViewport({width,height:860});
 await p.setContent('<main></main>');await p.addStyleTag({content:css.css});await p.addScriptTag({content:bundle.outputFiles[0].text});
 const wait=s=>p.waitForFunction(s=>document.body.innerText.includes(s),{timeout:4000},s);
 const click=s=>p.evaluate(s=>Array.from(document.querySelectorAll('button')).find(x=>x.innerText.includes(s)).click(),s);
 await p.waitForFunction(()=>!!window.eventFn);assert.equal(await p.$('button'),null);
 await p.evaluate(()=>{window.owner=true;window.eventFn('SIGNED_IN')});
 await wait('Open review');await click('Open review');await wait('Original exceptions · 29');await wait('Multiple payroll');await wait('delegated authority');
 await click('Corporate / support');await wait('Review queue · 64');
 for(const [k,s] of Object.entries({duties:'duties addendum',move:'Internal assignment',support:'Intercompany services',transfer:'Employer transition',project:'Classification hold'})){
 await p.select('fieldset select',k);await wait(s);
 }
 const selects=await p.$$('fieldset select');await selects.at(-1).select('independent');await wait('Consultancy agreement');
 await p.evaluate(()=>{let el=document.querySelectorAll('input[type=date]')[1];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'2026-12-31');el.dispatchEvent(new Event('input',{bubbles:true}))});
 await wait('period expired');await wait('Evidence request for counsel');await wait('Expired engagement review');await click('Save private review');await wait('Saved privately');
 assert.equal(await p.evaluate(()=>window.saved.draft.kind),'project');
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await p.select('section select','person1');await wait('5 documents');
 await click('Temporary assignment memorandum');await wait('Return');
 await click('Early termination');await wait('This document cannot terminate employment');
 assert(!await p.evaluate(()=>document.querySelector('article').innerText.includes('PRIVATE NOTE')));
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await p.evaluate(()=>window.eventFn('SIGNED_OUT'));await p.waitForFunction(()=>!document.querySelector('button'));
 console.log('PASS owner access, 150 cases, previews, expiry, private save and sign-out',width);
}}finally{await b.close()}
