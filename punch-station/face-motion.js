// All measurements belong to a single attempt and stay on the device.
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
function eyeRatio(eye){
  return (distance(eye[1],eye[5])+distance(eye[2],eye[4]))/(2*distance(eye[0],eye[3]))
}
export function geometry(points){
  const l=points.getLeftEye(), r=points.getRightEye()
  const nose=points.getNose()[3]
  const a=l[0], b=r[3]
  const offset=((nose.x-a.x)*(b.x-a.x)+(nose.y-a.y)*(b.y-a.y))/distance(a,b)**2-.5
  return {offset,left:eyeRatio(l),right:eyeRatio(r)}
}

const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)]
const center=({offset})=>Math.abs(offset)<.09
const usable=({left,right})=>Math.min(left,right)>.14 && Math.max(left,right)<.6
const openComparedTo=(s,base)=>usable(s) && s.left>=base.left*.84 && s.right>=base.right*.84

// A single universal eyelid gap misses people whose closed-eye landmarks remain
// relatively far apart. Require a clear drop from EACH eye's own open reading.
function closing(sample,base){
  const a=sample.left/base.left, b=sample.right/base.right
  const left=a<=.78 && base.left-sample.left>=.04
  const right=b<=.78 && base.right-sample.right>=.04
  return {
    both:left && right && (a+b)/2<=.74,
    one:left!==right,
    partial:Math.min(a,b)<.84
  }
}

