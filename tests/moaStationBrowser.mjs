// Run after npm run build. No live RPC, real employee, or real webcam is used.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {once} from 'node:events'
import chrome from '@sparticuz/chromium'
import puppeteer from 'puppeteer-core'
import {build} from 'esbuild'

const nav=await readFile('constants.ts','utf8')
assert.match(nav,/name: 'Operations Station'.*\n\s*\{ name: 'Punch Station', path: '\/punch-station\/'/)
const manifest=JSON.parse(await readFile('dist/punch-station/manifest.webmanifest','utf8'))
for(const field of ['id','scope','start_url']) assert.equal(manifest[field],'/punch-station/')
assert.equal(manifest.display,'standalone')
// Exercise the real settings, dashboard actions and profile with isolated RPCs.
const {outputFiles}=await build({
  stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {BrowserRouter} from 'react-router-dom'
    import Controls from './pages/payroll/AttendanceDevices'
    import Profile from './components/employees/PunchStationProfile'
    import {usePhotoActions} from './components/attendance/MoaPhotoReview'
    import {sample} from './punch-station/photoAudit'
    window.sample=sample
    function Actions(){return usePhotoActions()}
    const station=location.pathname.slice(1)
    createRoot(document.getElementById('root')).render(<BrowserRouter>
      {station==='profile'?<Profile name="Example" employeeId="e"/>:station==='home'?<Actions/>:<Controls station={station}/>}
    </BrowserRouter>)
  `},
  bundle:true,platform:'browser',write:false,define:{'import.meta.env.VITE_SUPABASE_URL':'""','import.meta.env.VITE_SUPABASE_ANON_KEY':'"test"'},
  plugins:[{name:'local',setup(b){
    b.onResolve({filter:/services\/(attendanceChannels|employeeAttendance|biometricImport|supabaseClient)$|hooks\/useAuth$|^exceljs$/},()=>({path:'mock',namespace:'mock'}))
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`
      export const useAuth=()=>({user:{id:'test',role:sessionStorage.role}})
      export const supabase=window.sb
      export const getExceptionAdmin=async()=>({employees:[]})
      export const normalizeBiometricRows=parseInt,parseDelimited=parseInt
      export const channelRpc=(...args)=>window.rpc(...args)`}))
  }}]
})
const server=createServer(async(req,res)=>{
  try{
    const route=new URL(req.url,'http://localhost').pathname
    if(req.method!=='GET')throw Error()
    if(['/home','/review','/settings','/profile'].includes(route)){
      res.setHeader('Content-Type','text/html')
      return res.end('<div id="root"></div><script src="/mock.js"></script>')
    }
    if(route==='/mock.js'){res.setHeader('Content-Type','application/javascript');return res.end(outputFiles[0].contents)}
    if(route==='/sample.jpg'){res.setHeader('Content-Type','image/jpeg');return res.end(await readFile('node_modules/@vladmandic/face-api/demo/sample5.jpg'))}
    if( !/^\/(assets|punch-station)\//.test(route))throw Error()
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
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
await page.setRequestInterception(true)
page.on('request',r=>{
  if(r.url().startsWith(host+'/')&&r.method()==='GET'||r.url().startsWith('blob:')||r.url().startsWith('data:'))return r.continue()
  errors.push('External request');return r.abort()
})
await page.evaluateOnNewDocument(()=>{
  const bu='defed16d-7e65-4570-b9f2-183955d143aa'
  const person={id:'e',full_name:'Employee',code:'E1',photo_id:'original',storage_path:'photo'}
  const check={id:'p',full_name:'Employee',method:'EMPLOYEE_ID_PIN',action:'CLOCK_IN',captured_at:new Date().toISOString(),outcome:'different',storage_path:'photo'}
  const list={access:true,manager:sessionStorage.role==='Admin',missing:1,pending:1,approved:0,flags:1,history:[],checks:[check],people:[person,{...person,id:'b',storage_path:null}]}
  window.crop=async(x=147,y=723,size=648,scale=480,quality=.92)=>{
    const image=await createImageBitmap(await (await fetch('/sample.jpg')).blob())
    const c=document.createElement('canvas')
    c.width=c.height=scale
    c.getContext('2d').drawImage(image,x,y,size,size,0,0,scale,scale)
    image.close()
    return new Promise(r=>c.toBlob(r,'image/jpeg',quality))
  }
  const table={select:()=>table,eq:()=>table,order:()=>table,limit:()=>table,maybeSingle:async()=>({}),insert:async()=>{
    list.people[1].storage_path='replacement';list.missing--;list.pending++;return {}
  }}
  window.sb={from:()=>table,storage:{from:()=>({download:async()=>({data:await crop()}),upload:async()=>({})})}}
  window.rpc=async(r,p)=>{
    if(r==='my_punch_station')return {hasPin:false,enabled:true}
    if(r==='punch_station_workspace'){
      const selected=p.p_bu||bu,matching=selected===bu
      return {selected,matching,businessUnits:[{id:bu,name:'MOA'},{id:'other',name:'Second unit'}],
        sites:[{id:matching?'site':'second',name:matching?'MOA':'Other',business_unit_id:selected}],devices:[],
        people:matching?[person]:[{id:'otherid',full_name:'Other employee',code:'O2',has_photo:false}],
        captures:matching?[]:[{id:'capture',full_name:'Other punch',photo_check:'one'}],attempts:[]}
    }
    if(r==='get_attendance_channel_admin')return {devices:[],sites:[{id:'site',name:'MOA',business_unit_id:bu}],businessUnits:[{id:bu,name:'MOA'}],mappings:[]}
    if(r==='punch_station_photo')return 'AAAA'
    if(r!=='punch_moa_review')throw Error('unexpected request')
    if(p.p_action==='approve'&&p.p_vector?.length===128&&p.p_id==='e'&&p.p_photo==='original'){
      window.approved=p.p_vector.slice()
      list.pending--;list.approved++;person.approved_at=new Date().toISOString()
    }
    if(p.p_action==='cleared'&&p.p_id==='p'&&p.p_note==='Checked'){
      list.checks=[];list.flags=0
    }
    return structuredClone(list)
  }
})
page.setDefaultTimeout(13000)
const view=async path=>{await page.goto(host+path)}
const wait=t=>page.waitForFunction(t=>document.body.innerText.includes(t),{},t)
const click=async t=>{
  const button=await page.waitForFunction(t=>[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.innerText.includes(t)),{},t)
  await button.click();await button.dispose()
}
try{
  for(const suffix of ['','?mode=profile','?mode=scan-test','?mode=badge']){
    await view('/punch-station/'+suffix)
    await wait('Set up this tablet')
    assert.doesNotMatch(await page.evaluate(()=>document.body.innerText),/volunteer|practice|sample|test/i)
  }
  await view('/profile')
  await wait('Set my PIN')
  await wait('Upload profile photo')
  assert.doesNotMatch(await page.evaluate(()=>document.body.innerText),/enroll|pilot|practice/i)
  await page.evaluate(()=>sessionStorage.role='HR Staff')
  await view('/home')
  await wait('Missing photos (1)')
  assert.equal(await page.$eval('a',a=>a.pathname),'/payroll/punch-review')
  await view('/settings')
  await wait('require Admin')
  await view('/review#flags')
  await wait('Possible mismatch')
  assert.equal(await page.$('select[aria-label="New ID station site"]'),null)
  await click('View photos')
  await page.waitForSelector('img[alt="Punch capture"]')
  await page.waitForSelector('img[alt="Employee profile"]')
  await page.type('textarea','Checked')
  await click('Clear photo flag')
  await wait('No punches need review')
  await page.evaluate(()=>sessionStorage.role='Admin')
  await view('/home')
  await wait('Missing photos (1)')
  assert.equal(await page.$eval('a',a=>a.pathname),'/payroll/punch-station')
  await view('/settings')
  await wait('Upload profile photo')
  await wait('Register and pair ID station')
  assert.equal(await page.$eval('select[aria-label="New ID station site"]',e=>e.value),'site')
  await page.type('input[aria-label="New personal PIN, 6 digits"]','123456')
  await page.select('select[aria-label="Business unit"]','other')
  await wait('Other employee')
  await wait('Other punch')
  assert.equal(await page.$eval('select[aria-label="New ID station site"]',e=>e.value),'second')
  assert.equal(await page.$eval('input[aria-label="New personal PIN, 6 digits"]',e=>e.value),'')
  assert.doesNotMatch(await page.evaluate(()=>document.body.innerText),/Awaiting approval|Verify photo/)
  await page.select('select[aria-label="Business unit"]','defed16d-7e65-4570-b9f2-183955d143aa')
  await wait('Awaiting approval')
  assert.doesNotMatch(await page.evaluate(()=>document.body.innerText),/Other employee|Other punch/)
  await page.evaluate(async()=>{
    const file=new File([await crop()],'portrait.jpg',{type:'image/jpeg'})
    const data=new DataTransfer();data.items.add(file)
    const input=document.querySelector('input[type=file]');input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}))
  })
  await wait('Nothing here yet')
  await click('Awaiting approval')
  await click('Verify photo')
  await click('Approve photo')
  await page.waitForFunction(()=>window.approved?.length===128)
  const metrics=await page.evaluate(async()=>{
    const measure=async blob=>{
      const r=await sample(blob)
      if(!r.vector)return null
      return Math.hypot(...r.vector.map((v,i)=>v-approved[i]))
    }
    const same=await measure(await crop(140,720,660,360,.65))
    let different=0,similar=0,inconclusive=0
    for(const [x,y,s] of [[1504,554,440],[1190,350,340],[680,555,440],[849,235,354]]){
      const gap=await measure(await crop(x-s/2,y-s/2,s))
      if(gap===null)inconclusive++
      else if(gap<.47)similar++
      else different++
    }
    approved.fill(0)
    return {same: same!==null&&same<.47,different,similar,inconclusive}
  })
  console.log('Vendor still crops only:',metrics)
  assert.ok(metrics.same&&metrics.different>0&&metrics.similar===0)
  assert.deepEqual(errors,[])
  console.log('PASS: live-only routes, profile upload, HR action links, settings boundaries, human flag resolution, MOA site and approved photo inference.')
}catch(e){
  console.error(errors,await page.evaluate(()=>document.body.innerText.slice(0,650)));throw e
}finally{await browser.close();server.close()}
