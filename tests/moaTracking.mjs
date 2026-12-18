import assert from 'node:assert/strict'
import {representative} from '../punch-station/self-test.js'
import {continuity,locateFace,distanceTo} from '../punch-station/face-tracking.js'

const face=(score,x=80)=>({score,box:{x,y:80,width:120,height:140}})
async function detect(primary,alternate,expectedCalls){
  const canvas={},sizes=[]
  let checks=0
  const lib={
    TinyFaceDetectorOptions:class{constructor(options){Object.assign(this,options)}},
    detectAllFaces:async(frame,opts)=>{
      assert.equal(frame,canvas)
      assert.equal(opts.scoreThreshold,.38)
      sizes.push(opts.inputSize)
      return sizes.length===1?primary:alternate
    }
  }
  const found=await locateFace(lib,canvas,()=>{checks++})
  assert.deepEqual(sizes,[416,352,320].slice(0,expectedCalls))
  assert.equal(checks,expectedCalls)
  return found
}
assert.equal((await detect([face(.8)],[],1))[0].score,.8)
assert.equal((await detect([face(.47)],[face(.84)],2))[0].score,.84)
assert.equal((await detect([],[face(.75)],2))[0].score,.75)
assert.equal((await detect([face(.46)],[face(.43)],3))[0].score,.46)
assert.equal((await detect([face(.8),face(.48)],[],1)).length,2)
assert.equal((await detect([],[face(.93),face(.5)],2)).length,2)
assert.equal((await detect([face(.5)],[face(.85,320)],2)).length,2)
assert.equal((await detect([],[],3)).length,0)

const lib={euclideanDistance:()=>.29},ok=new Float32Array(128).fill(.1)
assert.equal(distanceTo(lib,ok,ok),.29)
for(const bad of [undefined,[],new Float32Array(128),ok.slice(1),ok.slice().fill(NaN),ok.slice().fill(Infinity)]){
  assert.equal(distanceTo(lib,ok,bad),Infinity)
  assert.equal(distanceTo(lib,bad,ok),Infinity)
}
assert.equal(distanceTo({euclideanDistance:()=>NaN},ok,ok),Infinity)
const s=continuity()
assert.equal(s.miss(0),'coach')
assert.equal(s.found(200),'count')
assert.equal(s.miss(400),'pause')
assert.equal(s.found(480),'pause')
assert.equal(s.found(550),'count')
assert.equal(s.miss(630),'pause')
assert.equal(s.miss(1000),'coach')
assert.equal(s.found(1300),'pause')
assert.equal(s.miss(1410),'coach')
assert.equal(s.found(1570),'pause')
assert.equal(s.found(1720),'count')
assert.equal(s.miss(1800),'pause')
assert.equal(s.found(4500),'pause')
assert.equal(s.found(4680),'restart')
assert.equal(s.miss(4900,true),'pause')
assert.equal(s.found(5040),'pause')
assert.equal(s.found(5200),'count')
assert.equal(s.found(8000),'recalibrate')
assert.equal(s.miss(8200),'pause')
assert.equal(s.miss(15700),'expired')
const other=continuity()
other.found(100)
other.miss(200,true)
assert.equal(other.miss(2000,true),'mismatch')
console.log('PASS: same-frame scale retry, incompatible people, corrupt vectors, pause, reacquisition, restart, stale captures and loss limits.')

const doubtful=continuity()
doubtful.found(0);doubtful.miss(100,true);doubtful.miss(190,true)
assert.equal(doubtful.found(300),'pause')
assert.equal(doubtful.found(400),'restart')
const sample=value=>new Float32Array(128).fill(value)
const compare={euclideanDistance:(a,b)=>Math.abs(a[0]-b[0])*Math.sqrt(128)}
const samples=[sample(.101),sample(.12),sample(.113)]
const selected=representative(compare,samples)
assert.deepEqual(selected,samples[2]);selected.fill(0);assert.ok(samples[2][0])
assert.throws(()=>representative(compare,[samples[0],samples[1],sample(.9)]),e=>e.reason==='identity')
assert.throws(()=>representative(compare,[samples[0],samples[1],sample(NaN)]),e=>e.reason==='identity')
console.log('PASS: one isolated ambiguity requires two fresh strict matches, repeated uncertainty restarts, and three consistent observations give one reference.')
