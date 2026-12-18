// Isolated synthetic UI with local RPC and print doubles. Never opens a real print dialog.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import puppeteer from 'puppeteer-core'
import chrome from '@sparticuz/chromium'
import postcss from 'postcss'
import tailwind from 'tailwindcss'

const {outputFiles}=await build({
  stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import MoaDailyPilot from './components/attendance/MoaDailyPilot'
    const root=createRoot(document.getElementById('root'))
    let id=0
    window.render=until=>root.render(<MoaDailyPilot key={++id} until={until} onCompare={()=>window.compared=true} onPauseChange={v=>window.held=v}/>)
    const append=document.body.append.bind(document.body)
    document.body.append=(...nodes)=>{
      append(...nodes)
      for(const node of nodes)if(node.tagName==='IFRAME')node.contentWindow.print=()=>{
        window.report=node.contentDocument.body.innerText
        node.contentWindow.onafterprint()
      }
    }
  `},bundle:true,platform:'browser',write:false,
  plugins:[{name:'local',setup(b){
    b.onResolve({filter:/services\/attendanceChannels$/},()=>({path:'rpc',namespace:'mock'}))
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const channelRpc=(...args)=>window.localRpc(...args)'}))
  }}]
})
const {css}=await postcss([tailwind({darkMode:'class',safelist:['p-5','dark:bg-slate-900','dark:text-white'],content:['./components/attendance/MoaDailyPilot.tsx']})])
  .process('@tailwind base; @tailwind components; @tailwind utilities;', {from:undefined})
const asOf='2026-12-18T16:05:00Z', until='2026-12-31T00:00:00Z', openedAt='2026-12-17T00:00:00Z'
const empty={queueMax:null,missing:null,duplicates:null,escapes:null,payroll:null,
  wrongTests:null,wrongAccepted:null,replayTests:null,replayAccepted:null}
const makeDay=date=>({date,completed:0,incomplete:0,inProgress:0,retried:0,totalSeconds:0,updatedAt:null,observations:{...empty}})
const fresh=()=>({asOf,until,openedAt,revision:'1',canReviewPay:true,paused:false,canResume:true,days:[
  {...makeDay('2026-12-17'),completed:98,incomplete:2,totalSeconds:931,retried:3,inProgress:7},
  makeDay('2026-12-18'),makeDay('2026-12-19')
]})
let status=fresh(), deny=false
const calls=[], errors=[]
const browser=await puppeteer.launch({executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chrome.executablePath(),args:chrome.args,headless:'shell'})
try{
  const page=await browser.newPage()
  page.setDefaultTimeout(5500)
  await page.emulateTimezone('America/New_York')
  page.on('pageerror',e=>errors.push(e.message))
  await page.exposeFunction('localRpc',(name,args)=>{
    calls.push([name,args])
    if(name!=='moa_pilot_daily'||deny)throw Error('private server message')
    const {p_action:action,p_values:v,p_revision:rev,p_day:day}=args
    if(action==='status')return status
    if(rev!==status.revision)throw Error('Revision mismatch')
    if(action==='save'){
      const entry=status.days.find(d=>d.date===day)
      if(!status.canReviewPay&&'payroll' in v)throw Error('Payroll denied')
      if(['escapes','wrongAccepted','replayAccepted','payroll'].some(k=>v[k]>(entry.observations[k]??0)))status.paused=true
      Object.assign(entry.observations,v)
      entry.updatedAt=asOf
    }else if(action==='pause')status.paused=true
    else if(action==='resume'&&status.canResume&&v?.investigated===true)status.paused=false
    else throw Error('Forbidden action')
    status.revision=String(+rev+1)
    return status
  })
  const show=until=>page.evaluate(value=>window.render(value),until)
  const has=t=>page.waitForFunction(t=>document.body.innerText.includes(t),{},t)
  const visible=()=>page.evaluate(()=>document.body.innerText)
  const click=async label=>{
    const button=await page.waitForFunction(label=>[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.textContent===label),{},label)
    await button.click()
    await button.dispose()
  }
  const type=async(label,value)=>{
    const input=await page.waitForFunction(label=>[...document.querySelectorAll('label')].find(x=>x.textContent===label)?.querySelector('input:not(:disabled)'),{},label)
    await input.click({clickCount:3})
    await page.keyboard.press('Backspace')
    if(value)await page.keyboard.type(value)
    await input.dispose()
  }
  const last=()=>calls.at(-1)[1]
  const checkWidth=async()=>{
    for(const width of [320,390,768,1280]){
      await page.setViewport({width,height:820})
      await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),width===768)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Horizontal overflow at '+width)
      if(process.env.MOA_SCREENSHOTS)await page.screenshot({path:process.env.MOA_SCREENSHOTS+'/daily-'+width+'.png',fullPage:true})
    }
  }
  await page.setContent('<!doctype html><div>Other private employee</div><div class="p-5 dark:bg-slate-900 dark:text-white" id="root"></div>')
  await page.addStyleTag({content:css})
  await page.addScriptTag({content:outputFiles[0].text})
  await show(null)
  await has('Face pilot is closed')
  assert.equal(calls.length,0)
  await show(until)
  await has('Day 2')
  assert.deepEqual(last(),{p_action:'status',p_day:null,p_values:null,p_revision:null})
  assert.match(await visible(),/98 of 100 closed checks/)
  assert.match(await visible(),/9.5 s/)
  assert.match(await visible(),/No test punches started/)
  assert.equal(await page.$eval('select',e=>e.value),'2026-12-19')
  assert.match(await visible(),/Unmeasured/)
  await checkWidth()
  await click('Compare official times')
  assert.equal(await page.evaluate(()=>window.compared),true)
  await page.select('select','2026-12-18')
  await click('Record observations')
  await checkWidth()
  await type('Wrong-person tests','1')
  await type('Wrong people accepted','2')
  await has('Accepted cases cannot exceed tests')
  await type('Wrong people accepted','1')
  await type('Missing punches','0')
  await type('Most people waiting','4')
  await type('Duplicate punches','-1')
  await has('Use whole numbers')
  await type('Duplicate punches','')
  await has('Save and pause pilot')
  assert.equal(calls.length,1)
  await click('Save and pause pilot')
  await has('Observations saved for 2026-12-18')
  await has('Testing paused')
  assert.equal(await page.evaluate(()=>window.held),true)
  assert.deepEqual(last(),{p_action:'save',p_day:'2026-12-18',p_revision:'1',p_values:{wrongTests:1,wrongAccepted:1,missing:0,queueMax:4}})
  assert.equal(await page.$eval('select',e=>e.value),'2026-12-18')
  await click('Print daily summary')
  const report=await page.evaluate(()=>window.report)
  assert.match(report,/2026-12-18\s+4\s+0\s+—/)
  assert.doesNotMatch(report,/Other private employee|Record observations|Review pause|Save observations/)
  await click('Edit observations')
  await type('Wrong-person tests','0')
  await click('Save observations')
  await has('Edit observations')
  assert.deepEqual(last().p_values,{wrongTests:0,wrongAccepted:null})
  assert.equal(status.paused,true)
  await click('Review pause')
  assert.equal(await page.$eval('input[type=checkbox]',e=>e.checked),false)
  assert.equal(await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Resume pilot').disabled),true)
  await page.click('input[type=checkbox]')
  await click('Resume pilot')
  await has('Volunteer testing resumed')
  assert.equal(await page.evaluate(()=>window.held),false)
  assert.deepEqual(last(),{p_action:'resume',p_day:null,p_revision:'3',p_values:{investigated:true}})
  await click('Pause pilot')
  await click('Confirm pause')
  await has('Testing paused')
  assert.deepEqual(last(),{p_action:'pause',p_day:null,p_revision:'4',p_values:null})
  status.canReviewPay=false
  status.canResume=false
  status.days[1].observations.payroll=4321
  await show(until)
  await has('Ask an authorized reviewer')
  assert.doesNotMatch(await visible(),/Compare official times|Review pause|Unexplained payroll|4321/)
  await click('Print daily summary')
  assert.doesNotMatch(await page.evaluate(()=>window.report),/Unexplained payroll|4321/)
  await click('Record observations')
  await type('Kiosk escapes','1')
  await click('Save observations')
  await has('Observations saved')
  assert.deepEqual(last().p_values,{escapes:1})
  await click('Edit observations')
  await type('Most people waiting','3')
  status.revision='9'
  await click('Save observations')
  await has('Couldn’t verify the latest review')
  assert.doesNotMatch(await visible(),/9.5 s|Revision mismatch/)
  status=fresh()
  status.days.pop()
  await show(until)
  await has('pilot or review date changed')
  status=fresh()
  status.until=new Date(Date.parse(asOf)+1000).toISOString()
  await show(status.until)
  await has('Day 2')
  await has('Face pilot is closed')
  status=fresh()
  status.days=status.days.map(d=>makeDay(d.date))
  await show(until)
  await has('0 of 0 closed checks')
  assert.doesNotMatch(await visible(),/100%|9.5 s/)
  deny=true
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:true,configurable:true})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(()=>!document.body.innerText.includes('closed checks'))
  await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))})
  await has('Couldn’t verify the latest review')
  assert.doesNotMatch(await visible(),/private server|closed checks|Record observations/)
  assert.ok(calls.every(([name,args])=>name==='moa_pilot_daily' && ['status','save','pause','resume'].includes(args.p_action)))
  assert.deepEqual(errors,[])
  console.log('PASS: daily face pilot, role and expiry protection, Manila date, retries, incomplete checks, unmeasured counts, scoped printout, safety controls and no enrollment.')
}finally{await browser.close()}
