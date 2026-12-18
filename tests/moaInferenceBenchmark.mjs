// Run after npm run build. Compare revisions without changing the working tree:
//   git archive <old> punch-station | tar -x -C <empty-directory>
//   node tests/moaInferenceBenchmark.mjs <directory>
//   node tests/moaInferenceBenchmark.mjs
// Local model, WASM, synthetic variations of one vendor still. Neither live
// verification nor evidence of real-world recognition accuracy or safety.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import chrome from '@sparticuz/chromium'
import puppeteer from 'puppeteer-core'

const source=process.argv[2]||'.'
const repeat=Number(process.env.MOA_BENCH_FRAMES||40)
assert.ok(Number.isInteger(repeat)&&repeat>0)
const server=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname
    if(req.method!=='GET')throw Error()
    if(path==='/'){
      res.setHeader('Content-Type','text/html')
      return res.end('<!doctype html><title>Local inference benchmark</title>')
    }
    if(/^\/punch-station\/[a-z-]+\.js$/.test(path)){
      const text=await readFile(join(source,path),'utf8')
      // Export the exact internal measurement only in this test server.
      res.setHeader('Content-Type','application/javascript')
      return res.end(text+(path.endsWith('/self-test.js')?'\nexport {measure as benchMeasure}\n':''))
    }
    if(path==='/sample.jpg'){
      res.setHeader('Content-Type','image/jpeg')
      return res.end(await readFile('node_modules/@vladmandic/face-api/demo/sample5.jpg'))
    }
    if(!/^\/punch-station\/vision\/[a-z0-9_-]+\.(js|json|bin|wasm)$/.test(path))throw Error()
    res.setHeader('Content-Type',({js:'application/javascript',json:'application/json',wasm:'application/wasm'})[path.split('.').at(-1)]||'application/octet-stream')
    res.end(await readFile(join('dist',path)))
  }catch{res.writeHead(404).end()}
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const host='http://127.0.0.1:'+server.address().port
let browser
try{
  browser=await puppeteer.launch({executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chrome.executablePath(),
    args:[...chrome.args,'--disable-webgl'],headless:'shell',protocolTimeout:300000})
  const page=await browser.newPage()
  await page.setRequestInterception(true)
  page.on('request',r=>new URL(r.url()).origin===host&&r.method()==='GET'?r.continue():r.abort())
  await page.goto(host)
  const data=await page.evaluate(async repeat=>{
    const {ready,benchMeasure}=await import('/punch-station/self-test.js')
    const {distanceTo}=await import('/punch-station/face-tracking.js')
    const image=await createImageBitmap(await (await fetch('/sample.jpg')).blob())
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=480
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    const start=performance.now()
    await ready()
    const loadMs=Math.round(performance.now()-start)
    const api=window.faceapi
    let row,box,eyes,reference
    const instrumented={...api}
    for(const [method,key] of [['detectAllFaces','detect'],['detectFaceLandmarks','landmark'],['computeFaceDescriptor','descriptor'],['extractFaces','crop']]){
      instrumented[method]=async(...args)=>{
        const t=performance.now()
        const value=await api[method](...args)
        row[key]=(row[key]||0)+(performance.now()-t)
        if(key==='detect'){
          row.passes++
          // Report peak confidence across detector grids. The engine retains
          // the primary crop when strong, including on guarded frames.
          row.confidence=Math.max(row.confidence,value[0]?.score||0)
          if(!box&&value.length===1)box=value[0].box.floor().clipAtImageBorders(480,480)
        }
        if(key==='landmark'&&!eyes)eyes=[value.getLeftEye(),value.getRightEye()].map(points=>({
          x:box.x+points.reduce((n,p)=>n+p.x,0)/points.length,
          y:box.y+points.reduce((n,p)=>n+p.y,0)/points.length,
          rx:Math.abs(points[3].x-points[0].x)
        }))
        return value
      }
    }
    window.faceapi=instrumented
    const once=async(name,{drift=0,crop=648,light=1,glasses=false,portrait=false,landscape=false}={})=>{
      row={name,passes:0,confidence:0}
      const offset=(648-crop)/2
      const width=landscape?640:480,height=portrait?640:480
      if(canvas.width!==width)canvas.width=width
      if(canvas.height!==height)canvas.height=height
      ctx.save()
      ctx.filter='brightness('+light+')'
      const sw=crop*width/480,sh=crop*height/480
      ctx.drawImage(image,147+offset+drift-(sw-crop)/2,723+offset-(sh-crop)/2,sw,sh,0,0,width,height)
      ctx.restore()
      if(glasses){
        ctx.strokeStyle='#202126'
        ctx.lineWidth=3
        ctx.beginPath()
        for(const eye of eyes){
          ctx.moveTo(eye.x+eye.rx,eye.y)
          ctx.ellipse(eye.x,eye.y,eye.rx,eye.rx*.72,0,0,Math.PI*2)
        }
        ctx.moveTo(eyes[0].x+eyes[0].rx,eyes[0].y)
        ctx.lineTo(eyes[1].x-eyes[1].rx,eyes[1].y)
        ctx.stroke()
      }
      const t=performance.now()
      const metrics={}
      const reading=await benchMeasure(canvas,()=>{},metrics,name==='guard')
      if(Number.isFinite(metrics.sharpness))row.sharpness=metrics.sharpness
      row.ms=performance.now()-t
      try{
        if(reading.vector){
          reference??=reading.vector.slice()
          row.distance=api.euclideanDistance(reference,reading.vector)
          row.accept=row.distance<.47
        }else row.issue=reading.issue||'no-vector'
        return row
      }finally{reading.vector?.fill(0)}
    }
    const mem=()=>{
      const {numTensors,numBytes,numDataBuffers}=api.tf.memory()
      return {numTensors,numBytes,numDataBuffers}
    }
    const cold=await once('cold')
    for(let i=0;i<3;i++)await once('warm')
    await once('guard')
    const before=mem()
    const rows=[]
    const add=async(...args)=>rows.push(await once(...args))
    for(let i=0;i<repeat;i++)await add('repeat')
    for(let i=0;i<10;i++)await add('guard')
    for(const drift of [0,4,8,10,12,14,20,26,32,24,16,12,10,8,4,0,-4,-8,-12,-4])await add('drift',{drift})
    for(const crop of [540,580,620,648,680,720,760,800,840])await add('distance',{crop})
    for(const light of [.45,.65,.8,.9,1,1.1,1.25,1.4])await add('lighting',{light})
    for(const light of [.65,.8,1,1.1,1.25])await add('synthetic-glasses',{glasses:true,light})
    for(const drift of [0,4,8,10,12,14,16,20,24,26,32,-4,-8,-12]){
      await add('landscape',{drift,landscape:true})
      await add('portrait',{drift,portrait:true})
    }
    // Full frame remains visible. Simulate a second person at the edge to
    // measure multi-person *detection*, not a complete authentication result.
    canvas.width=640
    canvas.height=480
    const pair=async(left,side)=>{
      row={name:'paired',passes:0,confidence:0}
      ctx.fillStyle='#999'
      ctx.fillRect(0,0,640,480)
      ctx.drawImage(image,147,723,648,648,left?190:50,40,400,400)
      ctx.drawImage(image,147,723,648,648,left?5:635-side,135,side,side)
      try{
        const result=await benchMeasure(canvas,()=>{},{},true)
        result.vector?.fill(0)
        return result.vector?'missed':'otherStop'
      }catch(error){
        if(/more than one face/i.test(error.feedback))return 'multiple'
        throw error
      }
    }
    await pair(true,150)
    const secondFace={multiple:0,missed:0,otherStop:0}
    for(const left of [true,false])for(const side of [90,110,130,150,170,190]){
      secondFace[await pair(left,side)]++
    }
    // Fixed, separate crops of the other four people in this same vendor
    // fixture. A sample with no usable descriptor is inconclusive, never a
    // successful rejection. No image, identity or vector leaves the browser.
    canvas.width=480
    const different={attempted:0,compared:0,rejected:0,inconclusive:0,belowThreshold:0,closest:null,farthest:null}
    for(const [x,y,side] of [[1504,554,440],[1190,350,340],[680,555,440],[849,235,354]]){
      different.attempted++
      row={name:'different',passes:0,confidence:0}
      ctx.drawImage(image,x-side/2,y-side/2,side,side,0,0,480,480)
      let sample
      try{
        sample=await benchMeasure(canvas,()=>{},{},true)
        const gap=distanceTo(api,reference,sample.vector)
        if(!Number.isFinite(gap)){different.inconclusive++;continue}
        different.compared++
        different.closest=Math.min(different.closest??Infinity,gap)
        different.farthest=Math.max(different.farthest??0,gap)
        if(gap<.47)different.belowThreshold++
        else different.rejected++
      }catch(error){
        if(!/more than one face/i.test(error.feedback))throw error
        different.inconclusive++
      }finally{
        sample?.vector?.fill(0)
        ctx.clearRect(0,0,480,480)
      }
    }
    reference?.fill(0)
    canvas.width=0
    image.close()
    return {backend:api.tf.getBackend(),loadMs,cold,before,after:mem(),rows,secondFace,different}
  },repeat)
  const {rows,...stats}=data
  const round=x=>Number.isFinite(x)?Math.round(x*1000)/1000:null
  const summary={}
  for(const group of new Set(rows.map(r=>r.name))){
    const list=rows.filter(r=>r.name===group)
    const describe=key=>{
      const values=list.map(r=>r[key]).filter(Number.isFinite).sort((a,b)=>a-b)
      const mid=(values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2
      return values.length?[values[0],mid,values[Math.ceil(values.length*.95)-1],values.at(-1)].map(round):null
    }
    summary[group]={frames:list.length,withinDistance:list.filter(r=>r.accept).length,retries:list.filter(r=>r.passes>1).length,
      issues:list.filter(r=>r.issue).map(r=>r.issue),...Object.fromEntries(['ms','detect','crop','landmark','descriptor','confidence','distance','sharpness'].map(k=>[k,describe(k)]))}
  }
  console.log(JSON.stringify({...stats,order:'min / median / p95 / max',summary}))
  assert.equal(stats.backend,'wasm')
  assert.equal(summary.repeat.withinDistance,summary.repeat.frames)
  assert.equal(summary.guard.withinDistance,summary.guard.frames)
  assert.equal(stats.different.belowThreshold,0,'A different face produced an in-threshold descriptor')
  if(source==='.'){
    assert.equal(stats.different.rejected,4,'All four other vendor crops must give measured nonmatches')
    assert.equal(stats.secondFace.multiple,12,'Each synthetic bystander must stop a guarded sample')
    for(const [name,row] of Object.entries(summary)){
      assert.equal(row.withinDistance,row.frames,name+' should stay within the identity gate in this fixture')
    }
  }
  assert.ok(summary.repeat.detect&&summary.repeat.landmark&&summary.repeat.descriptor)
  assert.deepEqual(stats.after,stats.before,'After warmup, no tensor growth across completed samples')
}finally{await browser?.close();server.close()}
