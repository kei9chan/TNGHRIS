// Use an in-memory video stream. No camera permission, uploaded files or RPC.
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import chrome from '@sparticuz/chromium'
import puppeteer from 'puppeteer-core'

const browser=await puppeteer.launch({executablePath:process.env.TNG_TEST_CHROMIUM_PATH||await chrome.executablePath(),args:chrome.args,headless:'shell'})
try{
  const page=await browser.newPage()
  const code=await readFile('punch-station/face-quality.js','base64')
  const fixture=await readFile('node_modules/@vladmandic/face-api/demo/sample5.jpg','base64')
  const result=await page.evaluate(async(source,sample)=>{
    const {freshFrame,inspectQuality}=await import('data:text/javascript;base64,'+source)
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=480
    const ctx=canvas.getContext('2d',{willReadFrequently:true})
    const image=await createImageBitmap(new Blob([Uint8Array.from(atob(sample),c=>c.charCodeAt(0))],{type:'image/jpeg'}))
    const crop=blur=>{
      ctx.filter='blur('+blur+'px)'
      ctx.drawImage(image,147,723,648,648,0,0,480,480)
      return inspectQuality(canvas,{x:84,y:70,width:312,height:312})
    }
    const sharp=crop(0), soft=crop(16)
    image.close()
    ctx.filter='none'
    const video=document.createElement('video')
    video.muted=true
    const stream=canvas.captureStream(25)
    video.srcObject=stream
    document.body.appendChild(video)
    const control=new AbortController()
    let tick=0
    const timer=setInterval(()=>{
      ctx.fillStyle='rgb('+(++tick%255)+',87,88)'
      ctx.fillRect(0,0,480,480)
    },40)
    const frame=prior=>freshFrame(video,control.signal,prior)
    try{
      await video.play()
      const first=await frame()
      if(!first)throw Error('Synthetic video failed to start')
      // Lose one frame callback while the decoder keeps presenting frames.
      video.requestVideoFrameCallback=()=>1
      const start=performance.now()
      let previous=await frame(first)
      const elapsed=Math.round(performance.now()-start)
      if(!previous?.playback)throw Error('Stalled callback did not recover')
      for(let i=0;i<12;i++){
        const next=await frame(previous)
        if(!next||next.time<=previous.time||next.frame<=previous.frame)throw Error('Repeated frame')
        previous=next
      }
      // No drawing, no new video frames. Allow pending presentations to drain.
      clearInterval(timer)
      await new Promise(resolve=>setTimeout(resolve,150))
      let frozen=await frame(previous)
      if(frozen)frozen=await frame(frozen)
      return {elapsed,sharp,soft,stopped:frozen===null}
    }finally{
      clearInterval(timer)
      control.abort()
      stream.getTracks().forEach(track=>track.stop())
      video.srcObject=null
      canvas.width=0
    }
  },code,fixture)
  assert.equal(result.sharp.issue,undefined)
  assert.equal(result.soft.issue,'blur')
  assert.equal(result.stopped,true)
  console.log('PASS: simulated callback loss recovered in '+result.elapsed+'ms, 12 further frames advanced, a frozen stream stopped, and severe blur triggered guidance.')
}finally{await browser.close()}