export function movement(){
  // Never reveal the second target until the first turn and a fresh,
  // randomly timed return to neutral have been verified.
  const random=crypto.getRandomValues(new Uint8Array(3))
  const directions=[random[0],random[1]].map(value=>value>127?1:-1)
  const settle=300+random[2]*1.6
  const turn=i=>directions[i]===1?'left':'right'
  const titles=['Face the camera','Turn '+turn(0),'Face front and wait',
    'Turn '+turn(1),'Look forward again','Blink slowly','Open both eyes']
  const help=[
    'Look straight at the camera with both eyes open.',
    'Turn your head slightly toward the arrow.',
    'Look straight ahead until the next arrow appears.',
    'Follow this arrow, even if it points the same way.',
    'Look at the camera and blink once.',
    'Reopen at the double chime or after a slow blink.',
    'Keep looking at the camera to finish.'
  ]
  const limits=[
    'I couldn’t see both eyes clearly. Face a light and look straight ahead.',
    'I missed the first turn. Turn your head slightly toward the arrow.',
    'I missed the return to center. Face forward until the next arrow.',
    'I missed the second turn. Wait for the next arrow before turning.',
    'Return to center after the second arrow.',
    'I couldn’t confirm a blink. Face the light and close both eyes together at the last step.',
    'I saw the blink. Open both eyes and face the camera to finish.'
  ]
  const icons=['center',turn(0),'center',turn(1),'center','closed','open']
  const status=['Finding your face','Follow the arrow','First turn complete','Follow the next arrow',
    'Second turn complete','Close both eyes together','Blink detected ✓']
  let step=0,first,baseline,feedback=status[0],lastTime=-1,closedEarly
  let mustReopen=false,previous,held=0,samples=[],blinkAt,reminder='',until=0
  const reset=()=>{previous=undefined;held=0;samples=[];blinkAt=undefined}
  function advance(){
    step++;reset();feedback=status[step]
    return step===titles.length
  }
  function hold(time,ms){
    if(previous!=null)held+=time-previous
    previous=time
    return held>=ms
  }
  function calibrate(s,time){
    if(samples.length&&time-samples.at(-1).time<40)return
    samples.push({left:s.left,right:s.right,offset:s.offset,time})
    if(samples.length>7)samples.shift()
    if(samples.length<3||time-samples[0].time<160)return
    const base={}
    for(const key of ['left','right','offset'])base[key]=median(samples.map(x=>x[key]))
    if(samples.slice(-3).some(x=>!openComparedTo(x,base)||Math.abs(x.offset-base.offset)>.055))return
    return base
  }
  return {
    get message(){return titles[step]},
    get prompt(){
      return {step:Math.min(5,step+1),cue:step,title:titles[step],help:help[step],icon:icons[step],feedback,
        turn:step===1?1:step===3?2:null,accepted:step===6,timeout:limits[step]}
    },
    missing(reason,rewind=false){
      // Never join a closure and reopening across a tracking interruption.
      // Preserve only verified time on a short interruption of a head turn.
      if(step===6||step===5&&rewind){step=4;mustReopen=true}
      if(rewind||step!==1&&step!==3)reset()
      previous=undefined
      closedEarly=undefined
      feedback=reason
    },
    accept(s,time){
      if(step>=titles.length || !Number.isFinite(time) || time<=lastTime)return false
      lastTime=time
      if(![s.left,s.right,s.offset].every(Number.isFinite)||Math.min(s.left,s.right)<=0){
        this.missing('Keep both eyes visible',true)
        return false
      }
      const centered=center(s)
      // Resist stitching a one-turn/blink clip together. An ordinary blink
      // before the last turn earns no credit and needn't end the attempt.
      if(step>=1&&step<=3&&centered&&closing(s,first).both){
        closedEarly??=time
        if(time-closedEarly>=425)throw Object.assign(new Error('Early eye closure'),{
          feedback:'Keep your eyes open until you have followed both arrows.',reason:'sequence'
        })
      }else closedEarly=undefined
      if(step===0||step===2){
        if(!centered||step===2&&Math.abs(s.offset-first.offset)>.07){
          reset();feedback='Look straight ahead';return false
        }
        if(!(step===0?usable(s):openComparedTo(s,first))){
          reset();feedback='Open both eyes and face the light';return false
        }
        feedback=step===0?'Face detected · Hold still':'Stay here for the next arrow'
        // Calibrate DURING the neutral hold. The old code started another
        // three-frame calibration only after the random hold had elapsed.
        const reading=calibrate(s,time)
        if((step===2&&!hold(time,settle))||!reading)return false
        if(step===0)first=reading
        else baseline=reading
        return advance()
      }
      if(step===1||step===3){
        const delta=(s.offset-first.offset)*directions[step===1?0:1]
        if(delta<=.115||!usable(s)){
          reset()
          feedback=delta<-.07?'Turn the other way':delta>.115?'Keep both eyes open':'Turn a little farther'
          return false
        }
        feedback='Good · Hold there'
        return hold(time,140)&&advance()
      }
      // A natural blink on returning from the second target counts. Require
      // BOTH eyes to fall from independent open baselines on two fresh,
      // identity-checked frames >=75ms apart, then verify the reopening.
      if(!centered||Math.abs(s.offset-baseline.offset)>.085){
        reset();step=4;feedback='Look straight ahead';return false
      }
      if(step===6){
        if(!openComparedTo(s,baseline)){
          reset();feedback='Open both eyes';return false
        }
        feedback='Checking your face'
        return hold(time,140)&&advance()
      }
      const blink=closing(s,baseline)
      if(mustReopen&&!openComparedTo(s,baseline)){
        feedback='Open both eyes and look straight ahead';return false
      }
      if(step===4&&openComparedTo(s,baseline)){
        mustReopen=false
        // Recheck against a fresh open sample without demanding a second pose.
        baseline={...baseline,left:Math.min(s.left,baseline.left),right:Math.min(s.right,baseline.right)}
        return advance()
      }
      if(step===4)step=5
      if(blink.both){
        blinkAt??=time
        feedback='Both eyes closed'
        return time-blinkAt>=75&&advance()
      }
      if(blinkAt!=null||blink.partial){
        reminder=blinkAt!=null?'Too quick · Blink more slowly':blink.one?'I saw one eye · Close both':'Close both eyes fully'
        until=time+2000
      }
      blinkAt=undefined
      feedback=time<until?reminder:'Close both eyes together'
      return false
    }
  }
}
