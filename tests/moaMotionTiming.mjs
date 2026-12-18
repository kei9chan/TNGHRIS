// Reproducible motion controller timings only. No actual camera/model.
// Optional source directory allows comparisons to the prior release.
import assert from 'node:assert/strict'
import {mock} from 'node:test'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
const {movement}=await import(pathToFileURL(resolve(process.argv[2]||'.','punch-station/face-motion.js')))

function attempt(a,b,pause,ms,early){
  const random=mock.method(crypto,'getRandomValues',x=>{x.set([a,b,pause]);return x})
  const task=movement()
  random.mock.restore()
  let start=0,activeCue,blinkStart
  // Each direction change takes at least 300ms to respond to. A slow
  // blink lasts 300ms. Both engines get the same per-cue response policy.
  let yaw=0
  for(let time=0;time<8000;time+=ms){
    const {cue,icon}=task.prompt
    if(cue!==activeCue){activeCue=cue;start=time}
    if(time-start>=300){
      yaw=icon==='left' ? .17 : icon==='right' ? -.17 : 0
      // In the early case blink once on the return, even if the prompt
      // is late. Otherwise blink once when explicitly instructed.
      if(early?cue===4:icon==='closed')blinkStart??=time
    }
    const closed=blinkStart!=null&&time-blinkStart<300
    if(task.accept({offset:yaw,left:closed ? .18 : .32,right:closed ? .17 : .30},time))return time
  }
  return null
}
for(const early of [false,true]){
  const elapsed=[]
  for(const a of [5,210])for(const b of [10,220])for(const pause of [0,64,128,192,255])
    for(const ms of [80,100,125,140,150])elapsed.push(attempt(a,b,pause,ms,early))
  const passed=elapsed.filter(Number.isFinite).sort((a,b)=>a-b)
  if(!process.argv[2])assert.equal(passed.length,elapsed.length)
  console.log({blink:early?'on return':'after prompt',trials:elapsed.length,completed:passed.length,
    medianMs:passed[Math.floor(passed.length/2)]??null,p95Ms:passed[Math.ceil(passed.length*.95)-1]??null})
}
