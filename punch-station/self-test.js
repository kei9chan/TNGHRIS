// On-device one-to-one checks. No roster, identity lookup or punch endpoint.
import {geometry,movement} from './face-motion.js'
import {exposure,freshFrame} from './face-quality.js'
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
    if(boxes.length || !Object.values(geometry(marks)).every(Number.isFinite)|| !matches(sample,sample))
      problem('This device could not finish the software check. Try updating Safari and reopening the link.')
  }finally{sample?.fill(0);canvas.width=0}
}
function matches(x,y){
  if(!x||!y||x.length!==128||y.length!==128||!x.every(Number.isFinite)||!y.every(Number.isFinite)||!x.some(Boolean)||!y.some(Boolean))return false
  return window.faceapi.euclideanDistance(x,y)<0.47
}
// Yield between the expensive inference stages on unaccelerated tablets.
// This lets video, Cancel and the visible prompt update between computations.
async function measure(canvas,validate){
  const lib=window.faceapi
  const cpu=lib.tf.getBackend()==='cpu'
  const detected=await lib.detectAllFaces(canvas,new lib.TinyFaceDetectorOptions({scoreThreshold:.38,inputSize:416}))
  if(detected.length>1)problem('More than one face appeared. Move to a private space and retry alone.')
  if(!detected.length)return exposure(canvas)||{reason:'No face in view · Face the light'}
  const detection=detected[0], {x,y,width,height}=detection.box
  if(width<.22*Math.min(canvas.width,canvas.height))return {reason:'Move a little closer'}
  if(x<0||y<0||x+width>canvas.width||y+height>canvas.height)return {reason:'Move back so your whole face is visible'}
  if(Math.abs((x+width/2)/canvas.width-.5)>.22||Math.abs((y+height/2)/canvas.height-.5)>.24)
    return {reason:'Move into the center of the camera'}
  const issue=exposure(canvas,detection.box)
  if(issue)return issue
  if(detection.score<.62)return {reason:'Face the light so your eyes are clear'}
  if(cpu){
    await new Promise(resolve=>requestAnimationFrame(resolve))
    validate()
  }
  const [portrait]=await lib.extractFaces(canvas,detected)
  let aligned
  try{
    const marks=await lib.detectFaceLandmarks(portrait)
    const pose=geometry(marks)
    if(!Object.values(pose).every(Number.isFinite)||Math.min(pose.left,pose.right)<=0)
      return {reason:'Keep both eyes visible in the frame'}
    const rect=marks.align(detection,{useDlibAlignment:true})
    aligned=(await lib.extractFaces(canvas,[rect]))[0]
    const vector=await lib.computeFaceDescriptor(aligned)
    return {...pose,vector}
  }finally{
    portrait.width=0
    if(aligned)aligned.width=0
  }
}

export async function verify(video,signal,reference,onPrompt){
  const buffer=document.createElement('canvas')
  const context=buffer.getContext('2d',{willReadFrequently:true})
  const feed=video.srcObject
  const track=feed?.getVideoTracks()[0]
  let witness, previous, sampleTime
  const task=movement()
  const discard=()=>{witness?.fill(0);buffer.width=0}
  signal.addEventListener('abort',discard,{once:true})
  const validate=()=>{
    signal.throwIfAborted()
    if(document.hidden||track?.readyState!=='live'||track.muted||video.paused||video.srcObject!==feed)
      problem('The camera was interrupted. Restart in good light.')
  }
  try{
    onPrompt(task.prompt)
    while(!signal.aborted){
      const next=await freshFrame(video,signal,previous)
      validate()
      if(!next)problem('Video paused. Restart the check.')
      previous=next
      const scale=Math.min(1,640/Math.max(video.videoWidth,video.videoHeight))
      const w=Math.round(video.videoWidth*scale), h=Math.round(video.videoHeight*scale)
      if(buffer.width!==w)buffer.width=w
      if(buffer.height!==h)buffer.height=h
      const capturedAt=performance.now()
      context.drawImage(video,0,0,buffer.width,buffer.height)
      const reading=await measure(buffer,validate)
      try{
        validate()
        context.clearRect(0,0,buffer.width,buffer.height)
        if(reading.reason){
          if(witness)problem('I lost a clear view during step '+task.prompt.step+'. '+reading.reason+'. Please retry.',reading.issue||'visibility')
          task.missing(reading.reason)
          onPrompt({...task.prompt,issue:reading.issue||'visibility'})
          continue
        }
        if(sampleTime!=null && capturedAt-sampleTime>3500)problem('Video paused. Restart the check.')
        sampleTime=capturedAt
        const vector=reading.vector
        if(!(vector instanceof Float32Array)||!matches(vector,reference||vector)||(witness&&!matches(vector,witness)))
          problem('I couldn’t confirm the same face at step '+task.prompt.step+'. Keep your whole face in view and retry in even light.')
        if(!witness && Math.abs(reading.offset)<.09)witness=vector.slice()
        if(task.accept(reading,capturedAt)){
          if(!witness)problem('The check was incomplete. Please restart.')
          return vector.slice()
        }
        onPrompt({...task.prompt,observed:!!witness})
      }finally{reading?.vector?.fill(0)}
    }
    signal.throwIfAborted()
  }finally{
    signal.removeEventListener('abort',discard)
    discard()
  }
}
