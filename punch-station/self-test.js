// On-device one-to-one checks. No roster, identity lookup or punch endpoint.
import {geometry,movement} from './face-motion.js'
import {inspectQuality,freshFrame} from './face-quality.js'
import {locateFace,detectionFloor,continuity,distanceTo} from './face-tracking.js'
let init
const problem=(feedback,reason='unavailable')=>{throw Object.assign(new Error('Incomplete camera test'),{feedback,reason})}
async function load(){
  if(!window.faceapi){
    await new Promise((yes,no)=>{
      const script=document.createElement('script')
      script.onload=yes
      script.onerror=no
      script.src='/punch-station/vision/vision.js'
      document.head.append(script)
    })
  }
  const {nets,tf}=window.faceapi
  // Load only same-origin assets, including the CPU accelerator on older tablets.
  const probe=document.createElement('canvas')
  let accelerated=false
  try{
    const gl=probe.getContext('webgl2')||probe.getContext('webgl')
    if(gl){
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      accelerated=await tf.setBackend('webgl')
    }
  }catch{accelerated=false}
  if(!accelerated && typeof WebAssembly!=='undefined' && tf.setWasmPaths){
    try{
      tf.setWasmPaths('/punch-station/vision/')
      // Disable worker selection explicitly. A thread count of one can still
      // start a blob worker, which the station intentionally does not allow.
      tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT',false)
      tf.setThreadsCount(1)
      accelerated=await tf.setBackend('wasm')
    }catch{ /* Use the existing JS backend if this iPad cannot run WASM. */ }
  }
  if(!accelerated && !await tf.setBackend('cpu'))throw new Error('Missing local backend')
  await tf.ready()
  for(const net of [nets.tinyFaceDetector,nets.faceLandmark68Net,nets.faceRecognitionNet]){
    if(!net.isLoaded)await net.loadFromUri('/punch-station/vision')
  }
}
export function ready(){
  if(!init)init=load().catch(()=>{init=null;problem('Face checks could not load. Check Wi-Fi, then reopen the Punch Station in Safari.')})
  return init
}
// Check all model downloads and the current graphics backend without using the camera.
export async function testPattern(){
  await ready()
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=160
  const ctx=canvas.getContext('2d'), lib=window.faceapi
  ctx.fillStyle='#744be1'
  ctx.fillRect(0,0,160,160)
  ctx.fillStyle='#aaff66'
  ctx.fillRect(10,20,120,55)
  let sample
  try{
    const boxes=await lib.detectAllFaces(canvas,new lib.TinyFaceDetectorOptions({inputSize:416,scoreThreshold:.38}))
    const marks=await lib.detectFaceLandmarks(canvas)
    sample=await lib.computeFaceDescriptor(canvas)
    if(boxes.length || !Object.values(geometry(marks)).every(Number.isFinite)|| distanceTo(lib,sample,sample)!==0)
      problem('This device could not finish the software check. Try updating Safari and reopening the link.')
  }finally{sample?.fill(0);canvas.width=0}
}
// Yield between the expensive inference stages on unaccelerated tablets.
// This lets video, Cancel and the visible prompt update between computations.
async function measure(canvas,validate,metrics={},guard=true){
  const lib=window.faceapi
  const cpu=lib.tf.getBackend()==='cpu'
  const detected=await locateFace(lib,canvas,validate,guard)
  if(detected.length>1)problem('More than one face appeared. Move to a private space and retry alone.')
  const quality=inspectQuality(canvas,detected[0]?.box)
  Object.assign(metrics,{detected:!!detected.length,confidence:detected[0]?.score??null,light:quality.light,sharpness:quality.sharpness})
  if(!detected.length)return quality.issue?quality:{reason:'Hold still inside the guide · Face the light',issue:'focus'}
  const detection=detected[0], {x,y,width,height}=detection.box
  if(![x,y,width,height,detection.score].every(Number.isFinite)||width<=0||height<=0)
    return {reason:'Look straight ahead',issue:'focus'}
  if(width<.22*Math.min(canvas.width,canvas.height))return {reason:'Move a little closer',issue:'near'}
  const clipped=x<0||y<0||x+width>canvas.width||y+height>canvas.height
  if(x<-.06*width||y<-.06*height||x+width*.94>canvas.width||y+height*.94>canvas.height)return {reason:'Move back a little · Keep your whole face in view',issue:'far'}
  if(Math.abs((x+width/2)/canvas.width-.5)>.27||Math.abs((y+height/2)/canvas.height-.5)>.27)
    return {reason:'Center your face inside the guide',issue:'center'}
  if(quality.issue)return quality
  if(detection.score<detectionFloor)return {reason:'Hold still · Look toward the camera',issue:'focus'}
  if(cpu){
    await new Promise(resolve=>requestAnimationFrame(resolve))
    validate()
  }
  const [portrait]=await lib.extractFaces(canvas,detected)
  let aligned
  try{
    const marks=await lib.detectFaceLandmarks(portrait)
    validate()
    const pose=geometry(marks)
    if(!Object.values(pose).every(Number.isFinite)||Math.min(pose.left,pose.right)<=0)
      return {reason:'Keep both eyes visible in the frame'}
    Object.assign(metrics,pose)
    // Detector boxes can include a little background outside the frame.
    // Align relative to the actual clipped crop used by extractFaces.
    let bounds=detection
    if(clipped){
      const points=[...marks.getLeftEye(),...marks.getRightEye(),...marks.getNose(),...marks.getMouth()]
      if(!points.every(p=>p.x>=0&&p.y>=0&&p.x<portrait.width&&p.y<portrait.height))
        return {reason:'Keep your whole face visible',issue:'far'}
      bounds=detection.box.floor().clipAtImageBorders(canvas.width,canvas.height)
    }
    const rect=marks.align(bounds,{useDlibAlignment:true})
    aligned=(await lib.extractFaces(canvas,[rect]))[0]
    const vector=await lib.computeFaceDescriptor(aligned)
    return {...pose,vector}
  }finally{
    portrait.width=0
    if(aligned)aligned.width=0
  }
}

