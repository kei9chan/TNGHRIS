// Mount the actual pairing and HR controls against the in-memory pilot database.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import puppeteer from 'puppeteer-core'
import chrome from '@sparticuz/chromium'
import {parallelPilot} from './moaFixture.mjs'

const {db,admin,one,hr,uid,count,daily}=await parallelPilot()
const {outputFiles}=await build({
  stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import Setup from './components/attendance/MoaPilotSetup'
    createRoot(document.getElementById('root')).render(<Setup />)
  `},
  bundle:true,platform:'browser',write:false,
  plugins:[{name:'local-rpc',setup(b){
    b.onResolve({filter:/services\/attendanceChannels$/},()=>({path:'test',namespace:'mock'}))
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const channelRpc=(...args)=>window.localRpc(...args)'}))
  }}]
})
const browser=await puppeteer.launch({executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chrome.executablePath(),args:chrome.args,headless:'shell'})
try{
  await db.exec(`set test.hr='HR Staff'; set test.scope='defed16d-7e65-4570-b9f2-183955d143aa';
    update punch_station.moa_pilot set device_hash='test',valid_until=now()+interval '30 days'`)
  await admin()
  const page=await browser.newPage()
  page.setDefaultTimeout(7000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.exposeFunction('localRpc',(name,p)=>{
    if(name==='has_active_role')return one("select public.has_active_role('Admin') as value")
    if(name==='moa_pilot_admin')return one("select public.moa_pilot_admin('status') as value")
    if(name==='moa_pilot_daily')return daily(p)
    assert.equal(name,'moa_volunteer_hr')
    return hr(p.p_action,p.p_subject,p.p_confirmed)
  })
  const has=text=>page.waitForFunction(t=>document.body.innerText.includes(t),{},text)
  const click=async label=>{
    const button=await page.waitForFunction(t=>[...document.querySelectorAll('#moa-volunteers button')].find(b=>!b.disabled&&b.innerText.includes(t)),{},label)
    await button.click()
    await button.dispose()
  }
  const open=async()=>{
    await page.setContent('<div id="root"></div>')
    await page.addScriptTag({content:outputFiles[0].text})
    await click('Volunteer enrollment')
  }
  await open()
  await has('Ready for a supervised pilot')
  await click('Daily review')
  await has('Face pilot is closed')
  assert.equal(await page.$('#moa-diagnostics'),null)
  await click('Pilot setup')
  const checks=await page.$$('#moa-volunteers input[type=checkbox]')
  assert.equal(checks.length,3)
  assert.ok(await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.innerText==='Open volunteer pilot').disabled))
  for(const box of checks)await box.click()
  await click('Open volunteer pilot')
  await has('10 places left')
  await click('Daily review')
  await has('Face pilot · Day 1')
  await click('Pause pilot')
  await click('Confirm pause')
  await has('Testing paused')
  await click('Volunteers ·')
  assert.equal(await page.$('#moa-volunteers select'),null)
  await click('Daily review')
  await click('Review pause')
  await page.click('#moa-volunteers input[type=checkbox]')
  await click('Resume pilot')
  await has('Volunteer testing resumed')
  await click('Volunteers ·')
  await has('10 places left')
  await page.select('#moa-volunteers select',uid(2))
  await page.click('#moa-volunteers input[type=checkbox]')
  await click('Generate enrollment code')
  await has('With Demo 2 at the iPad')
  assert.match(await page.$eval('#moa-volunteers code',e=>e.textContent),/^\d{4} \d{4} \d{4}$/)
  await click('Hide code')
  await click('Cancel invitation')
  await click('Confirm erasure')
  await has('10 places left')
  assert.equal(await page.$('#moa-volunteers code'),null)
  await click('Test activity')
  await has('No test activity yet')
  await click('End pilot early')
  await click('Confirm erasure')
  await has('Ready for a supervised pilot')
  await db.exec("reset role;set test.hr='Admin'")
  assert.equal(await count('members'),0)
  assert.equal(await count('window'),0)
  assert.equal(await count('daily_log'),0)
  await admin()
  await open()
  await has('MOA HR staff and HR managers')
  await page.waitForSelector('#moa-diagnostics button')
  assert.equal(await page.$('#moa-volunteers input'),null)
  assert.deepEqual(errors,[])
  console.log('PASS: paired HR panel, readiness gate, invite, hide, revoke, activity, end pilot and restricted admin.')
}finally{await browser.close();await db.close()}
