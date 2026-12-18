'use strict'
import {volunteers} from './volunteers'
import {cameraChecks} from './camera-checks.js'
const by = id => document.getElementById(id)
const video = document.querySelector('video')
const today = new Intl.DateTimeFormat('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:'Asia/Manila'})
const clock = new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',hour12:true,timeZone:'Asia/Manila'})
function refresh(){
  const now = new Date()
  const parts = clock.formatToParts(now)
  document.querySelector('time').textContent=parts.filter(p=>p.type!=='dayPeriod').map(p=>p.value).join('').trim()
  by('ampm').textContent=parts.find(p=>p.type==='dayPeriod').value
  by('today').textContent=today.format(now)
}
refresh()
setInterval(refresh,1000)

let page, trial, timeout, sessionTimer
let digits='', operation, actionDeadline=0
// Start audio inside the button gesture for iPadOS. A muted or unsupported
// device still has on-screen guidance and visual acknowledgement.
function setupChime(signal){
  let context
  try{
    const Audio=window.AudioContext || window.webkitAudioContext
    if(!Audio)return
    context=new Audio()
    signal.addEventListener('abort',()=>{context.close().catch(()=>{})},{once:true})
    context.resume().catch(()=>{})
  }catch{return}
  return (blink=false)=>{
    if(signal.aborted || context.state!=='running')return
    try{
      const tone=context.createOscillator(), volume=context.createGain()
      const start=context.currentTime
      tone.frequency.setValueAtTime(blink?750:580,start)
      if(blink)tone.frequency.setValueAtTime(990,start+.105)
      volume.gain.setValueAtTime(.001,start)
      volume.gain.exponentialRampToValueAtTime(blink ? .12 : .055,start+.012)
      volume.gain.exponentialRampToValueAtTime(.001,start+(blink ? .255 : .09))
      tone.connect(volume)
      volume.connect(context.destination)
      tone.start(start)
      tone.stop(start+.265)
    }catch{ /* The on-screen cue is always available. */ }
  }
}
function mediaOff(){
  if(operation) operation.abort()
  operation=null
  if(video.srcObject) video.srcObject.getTracks().forEach(t=>t.stop())
  video.srcObject=null
  by('camera').textContent='Camera off'
  by('camera').classList.remove('on')
}
const pilot=volunteers({show,home:clearTrial,scan:runScan})
const checks=cameraChecks({show,exit:clearTrial,scan:runScan})
export {pilot}
// A private, in-memory two-scan practice. No pairing, station APIs or attendance.
let practice=false
export function profilePractice(){
  practice=true
  by('repeatPractice').onclick=()=>newTrial(true)
  by('exit').textContent='End test'
  newTrial(true)
}
function show(id){
  mediaOff()
  clearTimeout(timeout)
  actionDeadline=0
  document.querySelector('.stage').classList.remove('scanning')
  by('scan').classList.remove('guided')
  by('testMedia').hidden=true
  for(const name of ['progress','gesture','feedback','remaining'])by(name).hidden=true
  page=id
  document.querySelectorAll('section').forEach(s=>s.hidden=s.id!==id)
  by('how').hidden=practice||id!=='welcome'
  by('exit').hidden=!trial
  by('mode').textContent=trial?.checks?'Camera checks':pilot.active?'Volunteer test':trial ? (trial.live ? 'Live self-test' : 'Walkthrough') : 'Test mode'
  window.scrollTo(0,0)
}
function clearTrial(){
  checks.clear()
  pilot.reset()
  if(trial?.template) trial.template.fill(0)
  trial=null
  clearTimeout(sessionTimer)
  by('agree').checked=false
  by('create').disabled=true
  setDigits('')
  by('detail').textContent=''
  by('headline').textContent=''
  by('again').onclick=null
  by('practiceMessage').dataset.state=''
  by('practiceMessage').textContent='Your temporary face reference has been cleared. No attendance was recorded.'
  show(practice?'practiceHome':'welcome')
}
function newTrial(live,deviceChecks=false){
  clearTrial()
  trial={live,checks:deviceChecks,template:null,clocked:false,errors:0,end:Date.now()+300000}
  sessionTimer=setTimeout(clearTrial,300000)
  if(deviceChecks)checks.start()
  else if(live) show('notice')
  else enter()
}
function active(){
  if(!trial || Date.now()>=trial.end || document.hidden){
    clearTrial()
    return false
  }
  return true
}
function outcome(title,details,label,next,ok=true){
  show('result')
  by('symbol').textContent=ok?'✓':'!'
  by('symbol').classList.toggle('problem',!ok)
  by('headline').textContent=title
  by('detail').textContent=details
  by('again').textContent=label
  by('again').onclick=next
  timeout=setTimeout(next,ok?7500:25000)
}
function cameraCapable(){
  const policy=document.permissionsPolicy||document.featurePolicy
  return isSecureContext && !!navigator.mediaDevices?.getUserMedia && policy?.allowsFeature?.('camera')!==false
}
function openGuide(){
  show('guide')
  const installed=navigator.standalone || matchMedia('(display-mode: standalone)').matches
  const api=cameraCapable()
  by('checks').replaceChildren()
  for(const [passed,description] of [[installed,installed?'Home Screen app':'Browser mode'],
    [api,api?'Camera supported':'Camera unavailable']]){
    const chip=document.createElement('span')
    chip.textContent=description
    if(passed) chip.className='good'
    by('checks').append(chip)
  }
}
function setDigits(value){
  digits=value
  ;[...by('pin').children].forEach((dot,i)=>dot.classList.toggle('set',i<digits.length))
  by('pin').setAttribute('aria-label',digits.length+' of 6 digits entered')
  by('go').disabled=digits.length!==6
}
function enter(){
  if(!active()) return
  show('code')
  by('liveNotice').hidden=!trial.live
  by('phase').textContent=(trial.live?'Self-test':'Walkthrough')+(trial.clocked?' · Clock out':' · Clock in')
  by('go').textContent=trial.live?'Verify my face':'Simulate face check'
  by('tip').textContent='Use 102480 for this test.'
  setDigits('')
}
function key(k){
  if(page!=='code'||!active())return
  if(k==='Enter')return by('go').click()
  if(k==='wipe')setDigits('')
  else if(k==='back'||k==='Backspace')setDigits(digits.slice(0,-1))
  else if(/^\d$/.test(k))setDigits((digits+k).slice(0,6))
  clearTimeout(timeout)
  timeout=setTimeout(()=>setDigits(''),20000)
}
function offer(){
  if(!active())return
  show('decision')
  const label=trial.clocked?'clock out':'clock in'
  by('reason').textContent=trial.live?'Blink confirmed · Face matched for this test':'Simulated match'
  by('question').textContent='Test '+label+'?'
  by('confirm').textContent='Confirm test '+label
  actionDeadline=Date.now()+12000
  timeout=setTimeout(enter,12000)
}
function confirmTrial(){
  if(page!=='decision'||!active()) return
  const now=Date.now()
  if(!actionDeadline || now>=actionDeadline || actionDeadline-now>12000)return enter()
  const done=trial.clocked
  const label=done?'clock-out':'clock-in'
  const message='Test '+label+' at '+clock.format(now)+'. No attendance record was created.'
  if(done){
    clearTrial()
    outcome('Trial complete',message,'Back to station',clearTrial)
  }else{
    trial.clocked=true
    outcome('Clock-in tested',message,'Try clock-out',enter)
  }
}

async function check(creating=false){
  if(!active() || operation)return
  if(trial.live && !practice && !document.body.classList.contains('station-only'))return clearTrial()
  if(creating && (page!=='notice'||!by('agree').checked||!trial.live))return
  if(!creating && (page!==(practice?'result':'code')||(trial.live&&!trial.template)))return
  if(!creating && !practice && digits!=='102480'){
    setDigits('')
    by('tip').textContent='Try again with code 102480.'
    return
  }
  setDigits('')
  return runScan({creating,practiceScan:practice,live:trial.live,reference:trial.template,present:active,
    failed:message=>{
      if(practice){
        clearTrial()
        by('practiceMessage').dataset.state='failure'
        by('practiceMessage').textContent=message+' The test has been cleared.'
        return
      }
      if(++trial.errors>=2){
        clearTrial()
        outcome('Trial stopped',message+' The test has been cleared. Use the regular clock for attendance.','Back to station',clearTrial,false)
      }else{
        outcome('Check paused',message,'Try again',creating?()=>show('notice'):enter,false)
      }
    },
    passed:captured=>{
      trial.errors=0
      if(creating){
        trial.template=captured.slice()
        if(practice){
          outcome('First scan complete','Look at the camera again to compare your face with the temporary reference. This test does not enroll you.','Verify my face',()=>check())
          clearTimeout(timeout)
          return
        }
        outcome('Reference ready','Blink confirmed. Enter the trial ID to test a fresh face match. Your reference clears when you finish or leave.','Enter trial ID',enter)
      }else if(practice){
        clearTrial()
        by('practiceMessage').dataset.state='success'
        by('practiceMessage').textContent='Face matched. Both scans are cleared. To enroll, finish registration with HR on the paired iPad.'
      }else offer()
    }
  })
}

// Size the oval to the displayed camera image, including letterboxed feeds.
function frameGuide(signal){
  const monitor=by('monitor'),guide=by('faceGuide')
  const size=()=>{
    const w=video.videoWidth,h=video.videoHeight
    if(!w||!h)return
    const unit=Math.min(monitor.clientWidth/w,monitor.clientHeight/h)*Math.min(w,h)
    guide.style.width=Math.round(unit*.64)+'px'
    guide.style.height=Math.round(unit*.84)+'px'
  }
  const observer=window.ResizeObserver&&new ResizeObserver(size)
  observer?.observe(monitor)
  video.addEventListener('resize',size)
  window.addEventListener('resize',size)
  size()
  signal.addEventListener('abort',()=>{
    observer?.disconnect()
    window.removeEventListener('resize',size)
    video.removeEventListener('resize',size)
    guide.removeAttribute('style')
  },{once:true})
}
const recovery={
  dim:'Face a light',glare:'Move into shade',far:'Move back a little',
  near:'Move closer',center:'Center your face',identity:'Face forward',
  slow:'One moment',blur:'Hold still',focus:'Finding your face',visibility:'Face the camera'
}

async function runScan({creating,practiceScan=false,live,reference,present,passed,failed,deviceCase}){
  if(operation || !present() || (live&&!(practice && practiceScan)&&!document.body.classList.contains('station-only')))return
  if(live&&!creating&&!(reference instanceof Float32Array))return failed('Ask HR to check this test profile.')
  show('scan')
  const attempt=new AbortController()
  const current=()=>operation===attempt && !attempt.signal.aborted
  operation=attempt
  const ask=s=>{if(current()&&by('ask').textContent!==s)by('ask').textContent=s}
  video.hidden=!live
  by('fake').hidden=live
  if(!live){
    by('stage').textContent='Simulation'
    ask('Checking the screen')
    by('explain').textContent='This walkthrough skips the camera.'
    timeout=setTimeout(offer,2200)
    return
  }
  document.querySelector('.stage').classList.add('scanning')
  by('scan').classList.add('guided')
  by('cuePanel').dataset.state=''
  by('faceGuide').dataset.state=''
  by('gesture').dataset.icon='center'
  by('feedback').textContent=''
  by('remaining').textContent=''
  const media=by('testMedia')
  if(deviceCase==='photo'||deviceCase==='video'){
    media.textContent=deviceCase==='photo'?'Keep only the photo in view':'Keep only the video in view'
    media.hidden=false
  }
  const ring=setupChime(attempt.signal)
  const stage=creating?'Set up face check':'Check my face'
  by('stage').textContent=stage
  by('explain').textContent='Keep your face centered. Follow each prompt slowly.'
  ask('Allow the front camera')
  const fail=(message,reason)=>{
    if(!current()||!present())return
    by('cuePanel').dataset.state=by('faceGuide').dataset.state='failure'
    failed(message,reason)
  }
  let limitMessage='The front camera did not start. Check Safari camera access and try again.'
  timeout=setTimeout(()=>fail(limitMessage),45000)
  let captured
  try{
    if(!cameraCapable())return fail('Open Punch Station directly in Safari on your iPad. Check that the browser allows the camera.')
    const feed=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{exact:'user'},width:{ideal:640},height:{ideal:480}}})
    if(!current()||!present()){
      feed.getTracks().forEach(t=>t.stop())
      return
    }
    const track=feed.getVideoTracks()[0]
    video.srcObject=feed
    const facing=track?.getSettings?.().facingMode
    if(!track||(facing&&facing!=='user'))return fail('This trial needs the front camera.')
    track.onended=()=>fail('The camera disconnected.')
    by('camera').textContent='Camera on'
    by('camera').classList.add('on')
    limitMessage='The camera preview did not start. Close other camera apps and retry.'
    const loading=import('./self-test.js').then(async engine=>{await engine.ready();return engine}).catch(error=>({error}))
    await video.play()
    if(!current())return
    frameGuide(attempt.signal)
    limitMessage='The camera software took too long to load. Check Wi-Fi and try again.'
    ask('Preparing face check')
    by('explain').textContent='The first check loads the model over Wi-Fi. Your face stays on this device.'
    const engine=await loading
    if(engine.error)throw engine.error
    if(!current()||!present())return
    // Permission and initial model download have their own bounded wait.
    clearTimeout(timeout)
    const started=performance.now()
    let previousCue,announced=0,lastReading=0,firstReading,readingIssue,tooDarkSince
    limitMessage='The front camera did not provide a clear view in time. Please retry.'
    // A stopped camera, permission problem or missing face proves nothing
    // about a replay. Only a fresh, matched view held through a movement
    // deadline can be reported as an incomplete challenge on this iPad.
    const elapsed=()=>fail(limitMessage,readingIssue||(
      lastReading-firstReading>=8000 && performance.now()-lastReading<3500?'challenge':'unavailable'))
    timeout=setTimeout(elapsed,45000)
    const updateClock=()=>{
      const seconds=Math.max(0,Math.ceil((45000-(performance.now()-started))/1000))
      by('remaining').textContent=seconds+'s left'
      by('remaining').classList.toggle('ending',seconds<=10)
    }
    updateClock()
    const countdown=setInterval(updateClock,1000)
    attempt.signal.addEventListener('abort',()=>clearInterval(countdown),{once:true})
    for(const name of ['progress','gesture','feedback','remaining'])by(name).hidden=false
    let latest=started
    const liveCheck=setInterval(()=>{
      if(performance.now()-latest>8500)fail('Face analysis stopped responding. Reopen the page and try again.','model')
    },1000)
    attempt.signal.addEventListener('abort',()=>clearInterval(liveCheck),{once:true})
    const guide=prompt=>{
      if(!current())return
      latest=performance.now()
      readingIssue=prompt.issue
      if(prompt.paused||prompt.restarted){
        firstReading=undefined
        lastReading=0
        limitMessage=prompt.paused?prompt.feedback+'. Please retry.':prompt.timeout
      }
      if(prompt.silent)return
      if(deviceCase==='dim'&&readingIssue==='dim'){
        tooDarkSince??=performance.now()
        if(performance.now()-tooDarkSince>=1200)return fail(prompt.feedback,'dim')
      }else tooDarkSince=undefined
      if(prompt.observed&&prompt.step>=2){
        lastReading=performance.now()
        firstReading??=lastReading
      }
      limitMessage=prompt.issue?prompt.feedback+'. Please retry.':prompt.timeout
      const cue=prompt.cue+'-'+(prompt.issue||'')
      if(prompt.restarted)announced=0
      if(!prompt.accepted&&announced===6)announced=4
      by('faceGuide').dataset.state=prompt.issue?'quality':prompt.observed?'success':'normal'
      if(cue!==previousCue||prompt.restarted){
        by('stage').textContent='Step '+prompt.step+' of 5'+(prompt.turn?' · Arrow '+prompt.turn+' of 2':' · '+stage)
        for(const [i,bar] of Array.from(by('progress').children).entries()){
          bar.className=i+1<prompt.step?'done':i+1===prompt.step?'current':''
        }
        ask(recovery[prompt.issue]||prompt.title)
        by('explain').textContent=!media.hidden?'Stay out of view. Let the timer finish.':
          prompt.paused?'Hold still. The check will continue automatically.':prompt.help
        by('gesture').dataset.icon=prompt.paused?'center':prompt.icon
        if(!prompt.paused&&prompt.cue>announced){
          if(prompt.accepted||prompt.cue<=4)ring?.(prompt.accepted)
          announced=prompt.cue
        }
        previousCue=cue
      }
      const feedback=by('feedback')
      const hint=prompt.restarted?'Face found · Follow the new arrows':prompt.feedback
      if(feedback.textContent!==hint)feedback.textContent=hint
      by('cuePanel').dataset.state=feedback.dataset.state=prompt.issue?'quality':prompt.accepted?'success':'normal'
    }
    captured=await engine.verify(video,attempt.signal,reference,guide)
    if(!current()||!present())return
    if(performance.now()-started>=45000)return fail(limitMessage,'unavailable')
    if(!(captured instanceof Float32Array)||captured.length!==128)return fail('Please try again with even lighting.')
    passed(captured)
  }catch(err){
    if(!current())return
    const errors={
      NotAllowedError:'Camera permission was denied. Allow camera access for this page in Safari.',
      OverconstrainedError:'The front camera could not be selected.',
      NotFoundError:'This device has no available front camera.',
      NotReadableError:'Close other apps using the camera and try again.',
    }
    fail(err.feedback || errors[err.name] || 'Could not start the face check. Check your connection and try again in Safari.',err.reason)
  }finally{captured?.fill(0)}
}