// Select an actual central observation, never an average of unrelated
// identities or a larger list of allowed matches. The encrypted shape stays
// one 128-value vector. Only clear neutral poses may enter this shortlist.
export function representative(lib,samples){
  if(samples.length!==3)problem('Keep your face centered to finish the scan.','visibility')
  let best,minimum=Infinity
  for(const item of samples){
    let sum=0
    for(const other of samples){
      const gap=distanceTo(lib,item,other)
      if(gap>=.47)problem('The three views did not match. Face the light and retry.','identity')
      sum+=gap
    }
    if(sum<minimum){best=item;minimum=sum}
  }
  return best.slice()
}

export async function verify(video,signal,reference,onPrompt){
  const buffer=document.createElement('canvas')
  const context=buffer.getContext('2d',{willReadFrequently:true})
  const feed=video.srcObject
  const track=feed?.getVideoTracks()[0]
  let witness,previous,metrics,previousAt,delayed=0,fps=0,guardAt=-Infinity,reacquiring=false
  let task=movement()
  const tracker=continuity()
  const samples=[]
  const wipe=()=>{for(const value of samples)value.fill(0);samples.length=0}
  const mismatch=()=>problem('I couldn’t confirm the same face at step '+task.prompt.step+'. Look straight ahead in even light and try again.','identity')
  const expired=reason=>problem('No steady view for several seconds. '+reason+'. Try again.','visibility')
  function emit(options={}){
    const prompt={...task.prompt,...options}
    if(metrics){
      metrics.ms=performance.now()-previousAt
      metrics.reason=prompt.feedback
      prompt.metrics=metrics
    }
    onPrompt(prompt)
  }
  function pause(time,reason,issue){
    reacquiring=true
    const state=tracker.miss(time,issue==='identity')
    if(state==='mismatch')mismatch()
    if(state==='expired')expired(reason)
    task.missing(reason,state==='coach'||issue==='identity')
    emit({issue,paused:true,silent:state==='pause'})
  }
  const discard=()=>{wipe();witness?.fill(0);buffer.width=0}
  signal.addEventListener('abort',discard,{once:true})
  const validate=()=>{
    if(signal.aborted)throw signal.reason||new DOMException('Cancelled','AbortError')
    if(document.hidden||track?.readyState!=='live'||video.srcObject!==feed)
      problem('The camera was interrupted. Reopen the test and allow the front camera.')
    if(track.muted||video.paused)problem('The camera paused. Close other camera apps and try again.')
  }
  try{
    validate()
    emit()
    while(!signal.aborted){
      const next=await freshFrame(video,signal,previous)
      validate()
      if(!next)problem('Video paused. The camera stopped delivering new frames. Restart the check.','frozen')
      previous=next
      const scale=Math.min(1,640/Math.max(video.videoWidth,video.videoHeight))
      const w=Math.round(video.videoWidth*scale),h=Math.round(video.videoHeight*scale)
      if(buffer.width!==w)buffer.width=w
      if(buffer.height!==h)buffer.height=h
      const capturedAt=performance.now()
      if(previousAt!=null){
        const rate=1000/Math.max(1,capturedAt-previousAt)
        fps=fps?fps*.75+rate*.25:rate
      }
      previousAt=capturedAt
      metrics={detected:false,confidence:null,left:null,right:null,offset:null,light:null,sharpness:null,
        fps,ms:0,backend:window.faceapi.tf.getBackend(),reason:''}
      const guard=!witness||reacquiring||task.prompt.accepted||capturedAt-guardAt>=1100
      if(guard)guardAt=capturedAt
      context.drawImage(video,0,0,w,h)
      let reading
      try{
        try{
          reading=await measure(buffer,validate,metrics,guard)
        }catch(error){
          validate()
          if(error?.feedback)throw error
          problem('The face model stopped processing frames. Reopen the page and try again.','model')
        }
        validate()
        if(performance.now()-capturedAt>2400){
          // Shader compilation may stall just the first frame. Discard the
          // old image and require a fresh match instead of freezing on it.
          if(++delayed>1)problem('Face analysis is too slow. Close other apps and retry.','slow')
          pause(capturedAt,'Camera is catching up · Please hold still','slow')
          continue
        }
        delayed=0
        if(reading.reason){
          pause(capturedAt,reading.reason,reading.issue||'visibility')
          continue
        }
        const vector=reading.vector
        const gap=Math.max(distanceTo(window.faceapi,vector,reference||vector),
          witness?distanceTo(window.faceapi,vector,witness):0)
        // No weak reading earns gesture credit or replaces the first anchor.
        if(gap>=.60)mismatch()
        if(gap>=.47){
          pause(capturedAt,'Look straight at the camera to check your face again','identity')
          continue
        }
        const state=tracker.found(capturedAt)
        if(state==='expired')expired('Center your face in the guide')
        if(state==='mismatch')mismatch()
        if(state==='pause'){
          emit({paused:true,silent:true,feedback:'Checking the same face again'})
          continue
        }
        reacquiring=false
        if(state==='restart'){task=movement();wipe()}
        if(state==='recalibrate')task.missing('Hold still',true)
        if(!witness&&Math.abs(reading.offset)<.09&&Math.min(reading.left,reading.right)>.14)
          witness=vector.slice()
        const from=task.prompt.cue
        const done=task.accept(reading,capturedAt)
        if(!reference && (from===0||from===2)&&task.prompt.cue===from+1)samples.push(vector.slice())
        if(done){
          if(!witness||!guard)problem('The check was incomplete. Please restart.')
          if(reference)return vector.slice()
          return representative(window.faceapi,[...samples,vector])
        }
        emit({observed:!!witness,restarted:state==='restart'})
      }finally{
        reading?.vector?.fill(0)
        if(buffer.width)context.clearRect(0,0,w,h)
      }
    }
    validate()
  }finally{
    signal.removeEventListener('abort',discard)
    discard()
  }
}
