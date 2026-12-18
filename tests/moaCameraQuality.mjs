import assert from 'node:assert/strict'
import {lightIssue,exposure,inspectQuality,freshFrame} from '../punch-station/face-quality.js'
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

const box={x:0,y:0,width:80,height:80}
const inspect=(pixels,detect=true)=>{
  const canvas={...box,getContext:()=>({getImageData:()=>({data:pixels})})}
  const result=inspectQuality(canvas,detect?box:undefined)
  assert.ok(pixels.every(value=>value===0))
  return result
}
assert.equal(inspect(flat(82)).issue,'blur')
assert.equal(inspect(flat(82),false).issue,undefined)
assert.equal(inspect(flat(5)).issue,'dim')
assert.equal(inspect(flat(250)).issue,'glare')
for(const base of [30,60,120,160,200]){
  const pattern=flat(base)
  for(let i=0;i<pattern.length;i+=4){
    const x=(i/4)%40,y=Math.floor(i/160)
    if((x<20)===(y<20))pattern.fill(base+36,i,i+3)
  }
  const quality=inspect(pattern)
  assert.equal(quality.issue,undefined)
  assert.equal(quality.light,base+18)
  assert.ok(quality.sharpness>5&&quality.sharpness<6)
}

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

// Simulate an engine with frame callback registration errors, and one
// that silently drops its callback. Time alone must never prove recovery.
let total=10,dropped=1,late
const clock=new AbortController()
const playback={
  ...video,currentTime:1,
  getVideoPlaybackQuality:()=>({totalVideoFrames:total,droppedVideoFrames:dropped}),
  requestVideoFrameCallback(){throw Error('callback unavailable')}
}
const failedRegistration=freshFrame(playback,clock.signal,prior)
assert.ok(pending)
playback.currentTime=1.5
callback();assert.ok(pending)
total++;dropped++
callback();assert.ok(pending) // This frame was dropped.
total++
callback()
const recovered=await failedRegistration
assert.deepEqual(recovered,{time:1.5,frame:10,playback:true})
assert.equal(pending,false)
const continued=freshFrame(playback,clock.signal,recovered)
playback.currentTime=1.6
callback();assert.ok(pending)
total++
callback()
const later=await continued
assert.equal(later.frame,11)
const regression=freshFrame(playback,clock.signal,later)
total--
callback()
assert.equal(await regression,null)

let cleanups=0
playback.requestVideoFrameCallback=fn=>{late=fn;return 76}
playback.cancelVideoFrameCallback=id=>{assert.equal(id,76);cleanups++}
const lost=freshFrame(playback,clock.signal,prior)
playback.currentTime=2;total++
assert.equal((await lost).playback,true)
assert.equal(cleanups,1)
late(0,{mediaTime:0,presentedFrames:1})
assert.equal(cleanups,1)
// A slow native callback must survive a missing playback counter update.
const delayed=freshFrame(playback,clock.signal,prior)
await new Promise(resolve=>setTimeout(resolve,360))
late(0,{mediaTime:2.1,presentedFrames:14})
assert.equal((await delayed).frame,14)
assert.equal(cleanups,2)
const aborted=freshFrame(playback,clock.signal,prior)
clock.abort()
await assert.rejects(aborted,{name:'AbortError'})
late(0,{mediaTime:0,presentedFrames:1})
assert.equal(cleanups,3)
await assert.rejects(freshFrame(playback,clock.signal),{name:'AbortError'})
assert.equal(cleanups,3)
delete playback.getVideoPlaybackQuality
playback.requestVideoFrameCallback=()=>{throw Error('callback unavailable')}
assert.equal(await freshFrame(playback,new AbortController().signal,prior),null)
console.log('PASS: lost native callback recovery, replayed/dropped/regressed frames, cleanup and focus hints.')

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