by('demo').onclick=()=>newTrial(false)
by('checkDevice').onclick=()=>{
  if(page==='welcome'&&document.body.classList.contains('station-only')&&!document.hidden)newTrial(true,true)
}
export const beginLive=()=>newTrial(true)
export { openGuide, clearTrial, show }
by('diagnostic').onclick=async()=>{
  const button=by('diagnostic'), message=by('diagnosis')
  button.disabled=true
  message.textContent='Checking the software using a test pattern…'
  try{
    const engine=await import('./self-test.js')
    await engine.testPattern()
    message.textContent='All three checks passed. The camera stayed off during this check. Test your own face separately.'
    button.textContent='Check again'
  }catch(err){
    message.textContent=err.feedback || 'The test pattern failed. Reopen this link in Safari and check the software again.'
  }finally{button.disabled=false}
}
by('closeGuide').onclick=by('exit').onclick=clearTrial
by('agree').onchange=()=>by('create').disabled=!by('agree').checked
by('create').onclick=()=>check(true)
by('go').onclick=()=>check()
by('cancel').onclick=()=>practice || pilot.active || trial?.checks || (trial?.live && !trial.template) ? clearTrial() : enter()
by('confirm').onclick=confirmTrial
by('decline').onclick=enter
document.querySelector('.keys').onclick=e=>{
  const button=e.target.closest('button')
  if(button)key(button.id||button.textContent)
}
window.addEventListener('keydown',e=>{
  if(page!=='code'||e.ctrlKey||e.metaKey||e.altKey||e.repeat)return
  if(/^\d$/.test(e.key)||e.key==='Backspace'||(e.key==='Enter'&&e.target===document.body)){
    e.preventDefault()
    key(e.key)
  }
})
window.addEventListener('pagehide',clearTrial)
window.addEventListener('pageshow',e=>{if(e.persisted)clearTrial()})
document.addEventListener('visibilitychange',()=>{if(document.hidden&&page!=='guide')clearTrial()})
clearTrial()
