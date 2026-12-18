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
  // Two independently drawn cues, separated by a variable centered hold.
  // A fixed left/center/blink clip must not satisfy the second cue. A movement
  // challenge cannot establish that every possible video will be rejected.
  const random=crypto.getRandomValues(new Uint8Array(3))
  const directions=[random[0],random[1]].map(value=>value>127?1:-1)
  const settle=300+random[2]*1.6
  const turn=i=>directions[i]===1?'left':'right'
  // Keep eye closure at step four. Both arrows belong to the turn exercise.
  const steps=[1,2,2,2,3,4,5]
  const titles=['Face the camera','Turn '+turn(0),'Face front and wait',
    'Turn '+turn(1),'Look forward again','Close both eyes','Open both eyes']
  const help=[
    'Look straight ahead. Keep both eyes open.',
    'Turn your head a little, then hold. Keep both eyes open.',
    'Look straight ahead. Wait for the second arrow.',
    'Follow this arrow too, even if it points the same way.',
    'Face the camera with both eyes open. Wait for the next step.',
    'Hold for 2 seconds or until you hear the chime.',
    'Look straight at the camera. Hold still to finish.'
  ]
  const limits=[
    'I couldn’t get a clear view of both eyes. Face the light and hold still with both eyes open.',
    'I missed the first turn. Follow the arrow and hold briefly.',
    'I needed a pause between turns. Face forward until the next arrow appears.',
    'I missed the second turn. Follow each arrow, even if they point the same way.',
    'I couldn’t see both eyes open again. Face the camera directly before closing your eyes.',
    'I didn’t see both eyes close together. Face the light, wait for the close prompt and hold for two seconds.',
    'I saw both eyes close. Open them fully and look straight ahead to finish next time.'
  ]
  const status=['Finding your eyes','First arrow','First turn detected','Second arrow','Both turns detected','Ready for a slow blink','Both eyes closed ✓']
  const icons=['center',turn(0),'center',turn(1),'center','closed','open']
  let step=0, first, baseline, feedback=status[0], since, lastTime=-1, hold=false
  // Keep a missed attempt visible long enough to read it after reopening.
  let closedEarly,reopening=false
  let lastMiss='', showUntil=0
  let samples=[]
  const reset=()=>{samples=[];since=undefined;hold=false}
  function holdFor(valid,time,duration){
    if(!valid){reset();return false}
    since??=time
    hold=true
    return time-since>=duration
  }
  function calibrate(s,time){
    // Copy scalars only, never retain a frame or its face vector here.
    if(samples.length && time-samples.at(-1).time<40)return
    samples.push({left:s.left,right:s.right,offset:s.offset,time})
    if(samples.length>7)samples.shift()
    if(samples.length<3 || time-samples[0].time<160)return
    const base={}
    for(const key of ['left','right','offset'])base[key]=median(samples.map(x=>x[key]))
    if(samples.slice(-3).some(x=>!openComparedTo(x,base)||Math.abs(x.offset-base.offset)>.055))return
    return base
  }
  return {
    get message(){return titles[step]},
    get prompt(){
      return {step:steps[step],cue:step,title:titles[step],help:help[step],icon:icons[step],feedback,
        turn:step===1?1:step===3?2:null,accepted:step===6,timeout:limits[step]}
    },
    missing(reason,rewind=false){
      // After a sustained interruption re-establish neutral, open eyes.
      // A valid closure may not be joined to a later, unrelated reopening.
      if(rewind&&step===6){step=4;reopening=true}
      reset()
      closedEarly=undefined
      feedback=reason
    },
    accept(s,time){
      if(step>=titles.length || !Number.isFinite(time) || time<=lastTime)return false
      lastTime=time
      if(![s.left,s.right,s.offset].every(Number.isFinite)||Math.min(s.left,s.right)<=0){
        this.missing('Move closer so both eyes are visible')
        return false
      }
      // Do not stitch together two loops of an old one-turn/slow-blink
      // clip. Ordinary short blinks do not end or advance a turn.
      if(!reopening&&step>=1&&step<=4&&center(s)&&closing(s,first).both){
        closedEarly??=time
        if(time-closedEarly>=425){
          throw Object.assign(new Error('Early eye closure'),{
            feedback:'I saw both eyes close before step 4. Follow both arrows first, then wait for the blink prompt.',
            reason:'sequence'
          })
        }
      }else closedEarly=undefined
      const centered=center(s)
      let passed=false
      if(step===0 || step===2 || step===4){
        const open=step===0 ? usable(s) : openComparedTo(s,first)
        if(!centered || !open){
          reset()
          feedback=!centered?'Look straight ahead':'Open both eyes and face the light'
          return false
        }
        feedback='Both eyes visible · Hold still'
        if(step===2){
          // Require a fresh neutral pose between turns, including repeats.
          // Measure elapsed time separately from the rolling calibration window.
          if(Math.abs(s.offset-first.offset)>.07){reset();feedback='Return to the center';return false}
          if(!holdFor(true,time,settle))return false
        }
        const reading=calibrate(s,time)
        if(!reading)return false
        if(step===0)first=reading
        else if(step===4){baseline=reading;reopening=false}
        passed=true
      }else if(step===1 || step===3){
        const delta=(s.offset-first.offset)*directions[step===1?0:1]
        const turned=delta>.115 && usable(s)
        passed=holdFor(turned,time,140)
        feedback=turned?'Good · Hold that turn':delta<-.07?'Turn the other way':delta>.115?'Keep both eyes open':'Turn a little farther'
      }else if(!centered || Math.abs(s.offset-baseline.offset)>.085){
        reset()
        feedback='Face the camera straight on'
      }else if(step===5){
        const blink=closing(s,baseline)
        const tooBrief=hold && !blink.both
        // Two distinct captures guard against a single noisy landmark reading.
        passed=holdFor(blink.both,time,75)
        if(tooBrief || (!blink.both && blink.partial)){
          lastMiss=tooBrief?'Too quick · Hold for two seconds':
            blink.one?'I saw one eye close · Try both together':'I saw a partial blink · Close both eyes fully'
          showUntil=time+3000
        }
        feedback=blink.both?'Hold both eyes closed':time<showUntil?lastMiss:'Both eyes still look open'
      }else{
        passed=holdFor(openComparedTo(s,baseline),time,140)
        feedback='Both eyes closed ✓'
      }
      if(!passed)return false
      step++
      reset()
      feedback=status[step]
      return step===titles.length
    }
  }
}
