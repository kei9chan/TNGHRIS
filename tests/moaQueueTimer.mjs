// Local observation only. Advance a synthetic monotonic clock independently of wall time.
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
    import MoaQueueTimer from './components/attendance/MoaQueueTimer'
    createRoot(document.getElementById('root')).render(<MoaQueueTimer />)
  `},bundle:true,platform:'browser',write:false
})
const {css}=await postcss([tailwind({content:['./components/attendance/MoaQueueTimer.tsx']})])
  .process('@tailwind base; @tailwind components; @tailwind utilities;', {from:undefined})
const browser=await puppeteer.launch({executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chrome.executablePath(),args:chrome.args,headless:'shell'})
try {
  const page=await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.setViewport({width:320,height:810})
  await page.emulateTimezone('America/New_York')
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.setRequestInterception(true)
  page.on('request',r=>{errors.push('Unexpected request');return r.abort()})
  await page.setContent('<!doctype html><div class="p-5" id="root"></div>')
  await page.addStyleTag({content:css})
  await page.evaluate(()=>{
    window.time=0
    performance.now=()=>window.time
    Date.now=()=>Date.parse('2026-12-18T15:59:40Z')+window.time
    Object.defineProperty(document,'hidden',{get:()=>!!window.inactive})
  })
  await page.addScriptTag({content:outputFiles[0].text})
  const text=()=>page.evaluate(()=>document.body.innerText)
  const advance=time=>page.evaluate(t=>{window.time=t},time)
  const click=async label=>{
    const button=await page.waitForFunction(t=>[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.innerText.includes(t)),{},label)
    await button.click()
    await button.dispose()
  }
  await page.waitForSelector('summary')
  assert.equal(await page.$eval('details',el=>el.open),false)
  await page.click('summary')
  await click('Start timer')
  assert.equal(await page.$eval('button[disabled]',el=>el.innerText),'Undo last tap')
  await advance(1200)
  await page.waitForFunction(()=>document.querySelector('[role=timer]').textContent==='1.2 s')
  for(let i=1;i<=5;i++){
    await advance(i*5000)
    await click('Person '+i+' left')
  }
  assert.match(await text(),/Line cleared/)
  assert.match(await text(),/25\.0 s/)
  assert.match(await text(),/12:00:05\s*AM Manila time/i)
  assert.match(await text(),/15\.0 s/)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await advance(30000)
  await click('Undo last tap')
  assert.match(await text(),/4 of 5/)
  await click('Person 5 left')
  assert.match(await text(),/30\.0 s/)
  assert.match(await text(),/16\.0 s/)
  await click('Reset timer')
  assert.doesNotMatch(await text(),/Last departure|Line cleared/)
  await click('Start timer')
  await click('Person 1 left')
  await page.evaluate(()=>{window.inactive=true;document.dispatchEvent(new Event('visibilitychange'))})
  await page.waitForFunction(()=>document.body.innerText.includes('Start timer'))
  assert.equal(await page.$('[role=timer]'),null)
  assert.deepEqual(errors,[])
  console.log('PASS: five-person local timer, live count, Manila midnight, undo, reset, hide, narrow layout and no network.')
} finally {await browser.close()}
