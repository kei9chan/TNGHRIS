import assert from 'node:assert/strict'
import {lightIssue,exposure,freshFrame} from '../punch-station/face-quality.js'
import {classify} from '../punch-station/camera-checks.js'

const flat=value=>new Uint8ClampedArray(4*40*40).fill(value)
assert.match(lightIssue(flat(0)),/dim/)
assert.match(lightIssue(flat(255)),/glare/)
for(const level of [30,80,140,220])assert.equal(lightIssue(flat(level)),'')
const data=flat(90)
const testCanvas={width:600,height:500,getContext:()=>({getImageData:(...area)=>{
  assert.deepEqual(area,[150,100,100,100])
  return {data}
}})}
assert.equal(exposure(testCanvas,{x:100,y:50,width:200,height:200}),null)
assert.ok(data.every(x=>x===0))

// A display update with repeated media time or frame count cannot count twice.
let callback,pending=false
const video={
  readyState:3,videoWidth:640,videoHeight:480,currentTime:0,
  requestVideoFrameCallback(fn){callback=fn;pending=true;return 42},
  cancelVideoFrameCallback(id){assert.equal(id,42);pending=false}
}
const signal=new AbortController()
const send=(mediaTime,presentedFrames)=>callback(0,{mediaTime,presentedFrames})
const first=freshFrame(video,signal.signal)
send(1,11)
const prior=await first
const second=freshFrame(video,signal.signal,prior)
send(1,12);assert.ok(pending)
send(2,11);assert.ok(pending)
send(2,12);assert.equal(pending,false)
assert.deepEqual(await second,{time:2,frame:12})
const backwards=freshFrame(video,signal.signal,prior)
send(.25,5)
assert.equal(await backwards,null)
const cancelled=freshFrame(video,signal.signal,prior)
signal.abort()
await assert.rejects(cancelled,{name:'AbortError'})
assert.equal(pending,false)
delete video.requestVideoFrameCallback
globalThis.requestAnimationFrame=fn=>{callback=fn;pending=true;return 2}
globalThis.cancelAnimationFrame=id=>{assert.equal(id,2);pending=false}
video.currentTime=1
const fallback=freshFrame(video,new AbortController().signal,prior)
callback();assert.ok(pending)
video.currentTime=2;callback()
assert.equal((await fallback).time,2)
for(const index of [2,3]){
  assert.equal(classify(index,true).stop,true)
  for(const reason of [undefined,'lighting','dim','visibility','unavailable']){
    assert.equal(classify(index,false,reason).label,'Inconclusive')
  }
  assert.equal(classify(index,false,'challenge').ok,true)
}
assert.equal(classify(4,false,'dim').ok,true)
assert.equal(classify(4,false,'lighting').ok,undefined)
assert.equal(classify(4,true).ok,undefined)
console.log('PASS: exposure, pixel disposal, frame freshness, old browser timing, cancellation, false matches and inconclusive checks.')
