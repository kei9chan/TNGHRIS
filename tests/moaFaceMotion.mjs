// Only synthetic eye measurements. No camera frames, employee data or RPCs.
import assert from 'node:assert/strict'
import {mock} from 'node:test'
import {geometry,movement} from '../punch-station/face-motion.js'

function eye(x,gap){
  return [[0,0],[1,-2*gap],[3,-2*gap],[4,0],[3,2*gap],[1,2*gap]].map(([dx,y])=>({x:x+dx,y}))
}
const pose=(left,right,offset=0)=>geometry({
  getLeftEye:()=>eye(0,left),
  getRightEye:()=>eye(12,right),
  getNose:()=>[null,null,null,{x:8+16*offset,y:6}]
})
assert.deepEqual(pose(.33,.26),{left:.33,right:.26,offset:0})
function fixture(direction,openL=.33,openR=.29,ms=110){
  const rand=mock.method(crypto,'getRandomValues',bytes=>bytes.fill(direction>0?220:40))
  const task=movement()
  rand.mock.restore()
  let t=0
  const feed=(l=openL,r=openR,yaw=0)=>task.accept(pose(l,r,yaw),t+=ms)
  const repeat=(n,...args)=>{for(let i=0;i<n;i++)assert.equal(feed(...args),false)}
  const step=n=>assert.equal(task.prompt.step,n,task.prompt.title)
  repeat(5,undefined,undefined,.16);step(1)
  repeat(3);step(2)
  assert.equal(task.prompt.icon,direction>0?'left':'right')
  repeat(4,undefined,undefined,-direction*.17);step(2)
  repeat(3,undefined,undefined,direction*.17);step(3)
  repeat(3,.12,.12);step(3)
  repeat(3);step(4)
  return {feed,step,repeat,task}
}
for(const direction of [1,-1]){
  const {feed,step,repeat,task}=fixture(direction)
  repeat(4);step(4)
  repeat(3,.13,.29);step(4)
  assert.match(task.prompt.feedback,/one eye/)
  repeat(3);assert.match(task.prompt.feedback,/one eye/)
  repeat(3,.265,.25);step(4)
  repeat(4,.12,.12,.19);step(4)
  repeat(2,.2,.18);step(5) // .20 used to fail the absolute .18 cutoff
  assert.equal(task.prompt.accepted,true)
  repeat(4,.2,.18);step(5)
  repeat(4,.33,.15);step(5) // a single open eye can no longer finish
  repeat(2);assert.equal(feed(),true)
}
{
  const {repeat,step,task}=fixture(1)
  repeat(1,.15,.14);repeat(3);step(4)
  assert.match(task.prompt.feedback,/Too quick/)
  repeat(6,.32,.29);step(4)
  repeat(1,.14,.14);repeat(1,NaN,.14);repeat(1,.15,.13);step(4)
  repeat(2,0,0);step(4)
}
for(const [l,r] of [[.19,.17],[.38,.24],[.275,.29]]){
  const {feed,repeat,step}=fixture(-1,l,r,650)
  repeat(4,l*.91,r*.91);step(4)
  repeat(2,l*.61,r*.60);step(5)
  repeat(1);assert.equal(feed(),true)
}
console.log('PASS: both turn directions, distinct eye baselines, smaller eye openings, slow captures, closure and reopening. Winks, noise, head turns and invalid readings cannot finish.')
