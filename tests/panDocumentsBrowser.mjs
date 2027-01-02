import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import assert from 'node:assert/strict';
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {PanDocuments,PanReviewQueue} from './modules/documents/PanDocuments';
 const records=['promotion','transfer'].map(id=>({id,employeeName:id,status:'Draft',createdByUserId:'staff',effectiveDate:new Date()}));
 createRoot(document.querySelector('main')).render(<><PanDocuments records={records} viewer="staff"/><PanReviewQueue/></>);
`},bundle:true,write:false,plugins:[{name:'offline',setup(b){
 b.onResolve({filter:/supabaseClient$/},()=>({path:'fixture',namespace:'stub'}));
 b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:`let held=false,reviewed=false;
 const v={digest:'hash',body:'Sample private promotion agreement',reviewers:[{id:'reviewer',name:'Independent reviewer'}]};
 export const supabase={rpc:async(name,{action,args})=>{
 if(name!=='pan_document_review')throw Error();
 if(action==='preview')return {data:args.pan==='transfer'?{hold:'Separate employer review'}:args.options.risk==='ordinary'?v:{hold:'Confirm action'}};
 if(action==='hold'&&args.checked&&args.digest==='hash'&&args.reviewer==='reviewer'){held=true;return {data:{id:'one'}}}
 if(action==='queue')return {data:held?[{id:'one',title:'Promotion',owner:false,created:'2027-01-02',reviewed}]:[]};
 if(action==='open')return {data:v};
 if(action==='review'&&args.checked&&args.digest==='hash'){reviewed=true;return {data:true}}
 throw Error();
 }}`}));
}}]});
const css=await postcss([tailwind({content:['modules/documents/PanDocuments.tsx']})]).process('@tailwind base;@tailwind utilities;',{from:undefined});
const b=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 for(const width of [360,1280]){
 const p=await b.newPage();await p.setOfflineMode(true);await p.setViewport({width,height:900});
 await p.setContent('<main></main>');await p.addStyleTag({content:css.css});await p.addScriptTag({content:bundle.outputFiles[0].text});
 const wait=s=>p.waitForFunction(s=>document.body.innerText.includes(s),{timeout:4500},s);
 const click=async s=>{await wait(s);await p.evaluate(s=>[...document.querySelectorAll('button')].find(x=>x.innerText===s).click(),s)};
 const choose=async v=>{await p.select('select:has(option[value="'+v+'"])',v)};
 await wait('Your saved drafts');await choose('transfer');await wait('Separate employer review');assert.equal(await p.$('button:disabled'),null);
 await choose('promotion');await wait('Confirm action');await choose('ordinary');await wait('Save private draft');
 const disabled=()=>p.evaluate(()=>document.querySelector('fieldset button').disabled);
 assert(await disabled());await choose('reviewer');await p.click('fieldset label:last-of-type input');assert(!(await disabled()));
 await p.type('textarea','new terms');await wait('Save private draft');assert(await disabled());
 await choose('reviewer');await p.click('fieldset label:last-of-type input');await click('Save private draft');
 await wait('Nothing sent');await click('View held drafts');await click('Open copy');
 await wait('Mark reviewed');await p.click('input[type=checkbox]');await click('Mark reviewed and keep on hold');await wait('Reviewed and held');
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));console.log('PASS hold, preview reset, review and width',width);
 await p.close();
 }
}finally{await b.close()}
