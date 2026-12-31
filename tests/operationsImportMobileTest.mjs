import assert from 'node:assert/strict';
import {build} from 'esbuild';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const files={
 ApprovalNavigation:'export const ApprovalDialogNavigation=()=>null',
 Gate:'export const useAcknowledgmentGate=()=>({});export const GateMessage=()=>null',
 service:'export const operationsRpc=async(n,v)=>{window.calls.push([n,v]);return ["created"]};export const getOperationsWorkspace=async()=>window.latest'
};
const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import Library from './modules/operations/LibraryView';
 import Import from './modules/operations/ChecklistImport.tsx';
 const root=createRoot(document.getElementById('root'));
 const workspace={actor:'user',units:[{edit:true,id:'one',name:'First location'},{edit:false,id:'two',name:'Second location'}],masterAdmin:false,departments:[],
  templates:[{kind:'checklist',business_unit_id:'one',status:'Published',draft:{title:'EXISTING'},versions:[]}]};
 window.latest=workspace;window.calls=[];
 function App(){
  const [open,show]=React.useState(false),[unit,select]=React.useState('');
  return <>
   <Library workspace={workspace} kind="checklist" templates={[]} unit={unit} canEdit={!!unit} query="" status="All" onImport={()=>show(true)}/>
   {open&&<Import workspace={workspace} unit={unit} onChoose={select} onClose={()=>show(false)} onSaved={()=>{}}/>}
  </>;
 }
 root.render(<App/>);
`},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'mock',setup(b){
 b.onResolve({filter:/\/(ApprovalNavigation|Gate|service)$/},a=>({namespace:'mock',path:a.path.split('/').pop()}));
 b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:files[a.path]}));
}}]});
const browser=await puppeteer.launch({args:chromium.args,executablePath:process.env.CHROME_PATH||await chromium.executablePath()});
try{
 const p=await browser.newPage();p.setDefaultTimeout(4000);
 await p.setViewport({width:375,height:760,isMobile:true,hasTouch:true});
 await p.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>');
 await p.addScriptTag({content:outputFiles[0].text});
 const press=t=>p.evaluate(t=>[...document.querySelectorAll('button,summary')].find(x=>x.textContent===t).click(),t);
 const see=t=>p.waitForFunction(x=>document.body.innerText.includes(x),{},t);
 await see('Import checklists');await press('Import checklists');await see('First location');
 assert.doesNotMatch(await p.evaluate(()=>document.body.innerText),/Second location|Master Library/);
 await press('First location');await see('Paste from Google Sheets');await press('Paste from Google Sheets');
 await p.evaluate(()=>{const box=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,'Checklist\tTask\nExisting\tRepeat\nNew list\tInspect equipment');box.dispatchEvent(new Event('input',{bubbles:true}))});
 await press('Preview pasted rows');await see('Already in library');await see('1 checklists · 1 tasks');
 await p.evaluate(()=>{window.latest={...window.latest,units:[]}});await press('Import as drafts');await see('Access changed');
 assert.equal(await p.evaluate(()=>calls.length),0);
 await p.evaluate(()=>{window.latest.units=[{id:'one',edit:true}]});await press('Import as drafts');
 await p.waitForFunction(()=>calls.length===1);
 const [[name,params]]=await p.evaluate(()=>calls);
 assert.equal(name,'ops_import_checklists');assert.equal(params.p_unit,'one');assert.equal(params.p_publish,false);
 assert.deepEqual(params.p_checklists.map(c=>c.title),['New list']);
 console.log('PASS manager import from all workspaces, target isolation, paste, duplicate skip, revoked permission and draft submission.');
}finally{await browser.close()}
