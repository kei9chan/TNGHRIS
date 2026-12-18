// Isolated HR dashboard. No credentials, payroll writes, real attendance or employee data.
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
    import MoaVolunteers from './components/attendance/MoaVolunteers'
    createRoot(document.getElementById('root')).render(<MoaVolunteers revision="1" />)
  `},bundle:true,platform:'browser',write:false,
  plugins:[{name:'only-mocks',setup(b){
    b.onResolve({filter:/services\/attendanceChannels$/},()=>({path:'rpc',namespace:'mock'}))
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const channelRpc=(...args)=>window.localRpc(...args)'}))
  }}]
})
const {css}=await postcss([tailwind({darkMode:'class',safelist:['dark:bg-slate-900','dark:text-white'],content:['./components/attendance/Moa*.tsx']})])
  .process('@tailwind base; @tailwind components; @tailwind utilities;', {from:undefined})
const asOf='2026-12-19T02:15:00Z'
const until='2026-12-30T02:15:00Z'
const overnight={
  name:'Sample Night',code:'TEST-01',workDate:'2026-12-18',source:'Corrected',issues:[],
  shiftStart:'2026-12-18T14:00:00Z',shiftEnd:'2026-12-18T22:00:00Z',
  firstIn:'2026-12-18T13:59:30Z',firstOut:'2026-12-18T21:57:54Z',
  officialIn:'2026-12-18T14:01:05Z',officialOut:'2026-12-18T22:00:00Z',
  testIn:'2026-12-18T14:03:10Z',testOut:'2026-12-18T21:58:00Z',
  breakMinutes:30,officialMinutes:449-5/60,testMinutes:445-10/60,
  officialRegularMinutes:449,testRegularMinutes:445,
  officialLateMinutes:1,testLateMinutes:3,officialUndertimeMinutes:0,testUndertimeMinutes:2
}
const same={
  name:'Sample Day',code:null,workDate:'2026-12-19',source:'Import',issues:[],
  shiftStart:'2026-12-19T00:00:00Z',shiftEnd:'2026-12-19T02:00:00Z',
  firstIn:'2026-12-18T23:59:55Z',firstOut:'2026-12-19T01:59:55Z',
  officialIn:'2026-12-19T00:00:00Z',officialOut:'2026-12-19T02:00:00Z',
  testIn:'2026-12-19T00:00:05Z',testOut:'2026-12-19T02:00:05Z',
  breakMinutes:0,officialMinutes:120,testMinutes:120,
  officialRegularMinutes:120,testRegularMinutes:120,
  officialLateMinutes:0,testLateMinutes:0,officialUndertimeMinutes:0,testUndertimeMinutes:0
}
const incomplete={...same,name:'Example Pending',source:'Mixed',firstOut:null,testOut:null,testMinutes:null,
  testRegularMinutes:null,testLateMinutes:null,testUndertimeMinutes:null,issues:['Missing test clock-out']}
const rows=[overnight,same,incomplete]
let pilot={hr:true,paired:true,canEnd:true,until}
let result={asOf,until,rows}
const rpc=[],errors=[]
const browser=await puppeteer.launch({executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chrome.executablePath(),args:chrome.args,headless:'shell'})
try{
  const page=await browser.newPage()
  page.setDefaultTimeout(7000)
  await page.emulateTimezone('America/New_York')
  page.on('pageerror',e=>errors.push(e.message))
  await page.exposeFunction('localRpc',(name,args)=>{
    rpc.push([name,args])
    if(name==='moa_volunteer_hr')return pilot
    if(!result)throw new Error('private access error from server')
    return result
  })
  const has=t=>page.waitForFunction(t=>document.body.innerText.includes(t),{},t)
  const visible=()=>page.evaluate(()=>document.body.innerText)
  const click=async label=>{
    const button=await page.waitForFunction(label=>[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.innerText.includes(label)),{},label)
    await button.click()
    await button.dispose()
  }
  await page.setContent('<!doctype html><div class="p-5 dark:bg-slate-900 dark:text-white" id="root"></div>')
  await page.addStyleTag({content:css})
  await page.addScriptTag({content:outputFiles[0].text})
  await click('Volunteer enrollment')
  await click('Compare attendance')
  await has('Showing 3 of 3')
  assert.doesNotMatch(await visible(),/End pilot early|Generate enrollment|Confirm erasure/)
  await page.click('summary')
  await has('First attempt')
  for(const text of ['9:59:30','10:03:10','Dec 19','2m 5s later','2m earlier','iPad -4.08 min','30 min of breaks','Official source · Corrected']){
    assert.ok((await visible()).includes(text),text)
  }
  const totals=await page.$$eval('details[open] table:nth-of-type(1) tbody tr',rows=>rows.map(tr=>Array.from(tr.cells,c=>c.textContent)))
  assert.deepEqual(totals.slice(-4),[['Clock','448.92','444.83','-4.08'],['Regular','449','445','-4'],['Late','1','3','+2'],['Undertime','0','2','+2']])
  for(const width of [320,390,768,1280]){
    await page.setViewport({width,height:850})
    await page.evaluate(dark=>document.documentElement.classList.toggle('dark',dark),width===768)
    const overflow=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('details[open] td, details[open] th')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.tagName+':'+e.textContent.slice(0,16)))
    assert.deepEqual(overflow,[],'Overflow at '+width+'px: '+overflow)
    if(process.env.MOA_SCREENSHOTS)await page.screenshot({path:process.env.MOA_SCREENSHOTS+'/moa-'+width+'.png',fullPage:true})
  }
  await click('Same minute')
  await has('Showing 1 of 1')
  await page.click('summary')
  await has('5s later')
  assert.match(await visible(),/0 min of breaks/)
  await click('Needs review')
  await page.click('summary')
  await has('Missing test clock-out')
  assert.match(await visible(),/Official source · Mixed/)
  assert.doesNotMatch(await visible(),/iPad -120 min/)
  await click('All days')
  await page.type('input[type=search]','test-01')
  await has('Showing 1 of 1')
  assert.doesNotMatch(await visible(),/Example Pending/)
  await page.select('select','2026-12-19')
  await has('No workdays match')
  // A failed refresh or expired pilot must discard the previous snapshot.
  result=null
  await click('Refresh')
  await has('Timekeeping view access')
  assert.doesNotMatch(await visible(),/Sample Night|private access error/)
  result={asOf,until,rows:[]}
  await click('Refresh')
  await has('No confirmed test punches')
  result={asOf,until,rows:[{...same,testIn:'invalid'}]}
  await click('Refresh')
  await has('Couldn’t load the comparison')
  result={asOf,until,rows:Array.from({length:13},(_,i)=>({...same,workDate:'2026-12-'+String(19-i).padStart(2,'0'),name:'Test '+i}))}
  await click('Refresh')
  await has('Showing 12 of 13')
  await click('Show more days')
  await has('Showing 13 of 13')
  result={asOf,until:new Date(Date.parse(asOf)+1600).toISOString(),rows}
  await click('Refresh')
  await has('Sample Night')
  await has('The pilot is closed')
  assert.doesNotMatch(await visible(),/Sample Night/)
  result={asOf,until,rows}
  await click('Refresh')
  await has('Sample Night')
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:true,configurable:true})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.waitForFunction(()=>!document.body.innerText.includes('Sample Night'))
  await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))})
  await has('Sample Night')
  const comparisons=()=>rpc.filter(([name])=>name==='moa_volunteer_comparison').length
  const before=comparisons()
  pilot={...pilot,until:null}
  await click('Refresh')
  await has('The pilot is closed')
  assert.equal(comparisons(),before)
  await click('Pilot setup')
  await has('Ready for a supervised pilot')
  pilot={hr:false,paired:true,until}
  await click('Refresh')
  await has('MOA HR staff and HR managers')
  assert.doesNotMatch(await visible(),/Sample Night|Compare attendance/)
  assert.equal(comparisons(),before)
  for(const [name,args] of rpc){
    if(name==='moa_volunteer_hr')assert.deepEqual(args,{p_action:'status',p_subject:null,p_confirmed:false})
    else {assert.equal(name,'moa_volunteer_comparison');assert.equal(args,undefined)}
  }
  assert.deepEqual(errors,[])
  console.log('PASS: read-only MOA comparison, Manila overnight clocks, payroll deltas, filters, phone/tablet/desktop layout, access, expiry and refresh.')
}finally{await browser.close()}
