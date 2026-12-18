// The real MOA permission gate, synthetic video track and simulated model.
// No employee data or webcam, and only read-only pilot status calls.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import chrome from '@sparticuz/chromium'
import puppeteer from 'puppeteer-core'
import {database} from './moaFixture.mjs'

const {db,admin,one}=await database()
const {outputFiles}=await build({
  stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import Setup from './components/attendance/MoaPilotSetup'
    createRoot(document.getElementById('root')).render(<Setup />)
  `},
  bundle:true,platform:'browser',write:false,
  plugins:[{name:'private-fixture',setup(b){
    b.onResolve({filter:/services\/attendanceChannels$/},()=>({path:'rpc',namespace:'mock'}))
    b.onResolve({filter:/punch-station\/self-test.js$/},()=>({path:'model',namespace:'mock'}))
    b.onResolve({filter:/MoaVolunteers$/},()=>({path:'other',namespace:'mock'}))
    b.onLoad({filter:/.*/,namespace:'mock'},({path})=>({contents:path==='rpc'
      ?'export const channelRpc=(...args)=>window.rpc(...args)'
      :path==='other'?'export default function Other(){return null}'
      :`export async function ready(){}
        export async function verify(video,signal,reference,onPrompt){
          if(reference||video.paused)throw Error()
          onPrompt({step:2,title:'Turn left',help:'Wait',feedback:'Tracking',
            metrics:{detected:true,confidence:.884,left:.315,right:.291,offset:.03,light:125,sharpness:35.5,fps:10,ms:85,backend:'wasm',reason:'Brief interruption'}})
          return new Promise((resolve,reject)=>{
            window.pass=()=>{window.sample=new Float32Array(128).fill(.1);resolve(window.sample)}
            window.fail=()=>reject({feedback:'The video stopped.'})
            signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
          })
        }`}))
  }}]
})
const browser=await puppeteer.launch({executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chrome.executablePath(),args:chrome.args,headless:'shell'})
try{
  const scope=async allowed=>db.exec("set test.scope='"+(allowed?'defed16d-7e65-4570-b9f2-183955d143aa':'denied')+"'")
  await admin()
  const page=await browser.newPage()
  page.setDefaultTimeout(4500)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',req=>errors.push(req.url()))
  await page.exposeFunction('rpc',(name,args)=>{
    if(name==='has_active_role'&&args.p_role==='Admin')return one("select public.has_active_role('Admin') as value")
    if(name!=='moa_pilot_admin'||args.p_action!=='status'||Object.keys(args).some(k=>!['p_action','p_revision'].includes(k))){
      errors.push('Unexpected RPC');throw Error()
    }
    return one("select public.moa_pilot_admin('status') as value")
  })
  await page.setContent('<div id="root"></div>')
  await page.evaluate(()=>{
    const timeout=window.setTimeout.bind(window)
    window.setTimeout=(fn,delay,...args)=>{
      const id=timeout(fn,delay,...args)
      if(delay===10000)window.revalidate=()=>{clearTimeout(id);fn()}
      if(delay===16000)window.expire=()=>{clearTimeout(id);fn()}
      return id
    }
    window.calls=0
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async options=>{
      window.calls++
      if(options.audio!==false||options.video.facingMode.exact!=='user')throw Error()
      if(window.delay)await new Promise(done=>window.returnVideo=done)
      const c=document.createElement('canvas')
      c.width=640;c.height=480
      const stream=c.captureStream(20)
      window.lastTrack=stream.getVideoTracks()[0]
      const draw=setInterval(()=>{
        if(window.lastTrack.readyState==='ended')return clearInterval(draw)
        c.getContext('2d').fillRect(0,0,10,10)
      },40)
      return stream
    }}})
  })
  await scope(true)
  await db.exec("set test.hr='Admin'")
  await page.addScriptTag({content:outputFiles[0].text})
  const has=text=>page.waitForFunction(t=>document.body.innerText.includes(t),{},text)
  const click=async label=>{
    const handle=await page.waitForFunction(t=>[...document.querySelectorAll('#moa-diagnostics button')].find(b=>b.innerText===t&&!b.disabled),{},label)
    await handle.click();await handle.dispose()
  }
  const open=async()=>{
    await click('Camera diagnostics')
    await has('I agree to test')
    assert.equal(await page.$eval('#moa-diagnostics button[disabled]',e=>e.innerText),'Start diagnostic test')
    await page.click('#moa-diagnostics input')
  }
  const start=async()=>{
    await open();await click('Start diagnostic test');await has('Brief interruption')
    const text=await page.$eval('#moa-diagnostics',e=>e.innerText)
    for(const value of ['Turn left','Detected','88.4%','0.315','0.291','0.030','125','35.5','10.0','85','wasm'])assert.ok(text.includes(value),value)
  }
  const cleared=async()=>{
    await page.waitForFunction(()=>window.lastTrack?.readyState==='ended')
    assert.equal(await page.$('#moa-diagnostics dl'),null)
    assert.equal(await page.$eval('#moa-diagnostics video',e=>e.srcObject),null)
  }
  // Revoke scope before opening and between consent and camera activation.
  await page.waitForSelector('#moa-diagnostics button')
  await scope(false)
  await click('Camera diagnostics');await has('Could not confirm MOA')
  assert.equal(await page.$('#moa-diagnostics input'),null)
  await scope(true);await open();await scope(false)
  await click('Start diagnostic test');await has('Could not confirm MOA')
  assert.equal(await page.evaluate(()=>window.calls),0)
  await scope(true);await start();await scope(false)
  await page.evaluate(()=>window.revalidate())
  await has('Could not confirm MOA');await cleared()
  await scope(true);await start()
  await db.exec("set test.hr='HR Staff'")
  await page.evaluate(()=>window.revalidate())
  await has('Could not confirm MOA');await cleared()
  await db.exec("set test.hr='Admin'")
  await start()
  await page.evaluate(()=>window.expire())
  await has('Could not confirm MOA');await cleared()
  await start();await page.evaluate(()=>window.fail())
  await has('Step 2 · The video stopped.');await cleared()
  await click('Stop and clear')
  await start();await page.evaluate(()=>window.pass())
  await has('Movement check completed');await cleared()
  assert.equal(await page.evaluate(()=>window.sample.every(v=>v===0)),true)
  await click('Stop and clear')
  await start()
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:true,configurable:true})
    document.dispatchEvent(new Event('visibilitychange'))
    delete document.hidden
  })
  await has('Camera diagnostics');await cleared()
  await open()
  await page.evaluate(()=>{window.delay=true;window.lastTrack=null})
  await click('Start diagnostic test')
  await page.waitForFunction(()=>!!window.returnVideo)
  await click('Stop and clear');await page.evaluate(()=>window.returnVideo())
  await cleared()
  assert.deepEqual(errors,[])
  console.log('PASS: scoped MOA gate, recheck, expiry, live readings, reason, zeroed sample, hidden page and cancelled permission. No external requests.')
}finally{await browser.close();await db.close()}
