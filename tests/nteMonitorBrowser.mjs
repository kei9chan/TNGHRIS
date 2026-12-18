// Real React component and SQL, isolated test accounts. No production data or network.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import puppeteer from 'puppeteer-core'
import chrome from '@sparticuz/chromium'
import {monitorFixture,id,as,rpc} from './fixtures/nteMonitor.mjs'
const db=await monitorFixture(), errors=[]
const {outputFiles}=await build({stdin:{contents:`
 import React from 'react'
 import {createRoot} from 'react-dom/client'
 import {MemoryRouter} from 'react-router-dom'
 import {useNteMonitoring} from './components/dashboard/nte/Dashboard'
 function Screen(){return useNteMonitoring()}
 createRoot(document.querySelector('main')).render(<MemoryRouter><Screen/></MemoryRouter>)
`,resolveDir:process.cwd(),loader:'tsx'},platform:'browser',bundle:true,write:false,outdir:'out',
 define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},
 plugins:[{name:'fixture',setup(b){
  b.onResolve({filter:/services\/supabaseClient$|hooks\/useAuth$/},a=>({path:a.path,namespace:'fixture'}))
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path.endsWith('useAuth')?
   'export const useAuth=()=>({user:window.actor})':
   'export const supabase={rpc:(name,p)=>window.localRpc(name,p)};export const retryTransientSupabaseRead=fn=>fn();'}))
 }}]})
const browser=await puppeteer.launch({executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chrome.executablePath(),args:chrome.args,headless:'shell'})
let serial=Promise.resolve()
async function open(actor,width=1440,dark=true){
 const page=await browser.newPage()
 await page.setViewport({width,height:900})
 page.setDefaultTimeout(7000)
 page.on('pageerror',e=>errors.push(e.message))
 await page.setRequestInterception(true)
 page.on('request',r=>r.respond({status:200,contentType:'text/html',body:'<!doctype html>'}))
 await page.goto('http://localhost/',{waitUntil:'domcontentloaded'})
 await page.setContent('<!doctype html><html class="'+(dark?'dark':'')+'"><head><style>*{box-sizing:border-box}body{margin:0;padding:10px;background:'+(dark?'#10192b':'#f5f6f8')+';font:15px Arial,sans-serif}button{font:inherit;cursor:pointer;background:none;border:none;color:inherit}button,p,ol{margin:0;padding:0}table{border-collapse:collapse}</style></head><body><main></main></body></html>')
 await page.exposeFunction('localRpc',(name,p)=>{
  const job=serial.then(()=>as(db,actor,()=>rpc(db,name,p))).then(data=>({data})).catch(e=>{errors.push(e.message);return {error:{message:e.message}}})
  serial=job.then(()=>{})
  return job
 })
 await page.evaluate(x=>{window.actor=x},{id:id(actor),role:actor===5?'Board of Director':'HR Staff'})
 await page.addStyleTag({content:outputFiles.find(v=>v.path.endsWith('.css')).text})
 await page.addScriptTag({content:outputFiles.find(v=>v.path.endsWith('.js')).text})
 await page.waitForSelector('.nw')
 return page
}
const has=(p,t)=>p.waitForFunction(t=>document.body.innerText.includes(t),{},t)
async function click(p,t,exact=true){
 const h=await p.waitForFunction((t,exact)=>[...document.querySelectorAll('button,summary')].find(e=>e.offsetWidth&&!e.disabled&&(exact?e.innerText.trim()===t:e.innerText.includes(t))),{},t,exact)
 await h.click()
}
const layout=async p=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
const capture=async(p,name)=>{await layout(p);if(process.env.NTE_FIXTURE_SHOTS)await p.screenshot({path:process.env.NTE_FIXTURE_SHOTS+'/'+name+'.png',fullPage:true})}
let page
try{
 const data=await as(db,5,()=>rpc(db,'nte_monitor'))
 await as(db,5,()=>rpc(db,'nte_monitor',{p_action:'assign',p_data:{items:data.cases.slice(0,3),person:id(2),scope:'full'}}))
 const manager=page=await open(5)
 await has(manager,'Pending by business unit')
 await capture(manager,'nte-management')
 await manager.click('button[aria-label^="Test BU · Awaiting NTE service"]')
 await has(manager,'NTE-TEST-31')
 await click(manager,'Select all 6')
 await click(manager,'Bump selected',false)
 await has(manager,'6 cases · 2 private notifications')
 await click(manager,'Send private follow-up')
 await has(manager,'6 cases sent')
 await click(manager,'NTE-TEST-31')
 await has(manager,'Case history')
 await capture(manager,'nte-timeline')
 await click(manager,'Follow-up list',false)
 await click(manager,'HR workload')
 await click(manager,'Performance and turnaround reports')
 await has(manager,'Management bumps')
 await click(manager,'Monitoring targets')
 await has(manager,'Escalate to BOD')
 await click(manager,'Cancel')
 await click(manager,'By BU')
 await manager.setViewport({width:375,height:812})
 await capture(manager,'nte-narrow')
 const staff=page=await open(2,390,false)
 await has(staff,'Needs My Attention Today')
 await has(staff,'NTE-TEST-31')
 await capture(staff,'nte-staff')
 const personal=await staff.evaluate(()=>document.body.innerText)
 assert.ok(!/HR workload|NTE-TEST-34|Zero BU|Bump all overdue|Monitoring targets/.test(personal))
 await click(staff,'NTE-TEST-31')
 await click(staff,'Update status')
 await staff.type('textarea[name=note]','I obtained the service schedule from the unit.')
 await staff.type('textarea[name=reason]','Late roster')
 await staff.type('input[name=next]','Bring a printed copy to the unit.')
 await staff.select('dialog select','Completed')
 await click(staff,'Save update')
 await has(staff,'Update recorded')
 await click(staff,'Record service')
 await has(staff,'Present NTE')
 await layout(staff)
 assert.equal((await as(db,5,()=>rpc(db,'nte_monitor'))).cases.find(c=>c.id===id(31)).stage,'service')
 assert.deepEqual(errors,[])
 console.log('PASS desktop / phone, dark / light, BU drill-down, selection, private bulk, history, workload, targets, personal queue, status update and service form')
} catch(e){
 console.error(errors,await page?.evaluate(()=>document.body.innerText.slice(0,1300)))
 throw e
}finally{await browser.close();await db.close()}
