import {build} from 'esbuild';
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {PrepareSignature} from './modules/documents/Signing';
 const root=createRoot(document.querySelector('main'));
 window.show=id=>root.render(<PrepareSignature key={id} protectedContract copy={{id,name:'Example',employer:'Example Inc.'}}
 batch={{mode:'agreement',category:'Employment contract',otp_required:true}} people={[{id:'other',name:'Wrong entity'}]} done={()=>{}} exit={()=>{}}/>);
 window.show('held')
`},bundle:true,write:false,plugins:[{name:'offline',setup(b){
 b.onResolve({filter:/supabaseClient$|^pdf-lib$/},()=>({path:'fixture',namespace:'stub'}));
 b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:`export const supabase={rpc:async(name,args)=>{
 if(name!=='contract_choices')throw Error();
 if(args.p_copy==='error')return {error:'denied'};
 return {data:[{id:'one',name:'Preferred',preferred:true,eligible:args.p_copy==='active'},{id:'two',name:'Alternate',preferred:false,eligible:true}]}
 }}`}));
}}]});
const b=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 for(const width of [360,1280]){
 const page=await b.newPage();await page.setOfflineMode(true);await page.setViewport({width,height:900});
 await page.setContent('<main></main>');await page.addScriptTag({content:bundle.outputFiles[0].text});
 const state=()=>page.evaluate(()=>[document.querySelector('select').value,document.querySelector('fieldset button').disabled,document.body.innerText.includes('Wrong entity')]);
 await page.waitForFunction(()=>document.body.innerText.includes('On hold. Verify'));
 assert.deepEqual(await state(),['one',true,false]);
 await page.select('select','two');
 assert.deepEqual(await state(),['two',false,false]);
 await page.evaluate(()=>window.show('active'));
 await page.waitForFunction(()=>document.body.innerText.includes('current mandate'));
 assert.deepEqual(await state(),['one',false,false]);
 await page.evaluate(()=>window.show('error'));
 await page.waitForFunction(()=>document.body.innerText.includes('Unable to verify'));
 assert.deepEqual(await state(),['',true,false]);console.log('Passed',width);
 }
}finally{await b.close()}
