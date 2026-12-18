// Run with node tests/punchPhotoNotice.mjs. This harness serves only a local
// React bundle, synthetic camera frames and an isolated IndexedDB queue.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {build} from 'esbuild'
import puppeteer from 'puppeteer-core'
import chrome from '@sparticuz/chromium'

const {outputFiles}=await build({
  stdin:{loader:'tsx',resolveDir:process.cwd(),contents:"import {mount} from './punch-station/badge';mount()"},
  bundle:true,platform:'browser',outdir:'test-dist',write:false,
  define:{'import.meta.env.VITE_SUPABASE_URL':'""','import.meta.env.VITE_SUPABASE_ANON_KEY':'"test"'}
})
const server=createServer((req,res)=>{
  if(req.url==='/'){
    res.setHeader('Content-Type','text/html')
    res.end('<!doctype html><link rel="stylesheet" href="/test.css"><body><script src="/test.js"></script>')
  }else if(req.url==='/test.js'||req.url==='/test.css'){
    const ext=req.url.split('.').pop()
    res.setHeader('Content-Type',ext==='js'?'application/javascript':'text/css')
    res.end(outputFiles.find(file=>file.path.endsWith('.'+ext)).contents)
  }else res.writeHead(404).end()
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const host='http://127.0.0.1:'+server.address().port
const browser=await puppeteer.launch({executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chrome.executablePath(),args:chrome.args,headless:'shell'})
const page=await browser.newPage()
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
await page.setRequestInterception(true)
page.on('request',r=>{
  if(new URL(r.url()).origin!==host||r.method()!=='GET'){errors.push('Unexpected network request');return r.abort()}
  return r.continue()
})
await page.evaluateOnNewDocument(()=>{
  localStorage.setItem('punch-device','test')
  Object.defineProperty(navigator,'serviceWorker',{value:{register:async()=>{},ready:Promise.resolve({active:{postMessage:(_,ports)=>ports[0].postMessage(true)}})}})
  window.station={start:0,tracks:[],snapshots:0,submissions:[],offline:false,scenario:'allow',state:'not_started'}
  const s=window.station
  const jpeg=HTMLCanvasElement.prototype.toDataURL
  HTMLCanvasElement.prototype.toDataURL=function(...args){s.snapshots++;return jpeg.apply(this,args)}
  navigator.mediaDevices.getUserMedia=async constraints=>{
    if(constraints.audio!==false||constraints.video.facingMode!=='user')throw Error('Wrong camera')
    s.start++
    if(s.scenario==='deny')throw new DOMException('Denied','NotAllowedError')
    if(s.scenario==='defer')await new Promise(r=>s.resume=r)
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
    canvas.width=640;canvas.height=480
    const media=canvas.captureStream(20),track=media.getVideoTracks()[0]
    s.tracks.push(track)
    const timer=setInterval(()=>{
      if(track.readyState==='ended')return clearInterval(timer)
      ctx.fillStyle='#c9dafc';ctx.fillRect(0,0,640,480)
      ctx.fillStyle='#344463';ctx.beginPath();ctx.arc(320,240,130,0,2*Math.PI);ctx.fill()
    },50)
    return media
  }
  window.fetch=async (url,options)=>{
    const rpc=url.split('/').at(-1)
    const p=JSON.parse(options.body)
    if(rpc==='punch_station_status'){
      if(s.offline)throw Error('offline')
      return Response.json({deviceId:'device',name:'Test station',expiresAt:new Date(Date.now()+86400000).toISOString()})
    }
    if(rpc==='punch_station_auth'){
      if(p.p_supervisor)return Response.json({supervisor:true,ticket:'preview'})
      if(p.p_badge!=='TEST0123'&&!(p.p_employee_code==='0123'&&p.p_pin==='345678'))return Response.json({error:'Invalid credentials'})
      return Response.json({name:'Sample',ticket:'mock',state:s.state,requiresClock:true})
    }
    if(rpc==='punch_station_supervisor_action')return Response.json(null)
    if(rpc==='punch_station_submit_checked'&&p.p_photo_check==='unavailable'){
      s.submissions.push([p.p_action,p.p_photo.startsWith('/9j/'),p.p_offline_badge!==null])
      return Response.json({status:p.p_offline_badge?'Pending HR verification':'Accepted',timestamp:new Date().toISOString()})
    }
    throw Error('Unexpected RPC')
  }
})
const click=async label=>{
  const button=await page.waitForFunction(name=>[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.textContent===name),{timeout:8500},label)
  await button.click()
  await button.dispose()
}
const wait=async text=>page.waitForFunction(t=>document.body.innerText.includes(t),{timeout:10500},text)
const stats=()=>page.evaluate(()=>[station.start,station.snapshots,station.submissions.length,station.tracks.filter(t=>t.readyState==='live').length,!!document.querySelector('video').srcObject])
const badge=async (code='TEST0123')=>{
  await wait('Scan ID barcode')
  await page.keyboard.type(code)
  await page.keyboard.press('Enter')
}
const snap=async name=>{if(process.env.PUNCH_TEST_OUTPUT)await page.screenshot({path:process.env.PUNCH_TEST_OUTPUT+'/'+name+'.png'})}
const fits=async()=>{
  for(const [width,height] of [[768,1024],[820,1180],[1024,670],[1180,820],[1024,768]]){
    await page.setViewport({width,height})
    const ok=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('button,.ps-notice,.ps-alert')].every(el=>{
      const {x,y,right,bottom}=el.getBoundingClientRect()
      return x>=0&&y>=0&&right<=innerWidth+1&&bottom<=innerHeight+1
    }))
    assert.ok(ok,'Notice or controls clipped at '+width+' x '+height)
  }
}
const guideFits=async()=>{
  assert.ok(await page.evaluate(()=>{
    const video=document.querySelector('video')
    const area=video.getBoundingClientRect()
    const guide=document.querySelector('.ps-frame ellipse').getBoundingClientRect()
    const scale=Math.min(area.width/video.videoWidth,area.height/video.videoHeight)
    const cx=area.x+area.width/2,cy=area.y+area.height/2
    return Math.abs(guide.x+guide.width/2-cx)<2&&Math.abs(guide.y+guide.height/2-cy)<2&&
      guide.height<=video.videoHeight*scale&&guide.width<=video.videoWidth*scale&&guide.height>0
  }),'The oval must stay inside the camera image')
}
const credentials=async supervisor=>{
  await click(supervisor?'Supervisor access':'Forgot your ID? Use PIN')
  for(const digit of '0123')await click(digit)
  await click('Enter')
  for(const digit of supervisor?'12345678':'3456')await click(digit)
  if(!supervisor){
    assert.equal(await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Enter').disabled),true)
    await click('7')
    await click('8')
  }
  await click('Enter')
}
try{
  await page.goto(host)
  await wait('System Online')
  await wait('Offline prepared')
  await wait('One photo per punch')
  await wait('AI checks for missing or multiple faces')
  await wait('Clock only for yourself.')
  await fits()
  await snap('standby')
  assert.deepEqual(await stats(),[0,0,0,0,false])
  await badge('BADCODE1')
  await wait('Invalid credentials')
  assert.deepEqual(await stats(),[0,0,0,0,false])
  await page.reload()
  await wait('System Online')
  await badge()
  await wait('2-second countdown')
  await fits()
  await snap('notice')
  assert.deepEqual(await stats(),[0,0,0,0,false])
  await page.evaluate(()=>{station.scenario='defer'})
  await click('Clock In')
  await wait('Starting the front camera')
  await click('Cancel punch')
  await page.evaluate(()=>{station.resume();station.scenario='allow'})
  await page.waitForFunction(()=>station.tracks[0]?.readyState==='ended')
  assert.deepEqual(await stats(),[1,0,0,0,false])
  await badge()
  await click('Clock In')
  await wait('Photo in 2')
  await guideFits()
  await snap('countdown')
  await click('Cancel punch')
  await badge()
  await click('Clock In')
  await wait('Photo in 2')
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  await wait('Scan ID barcode')
  await new Promise(r=>setTimeout(r,2100))
  assert.deepEqual(await stats(),[3,0,0,0,false])
  await page.evaluate(()=>{station.scenario='deny'})
  await badge()
  await click('Clock In')
  await wait('Camera access was denied')
  assert.deepEqual(await stats(),[4,0,0,0,false])
  await page.evaluate(()=>{station.scenario='allow'})
  await badge()
  await click('Clock In')
  await wait('Photo in 1')
  assert.deepEqual(await stats(),[5,0,0,1,true])
  await wait('Your attendance photo was saved.')
  assert.deepEqual(await stats(),[5,1,1,0,false])
  assert.equal(await page.evaluate(()=>document.body.innerText.includes('Pending HR verification')),false)
  console.log('PASS: notice before activation, five tablet layouts, credential rejection, delayed permission cancellation, countdown cancellation, handoff, permission denial, fresh retry and one badge JPEG.')
  await wait('Scan ID barcode')
  await page.evaluate(()=>{station.state='working'})
  await credentials(false)
  await wait('2-second countdown')
  await wait('Only authorized staff')
  assert.deepEqual(await stats(),[5,1,1,0,false])
  await click('Start Break')
  await wait('Your attendance photo was saved.')
  assert.deepEqual(await stats(),[6,2,2,0,false])
  await wait('Scan ID barcode')
  await credentials(true)
  await wait('Supervisor access active')
  await click('Camera test · 10-second preview only')
  await wait('Preview only · No photo saved')
  await page.setViewport({width:768,height:1024})
  await guideFits()
  await snap('preview-portrait')
  await click('Stop preview')
  assert.deepEqual(await stats(),[7,2,2,0,false])
  await click('Exit supervisor mode')
  await wait('Scan ID barcode')
  await page.evaluate(()=>{station.offline=true;window.dispatchEvent(new Event('offline'))})
  await wait('Offline captures require sync')
  await badge()
  await wait('2-second countdown')
  await fits()
  await snap('offline')
  assert.deepEqual(await stats(),[7,2,2,0,false])
  await click('Clock Out')
  await wait('Pending sync and HR verification')
  assert.deepEqual(await stats(),[8,3,2,0,false])
  await page.evaluate(()=>{station.offline=false;window.dispatchEvent(new Event('online'))})
  await page.waitForFunction(()=>station.submissions.length===3)
  assert.deepEqual(await page.evaluate(()=>station.submissions),[['CLOCK_IN',true,false],['START_BREAK',true,false],['CLOCK_OUT',true,true]])
  assert.deepEqual(errors,[])
  console.log('PASS: PIN break, supervisor preview, offline badge, encrypted queue, pending status and sync with the original photo. No live requests.')
}catch(e){console.error(e.message,errors,await stats(),await page.evaluate(()=>document.body.innerText));await snap('error');process.exitCode=1}
finally{await browser.close();server.close()}
