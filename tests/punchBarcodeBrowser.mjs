// Built scanner and real on-device detector, with fake video and isolated requests.
// Optional TEST_BARCODE_PNG is a private local test card. Never copy it into the repo.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {once} from 'node:events'
import {build} from 'esbuild'
import puppeteer from 'puppeteer-core'
import chrome from '@sparticuz/chromium'
const {outputFiles}=await build({
  stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import Admin from './components/attendance/PunchStationAdmin'
    import JsBarcode from 'jsbarcode'
    window.makeDemo=()=>{const c=document.createElement('canvas');JsBarcode(c,'DEMO0001',{margin:30,width:5});return c.toDataURL()}
    createRoot(document.getElementById('root')).render(<Admin matching report={{captures:['one','multiple','none','unavailable',null].map((photo_check,i)=>({id:i,photo_check})),attempts:[]}} devices={[]} sites={[{id:'site',name:'Site',business_unit_id:'bu'}]} units={[{id:'bu',name:'Example'}]} employees={[{id:'1',name:'Test Employee'}]}/>)
  `},
  bundle:true,platform:'browser',write:false,
  plugins:[{name:'mock',setup(b){
    b.onResolve({filter:/services\/attendanceChannels$/},()=>({path:'channel',namespace:'mock'}))
    b.onResolve({filter:/employees\/EmployeePhoto$/},()=>({path:'employee',namespace:'mock'}))
    b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:args.path==='employee'?'export default ()=>null':'export const channelRpc=(...args)=>window.rpc(...args)'}))
  }}]
})
const server=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname
    if(req.method!=='GET')throw Error()
    if(path==='/admin'){
      res.setHeader('Content-Type','text/html')
      return res.end('<div id="root"></div><script src="/admin.js"></script>')
    }
    if(path==='/admin.js'){res.setHeader('Content-Type','application/javascript');return res.end(outputFiles[0].contents)}
    const file=path==='/face.jpg'?'node_modules/@vladmandic/face-api/demo/sample5.jpg':'dist'+path+(path.endsWith('/')?'index.html':'')
    if(!/^\/(assets|punch-station)\//.test(path)&&path!=='/face.jpg')throw Error()
    const bytes=await readFile(file)
    res.setHeader('Content-Type',({js:'application/javascript',css:'text/css',html:'text/html',jpg:'image/jpeg',json:'application/json',wasm:'application/wasm'})[file.split('.').at(-1)]||'application/octet-stream')
    res.end(bytes)
  }catch{res.writeHead(404).end()}
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const host='http://127.0.0.1:'+server.address().port
const browser=await puppeteer.launch({executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chrome.executablePath(),args:[...chrome.args,'--disable-webgl'],headless:'shell'})
const page=await browser.newPage()
const errors=[],assets=[]
page.setDefaultTimeout(11000)
page.on('pageerror',e=>errors.push(e.message))
await page.setRequestInterception(true)
page.on('request',r=>{
  if(r.url().startsWith('data:image/')&&r.resourceType()==='image'&&page.url()===host+'/admin')return r.continue()
  if(new URL(r.url()).origin!==host||r.method()!=='GET'){errors.push('External network request');return r.abort()}
  assets.push(new URL(r.url()).pathname)
  return r.continue()
})
const click=async s=>{
  const btn=await page.waitForFunction(t=>[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.textContent===t),{},s)
  await btn.click();await btn.dispose()
}
const wait=async s=>page.waitForFunction(t=>document.body.innerText.includes(t),{},s)
const snap=async name=>{if(process.env.PUNCH_TEST_OUTPUT)await page.screenshot({path:process.env.PUNCH_TEST_OUTPUT+'/'+name+'.png'})}
try{
  await page.evaluateOnNewDocument(()=>{
    window.rpc=async(rpc,p)=>{
      if(rpc==='punch_station_admin')return {captures:['one','multiple','none','unavailable',null].map((photo_check,i)=>({id:i,photo_check}))}
      if(rpc==='save_attendance_device'&&p.p_bu==='bu'&&p.p_site==='site'&&p.p_kind==='qr'&&p.p_active)return 'k1'
      if(rpc==='punch_station_pair'&&p.p_device==='k1')return 'test-only'
      if(rpc==='punch_station_credential'){window.issued=p.p_badge;return}
      throw Error('Unexpected call')
    }
  })
  await page.goto(host+'/admin')
  await page.select('select[aria-label="New ID station site"]','site')
  await click('Register and pair ID station')
  await page.waitForSelector('[aria-label="Pairing credential"]')
  await click('Hide')
  await page.select('select[aria-label="Employee for ID or PIN"]','1')
  await page.type('input[placeholder^="Reason"]','Issue ID')
  await page.type('input[aria-label="Barcode or badge value"]','DEMO0001')
  await wait('code is reserved')
  assert.equal(await page.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='Save credential change').disabled),true)
  await click('Generate barcode')
  await click('Save credential change')
  await wait('Barcode saved for Test Employee')
  await page.waitForFunction(()=>document.querySelector('canvas')?.width>500)
  const {badge,label,example}=await page.evaluate(()=>({badge:issued,label:document.querySelector('canvas').toDataURL(),example:makeDemo()}))
  assert.match(badge,/^\d{20}$/)
  await click('Hide and clear')
  await page.waitForFunction(()=>!document.querySelector('canvas'))
  await page.evaluate(()=>[...document.querySelectorAll('label')].find(l=>l.textContent.includes('only photo flags')).querySelector('input').click())
  await page.waitForFunction(()=>document.querySelectorAll('tbody tr').length===4)
  await wait('Multiple faces')
  console.log('PASS: HR barcode generation, one-time label, reserved sample and advisory review filter.')
  const demo=process.env.TEST_BARCODE_PNG?'data:image/png;base64,'+(await readFile(process.env.TEST_BARCODE_PNG)).toString('base64'):example
  await page.evaluateOnNewDocument((badge,real,demo,card)=>{
    const s=window.sc={count:0,tracks:[],source:'demo',face:'one',submits:[],auth:[],snaps:0}
    const oldFetch=window.fetch.bind(window)
    window.fetch=async (url,o)=>{
      if(!String(url).includes('/rpc/'))return oldFetch(url,o)
      const p=JSON.parse(o.body)
      if(url.endsWith('/punch_station_status'))return Response.json({deviceId:'station',moaMatching:true,expiresAt:new Date(Date.now()+86400000).toISOString()})
      if(url.endsWith('/punch_station_auth')){
        s.auth.push(p.p_badge===badge&&p.p_employee_code===null&&p.p_pin===null&&!p.p_supervisor)
        return Response.json({name:'Test',requiresClock:true,ticket:'mock',state:'not_started'})
      }
      if(url.endsWith('/punch_station_submit_moa')){
        s.submits.push([p.p_photo_check,p.p_action,p.p_photo.startsWith('/9j/'),p.p_ticket])
        return Response.json({id:p.p_id,auditJob:p.p_photo_check==='one'?'mock-job':null,status:'Accepted',timestamp:new Date().toISOString()})
      }
      if(url.endsWith('/punch_station_finish_moa')){
        s.audit=[p.p_vector?.length,p.p_issue,p.p_job]
        return Response.json({})
      }
      throw Error('Unexpected write')
    }
    Object.defineProperty(navigator,'serviceWorker',{value:undefined})
    const jpeg=HTMLCanvasElement.prototype.toDataURL
    HTMLCanvasElement.prototype.toDataURL=function(...args){s.snaps++;return jpeg.apply(this,args)}
    navigator.mediaDevices.getUserMedia=async c=>{
      if(c.audio!==false||c.video.facingMode!=='user')throw Error('camera config')
      const scan=c.video.width.ideal===1280
      if(s.source==='deny')throw new DOMException('Permission denied','NotAllowedError')
      if(s.source==='late')await new Promise(r=>s.resolve=r)
      const canvas=document.createElement('canvas'),g=canvas.getContext('2d')
      const w=canvas.width=scan?1280:640,h=canvas.height=scan?720:480
      const media=canvas.captureStream(24),track=media.getVideoTracks()[0]
      s.tracks.push(track)
      let image
      if(scan){
        const bytes=atob((s.source==='real'?real:demo).split(',')[1])
        image=await createImageBitmap(new Blob([Uint8Array.from(bytes,c=>c.charCodeAt(0))],{type:'image/png'}))
      }else{
        image=await createImageBitmap(await (await oldFetch('/face.jpg')).blob())
      }
      const interval=setInterval(()=>{
        if(track.readyState==='ended'){clearInterval(interval);image.close();return}
        g.fillStyle='white';g.fillRect(0,0,w,h)
        if(scan){
          if(s.source==='blank')return
          const dw=s.source==='real'?790:890,dh=dw/image.width*image.height
          g.save();g.translate(w/2,h/2);g.rotate(.055)
          g.drawImage(image,-dw/2,-dh*(s.source==='demo'&&card?.length ? .806:.50),dw,dh);g.restore()
        }else if(s.face==='one'){g.drawImage(image,39,723,864,648,0,0,640,480)}
        else if(s.face==='multiple')for(const x of [0,320])g.drawImage(image,147,723,648,648,x,80,320,320)
      },45)
      return media
    }
  },badge,label,demo,process.env.TEST_BARCODE_PNG||'')
  const url=host+'/punch-station/'
  await page.goto(url+'?mode=scan-test')
  await wait('Set up this tablet')
  assert.doesNotMatch(await page.evaluate(()=>document.body.innerText),/sample|test|practice|volunteer/i)
  await page.setViewport({width:820,height:1180})
  const stats=()=>page.evaluate(()=>[sc.auth.length,sc.submits.length,sc.snaps,sc.tracks.filter(t=>t.readyState==='live').length])
  assert.deepEqual(await stats(),[0,0,0,0])
  await page.evaluate(()=>localStorage.setItem('punch-device','test-only'))
  await page.goto(url)
  await wait('System Online')
  await click('Scan ID barcode')
  await wait('This test card cannot record attendance')
  assert.deepEqual(await stats(),[0,0,0,0])
  await click('Try again')
  await page.evaluate(()=>sc.source='deny')
  await click('Scan ID barcode')
  await wait('Camera access denied')
  await page.evaluate(()=>sc.source='blank')
  await click('Retry scan')
  await wait('Fit all the bars')
  for(const [width,height] of [[820,1180],[1024,670],[1180,820]]){
    await page.setViewport({width,height})
    await snap('barcode-'+width)
    assert.ok(await page.evaluate(()=>document.querySelector('.ps-scan-buttons').getBoundingClientRect().bottom<=innerHeight))
  }
  await click('Use PIN instead')
  await wait('Enter your employee number')
  assert.deepEqual(await stats(),[0,0,0,0])
  await click('Cancel')
  await page.evaluate(()=>sc.source='late')
  await click('Scan ID barcode')
  await page.waitForFunction(()=>sc.resolve!=null)
  await click('Cancel scan')
  await page.evaluate(()=>{sc.source='real';sc.resolve()})
  await page.waitForFunction(()=>sc.tracks.length===3&&sc.tracks.every(t=>t.readyState==='ended'))
  console.log('PASS: tilted sample, demo isolation, denial, retry, PIN fallback, three tablet layouts and camera cancellation.')
  for(const which of ['one','multiple','none']){
    await page.evaluate(v=>{sc.source='real';sc.face=v},which)
    await click('Scan ID barcode')
    await wait('Hello, Test')
    assert.ok(await page.evaluate(()=>sc.auth.every(Boolean)&&sc.tracks.every(t=>t.readyState==='ended')))
    await wait('AI compares ID and PIN')
    if(which!=='one')await page.waitForFunction(()=>window.faceapi?.nets.tinyFaceDetector.isLoaded)
    await click('Clock In')
    await wait('Your attendance photo was saved')
    assert.deepEqual(await page.evaluate(()=>sc.submits.at(-1)),[which,'CLOCK_IN',true,'mock'])
    if(which!=='none')await wait('Scan ID barcode')
  }
  assert.deepEqual(await stats(),[3,3,3,0])
  await page.waitForFunction(()=>sc.audit)
  assert.deepEqual(await page.evaluate(()=>sc.audit),[128,null,'mock-job'])
  assert.ok(assets.some(p=>p.includes('recognition')))
  assert.deepEqual(errors,[])
  console.log('PASS: generated HR label → badge auth → exactly one JPEG per punch → on-device single, multiple and missing face results. Real on-device descriptor sent only to the simulated MOA comparison.')
}catch(e){
  console.error(e.message,errors,await page.evaluate(()=>document.body.innerText))
  await snap('test-error')
  throw e
}finally{await browser.close();server.close()}
