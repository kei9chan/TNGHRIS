// Verify a previously prepared tablet can reopen the updated notice offline.
// Use the built station, an isolated origin and a fake pairing. No punch requests.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import puppeteer from 'puppeteer-core'
import chrome from '@sparticuz/chromium'

let offline=false
const server=createServer(async(req,res)=>{
  if(offline)return req.socket.destroy()
  try{
    const path=new URL(req.url,'http://localhost').pathname
    if(req.method!=='GET'||!/^\/(assets|punch-station)\//.test(path))throw Error()
    const file='dist'+path+(path.endsWith('/')?'index.html':'')
    const bytes=await readFile(file)
    res.setHeader('Content-Type',({html:'text/html',js:'application/javascript',css:'text/css'})[file.split('.').at(-1)]||'application/octet-stream')
    res.setHeader('Cache-Control','no-cache')
    res.end(bytes)
  }catch{res.writeHead(404).end()}
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const entry='http://127.0.0.1:'+server.address().port+'/punch-station/'
const browser=await puppeteer.launch({executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chrome.executablePath(),args:chrome.args,headless:'shell'})
try{
  const page=await browser.newPage()
  const unexpected=[]
  page.on('pageerror',e=>unexpected.push(e.message))
  await page.evaluateOnNewDocument(()=>{
    window.fetch=async()=>{throw Error('Simulate a tablet offline')}
    navigator.mediaDevices.getUserMedia=async()=>{window.cameraRequested=true;throw Error()}
  })
  await page.goto(entry)
  await page.evaluate(async()=>{
    localStorage.setItem('punch-device','test-only')
    const cache=await caches.open('punch-shell-v2')
    await cache.put('/punch-station/',new Response('Stale station'))
  })
  await page.reload()
  await page.waitForFunction(()=>document.body.innerText.includes('Offline prepared'),{timeout:10000})
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
  await page.setCacheEnabled(false)
  offline=true
  await page.reload()
  await page.waitForSelector('#ps-photo-notice',{visible:true,timeout:5000})
  assert.match(await page.$eval('#ps-photo-notice',e=>e.innerText),/photo for attendance/)
  assert.equal(await page.evaluate(()=>!!window.cameraRequested),false)
  assert.deepEqual(unexpected,[])
  console.log('PASS: existing offline shell refreshed, notice visible after disconnection, camera off.')
}finally{await browser.close();server.close()}
