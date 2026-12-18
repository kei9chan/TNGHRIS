// Run after npm run build. No live RPC, real employee, or real webcam is used.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {once} from 'node:events'
import chrome from '@sparticuz/chromium'
import puppeteer from 'puppeteer-core'
import {parallelPilot} from './moaFixture.mjs'
import {guidedBlink} from './moaGuidedBlink.mjs'

const nav=await readFile('constants.ts','utf8')
assert.match(nav,/name: 'Operations Station'.*\n\s*\{ name: 'Punch Station', path: '\/punch-station\/'/)
const manifest=JSON.parse(await readFile('dist/punch-station/manifest.webmanifest','utf8'))
for(const field of ['id','scope','start_url']) assert.equal(manifest[field],'/punch-station/')
assert.equal(manifest.display,'standalone')
const server=createServer(async(req,res)=>{
  try{
    const route=new URL(req.url,'http://localhost').pathname
    if(req.method!=='GET'|| !/^\/(assets|punch-station)\//.test(route))throw Error()
    const file='dist'+route+(route.endsWith('/')?'index.html':'')
    const data=await readFile(file)
    const type=({html:'text/html',css:'text/css',js:'application/javascript',wasm:'application/wasm',json:'application/json',webmanifest:'application/manifest+json',png:'image/png'})[file.split('.').at(-1)]
    res.setHeader('Content-Type',type||'application/octet-stream')
    res.end(data)
  }catch{res.writeHead(404);res.end()}
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const host='http://127.0.0.1:'+server.address().port
const browser=await puppeteer.launch({executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chrome.executablePath(),args:[...chrome.args,'--disable-webgl'],headless:'shell'})
const page=await browser.newPage()
const errors=[],rpc=[],assets=[]
const fixture=await parallelPilot()
let slot
page.on('pageerror',e=>errors.push(e.message))
await page.setRequestInterception(true)
page.on('request',async r=>{
  const url=new URL(r.url())
  if(url.pathname.endsWith('/rpc/moa_volunteer_station')&&r.method()==='POST'){
    const p=JSON.parse(r.postData())
    if(Object.keys(p).sort().join(',')!=='p_action,p_code,p_consent,p_key,p_ticket'||p.p_key!==slot||r.postData().length>350)errors.push('Unexpected volunteer payload')
    const result=await fixture.kiosk(p.p_action,p.p_code,p.p_ticket,p.p_consent,p.p_key)
    return r.respond({status:200,headers:{'Access-Control-Allow-Origin':host},contentType:'application/json',body:JSON.stringify(result)})
  }
  if(url.pathname.endsWith('/rpc/moa_pilot_check')&&r.method()==='POST'){
    const payload=JSON.parse(r.postData())
    rpc.push(Object.keys(payload).sort().join(','))
    if(payload.p_code==='112233445566AABB'&&!slot){
      slot=payload.p_key
      await fixture.db.exec("set test.hr='HR Manager';set test.scope='defed16d-7e65-4570-b9f2-183955d143aa'")
      await fixture.one("update punch_station.moa_pilot set device_hash=punch_station.hash('moa-install:'||$1),valid_until=now()+interval '30 days' returning true as value",[slot])
      await fixture.admin()
      await fixture.hr('start',null,true)
      fixture.invite=(await fixture.hr('invite',fixture.uid(1),true)).invitation
      await fixture.tablet()
    }
    const ok=slot&&payload.p_key===slot
    return r.respond({status:200,headers:{'Access-Control-Allow-Origin':host},contentType:'application/json',
      body:JSON.stringify({active:!!ok,serverTime:new Date().toISOString(),expires:new Date(Date.now()+2592e6).toISOString()})})
  }
  if(r.method()==='OPTIONS'&&(url.pathname.endsWith('/rpc/moa_pilot_check')||url.pathname.endsWith('/rpc/moa_volunteer_station')))return r.respond({status:204,headers:{'Access-Control-Allow-Origin':host,'Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST'}})
  if(r.method()!=='GET'||url.origin!==host){ errors.push(r.method()+' '+url.pathname);return r.abort() }
  assets.push(url.pathname)
  return r.continue()
})
const go=()=>page.goto(host+manifest.start_url)
const shown=sel=>page.waitForSelector(sel,{visible:true,timeout:12000})
const click=async sel=>{await shown(sel);await page.click(sel)}
const msg=sel=>page.$eval(sel,e=>e.textContent)
const snap=async name=>{if(process.env.MOA_TEST_OUTPUT)await page.screenshot({path:process.env.MOA_TEST_OUTPUT+'/'+name+'.png'})}
const wait=(sel,text,timeout=12000)=>page.waitForFunction((s,t)=>document.querySelector(s)?.textContent.includes(t),{timeout},sel,text)
try{
  await page.evaluateOnNewDocument(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw Error('Test camera is offline')}})
  await go()
  await shown('#live')
  assert.equal(await msg('#startLabel'),'Install on iPad')
  assert.equal(await page.$eval('#checkDevice',e=>getComputedStyle(e).display),'none')
  for(const [width,height] of [[1024,768],[820,1180],[1180,820],[768,1024],[390,844],[1024,670]]){
    await page.setViewport({width,height})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('#demo').getBoundingClientRect().bottom<=innerHeight),true,'layout '+width)
    if(width===1024&&height===768||width===820)await snap('home-'+width)
  }
  await page.setViewport({width:1024,height:768})
  await click('#live')
  await shown('#panel-install')
  await snap('instructions')
  await click('#step-pair')
  assert.equal(await msg('#pairAction'),'Show installation steps')
  assert.equal(rpc.length,0)
  await click('#closeGuide')
  await click('#demo')
  await page.keyboard.type('0000')
  assert.equal(await page.$eval('#go',e=>e.disabled),true)
  await page.keyboard.type('00')
  await click('#go')
  assert.match(await msg('#tip'),/Try again/)
  for(const label of ['in','out']){
    await shown('#go')
    await page.keyboard.type('102480')
    await click('#go')
    await shown('#confirm')
    assert.match(await msg('#confirm'),new RegExp('clock '+label))
    await click('#confirm')
    assert.match(await msg('#detail'),/No attendance record/)
    await click('#again')
  }
  assert.equal(rpc.length,0)
  assert.ok(!assets.some(url=>url.includes('/vision/')))
  console.log('PASS: separate launch, six layouts, wrong ID, practice in/out, no network writes or model loading.')
  await page.goto(host+'/punch-station/?mode=profile')
  await guidedBlink({page,click,wait,shown,msg,snap,profile:true})
  assert.equal(rpc.length,0)
  assert.deepEqual(errors,[])
  await page.setUserAgent('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15')
  await page.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'standalone',{value:true}))
  await go()
  await click('#live')
  await shown('#pairCode')
  await page.type('#pairCode','1111 2222 3333 4444')
  await click('#pairAction')
  await wait('#pairState','invalid')
  await page.type('#pairCode','1122 3344 5566 aabb')
  await click('#pairAction')
  await wait('#pairState','is paired')
  assert.match(slot,/^[a-f0-9]{64}$/)
  await go()
  await click('#live')
  await wait('#pairState','is paired')
  await click('#pairAction')
  await click('#beginStation')
  await wait('#startLabel','Test my face')
  assert.equal(await page.$eval('#how',e=>getComputedStyle(e).display),'none')
  await shown('#vPunch')
  await snap('paired')
  await click('#checkDevice')
  for(const [width,height] of [[1024,768],[1024,670],[1180,820],[1024,768]]){
    await page.setViewport({width,height})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&
      document.querySelector('#endChecks').getBoundingClientRect().bottom<=innerHeight),'device checks '+height)
  }
  await snap('start-checks')
  await click('#endChecks')
  await click('#live')
  assert.equal(await page.$eval('#create',e=>e.disabled),true)
  const vendorSample=await readFile('node_modules/@vladmandic/face-api/demo/sample5.jpg','base64')
  await page.evaluate(async ([data,replay])=>{
    const pixels=Uint8Array.from(atob(data), c=>c.charCodeAt(0))
    const image=await createImageBitmap(new Blob([pixels],{type:'image/jpeg'}))
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=480
    const ctx=canvas.getContext('2d')
    // At detector size 416 this crop is strong at 0, weak near 10 and can
    // disappear at 12 pixels of drift. The subject never leaves the frame.
    const drift=[0,4,8,10,12,14,20,26,32,24,16,12,10,8,4,0,-4,-8,-12,-4]
    const shifted=i=>ctx.drawImage(image,147+drift[i%drift.length],723,648,648,0,0,480,480)
    window.driftFrames=0
    // Entirely in memory. Record a short moving crop of the vendor fixture,
    // then play it back independent of the challenge or camera controller.
    let clip
    if(replay){
      const stream=canvas.captureStream(12)
      const chunks=[],rec=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:6000000})
      rec.ondataavailable=e=>chunks.push(e.data)
      const stopped=new Promise(resolve=>{rec.onstop=resolve})
      rec.start()
      for(let i=0;i<drift.length;i++){
        shifted(i)
        await new Promise(r=>setTimeout(r,85))
      }
      rec.stop()
      await stopped
      stream.getTracks().forEach(t=>t.stop())
      clip=document.createElement('video')
      clip.muted=true;clip.loop=true;clip.playsInline=true
      clip.src=URL.createObjectURL(new Blob(chunks,{type:'video/webm'}))
      await clip.play()
      window.fixtureClip=clip
    }
    window.scene='dark'
    navigator.mediaDevices.getUserMedia=async opts=>{
      if(opts.audio!==false||opts.video.facingMode.exact!=='user')throw Error('Wrong camera')
      const draw=()=>{
        if(window.multiple)return ctx.drawImage(image,0,0,480,480)
        if(window.scene==='clip')return ctx.drawImage(clip,0,0)
        if(window.scene==='drift')return shifted(window.driftFrames++)
        if(window.scene==='photo')return ctx.drawImage(image,147,723,648,648,0,0,480,480)
        ctx.fillStyle={dark:'#000',glare:'#fff',blank:'#939393'}[window.scene]
        ctx.fillRect(0,0,480,480)
      }
      draw()
      const feed=canvas.captureStream(20)
      window.track=feed.getVideoTracks()[0]
      const timer=setInterval(()=>window.track.readyState==='live'?draw():clearInterval(timer),75)
      return feed
    }
  },[vendorSample,process.env.MOA_FULL_REPLAY==='1'])
  await click('#agree')
  await click('#create')
  await wait('#feedback','Too dark',42000)
  await page.evaluate(()=>{window.scene='glare'})
  await wait('#feedback','Too bright',12000)
  await page.evaluate(()=>{window.scene='blank'})
  await wait('#feedback','inside the guide',12000)
  await page.evaluate(()=>{window.scene='photo'})
  await wait('#stage','Arrow 1',22000)
  const arrow=await msg('#ask')
  assert.match(arrow,/Turn (left|right)/i)
  await page.evaluate(()=>{window.scene='drift'})
  await page.waitForFunction(()=>window.driftFrames>=20)
  assert.equal(await page.$eval('#scan',e=>e.hidden),false)
  assert.match(await msg('#stage'),/Arrow 1/)
  await page.evaluate(()=>{window.scene='blank'})
  await wait('#feedback','inside the guide')
  assert.equal(await page.evaluate(()=>window.track.readyState),'live')
  await page.evaluate(()=>{window.scene='photo'})
  await wait('#ask',arrow)
  await page.waitForFunction(()=>!document.querySelector('#feedback').textContent.includes('inside the guide'))
  assert.match(await msg('#stage'),/Arrow 1/)
  console.log('PASS: vendor sample pan, temporary occlusion, same turn after reacquisition and no movement credit for drift.')
  if(process.env.MOA_FULL_REPLAY==='1'){
    await page.evaluate(()=>{window.scene='clip'})
    await page.waitForFunction(()=>window.fixtureClip.currentTime>0.3)
    await new Promise(r=>setTimeout(r,4400))
    assert.equal(await page.$eval('#scan',e=>e.hidden),false)
    assert.match(await msg('#stage'),/Arrow 1/)
    await page.evaluate(()=>{window.fixtureClip.pause();URL.revokeObjectURL(window.fixtureClip.src)})
    console.log('PASS: actual WebM playback from translated vendor still stalled at turn one with local models.')
  }
  assert.equal(await page.evaluate(()=>window.faceapi.tf.getBackend()),'wasm')
  assert.equal(assets.filter(url=>url.endsWith('.wasm')).length,1)
  await page.evaluate(()=>{window.multiple=true})
  await wait('#detail','More than one face',20000)
  assert.equal(await page.evaluate(()=>window.track.readyState),'ended')
  assert.equal(assets.filter(url=>url.endsWith('.bin')).length,3)
  assert.ok(rpc.every(fields=>fields==='p_code,p_key'))
  await page.setViewport({width:768,height:1024})
  await shown('#stopped')
  assert.match(await msg('#pauseReason'),/rotated/)
  console.log('PASS: code, reconnect, consent, real local models with test pattern, multi-face refusal, camera shutdown and rotation pause.')
  await guidedBlink({page,go,click,wait,shown,msg,snap,fixture})
  assert.ok(rpc.every(fields=>fields==='p_code,p_key'))
  await page.goto(host+'/punch-station/?mode=badge')
  await shown('input[aria-label="Device pairing token"]')
  assert.ok((await page.evaluate(()=>document.body.innerText)).includes('Camera off'))
  assert.deepEqual(errors,[])
  console.log('PASS: badge/PIN setup preserved, no unexpected writes or errors.')
}catch(error){
  console.error(error.message,errors,await page.evaluate(()=>document.body.innerText.slice(0,600)))
  process.exitCode=1
}finally{await browser.close();server.close();await fixture.db.close()}
