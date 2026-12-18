// One-to-one owner self-test. No names, roster, server validation, or punch endpoint.
let init
const problem=feedback=>{throw Object.assign(new Error('Incomplete camera test'),{feedback})}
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
  // Don't auto-select an unbundled WASM backend when WebGL is disabled.
  const probe=document.createElement('canvas')
  let accelerated=false
  try{
    const gl=probe.getContext('webgl2')||probe.getContext('webgl')
    if(gl){
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      accelerated=await tf.setBackend('webgl')
    }
  }catch{accelerated=false}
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
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
function blinkRatio(eye){
  return (distance(eye[1],eye[5])+distance(eye[2],eye[4]))/(2*distance(eye[0],eye[3]))
}
function geometry(points){
  const l=points.getLeftEye(), r=points.getRightEye()
  const nose=points.getNose()[3]
  const a=l[0], b=r[3]
  const offset=((nose.x-a.x)*(b.x-a.x)+(nose.y-a.y)*(b.y-a.y))/distance(a,b)**2-.5
  return {offset,openness:Math.max(blinkRatio(l),blinkRatio(r))}
}
function matches(x,y){
  if(!x||!y||x.length!==128||y.length!==128||!x.some(Boolean)||!y.some(Boolean))return false
  return window.faceapi.euclideanDistance(x,y)<0.47
}
async function measure(canvas){
  const lib=window.faceapi
  const detected=await lib.detectAllFaces(canvas,new lib.TinyFaceDetectorOptions({scoreThreshold:.38,inputSize:416}))
  if(detected.length>1)problem('More than one face appeared. Move to a private space and retry alone.')
  if(!detected.length)return null
  const detection=detected[0], {x,y,width,height}=detection.box
  if(detection.score<.62||width<.22*Math.min(canvas.width,canvas.height)||
    x<0||y<0||x+width>canvas.width||y+height>canvas.height||
    Math.abs((x+width/2)/canvas.width-.5)>.22||
    Math.abs((y+height/2)/canvas.height-.5)>.24)return null
  const [portrait]=await lib.extractFaces(canvas,detected)
  let aligned
  try{
    const marks=await lib.detectFaceLandmarks(portrait)
    const {offset,openness}=geometry(marks)
    if(!Number.isFinite(offset)||!Number.isFinite(openness))return null
    const rect=marks.align(detection,{useDlibAlignment:true})
    aligned=(await lib.extractFaces(canvas,[rect]))[0]
    const vector=await lib.computeFaceDescriptor(aligned)
    return {offset,openness,vector}
  }finally{
    portrait.width=0
    if(aligned)aligned.width=0
  }
}

// User-relative left appears on the right of the unmirrored camera frame.
// Two centered observations, a random turn, a return and a slow blink.
// A movement prompt does not establish resistance to video replay.
export function movement(){
  const sign=crypto.getRandomValues(new Uint8Array(1))[0]>127 ? 1:-1
  const messages=['Face the camera','Turn slightly '+(sign>0?'to your left':'to your right'),'Look forward again','Close both eyes slowly','Open your eyes']
  let position=0, since, anchor, rest
  return {
    get message(){return messages[position]},
    accept({offset,openness},time){
      const open=openness>.205
      const front=Math.abs(offset)<.09
      const valid=[front&&open, (offset-anchor)*sign>.115&&open, front&&open,
        front&&openness<Math.min(.18,rest*.69),front&&open]
      if(!valid[position]){since=undefined;return false}
      if(position===0 && since==null){anchor=offset;rest=openness}
      since??=time
      if(position!==3 && time-since<140)return false
      since=undefined
      return ++position===messages.length
    }
  }
}

export async function verify(video,signal,reference,onPrompt){
  const buffer=document.createElement('canvas')
  const context=buffer.getContext('2d',{willReadFrequently:true})
  const feed=video.srcObject
  const track=feed?.getVideoTracks()[0]
  let witness, previous=-1, sampleTime
  const task=movement()
  const discard=()=>{witness?.fill(0);buffer.width=0}
  signal.addEventListener('abort',discard,{once:true})
  const validate=()=>{
    signal.throwIfAborted()
    if(document.hidden||track?.readyState!=='live'||track.muted||video.paused||video.srcObject!==feed)
      problem('The camera was interrupted. Restart in good light.')
  }
  try{
    onPrompt(task.message)
    while(!signal.aborted){
      await new Promise(resolve=>window.requestAnimationFrame(resolve))
      validate()
      if(video.readyState<2||video.currentTime<=previous)continue
      previous=video.currentTime
      const scale=Math.min(1,640/Math.max(video.videoWidth,video.videoHeight))
      buffer.width=Math.round(video.videoWidth*scale)
      buffer.height=Math.round(video.videoHeight*scale)
      context.drawImage(video,0,0,buffer.width,buffer.height)
      const reading=await measure(buffer)
      try{
        validate()
        context.clearRect(0,0,buffer.width,buffer.height)
        const now=performance.now()
        if(!reading){
          if(witness)problem('Your face left the frame. Please restart the check.')
          onPrompt('Center your face in good light')
          continue
        }
        if(sampleTime!=null && now-sampleTime>3500)problem('Video paused. Restart the check.')
        sampleTime=now
        const vector=reading.vector
        if(!(vector instanceof Float32Array)||!matches(vector,reference||vector)||(witness&&!matches(vector,witness)))
          problem('The match was unclear. Please retry with even lighting.')
        if(!witness && Math.abs(reading.offset)<.09 && reading.openness>.205)witness=vector.slice()
        if(task.accept(reading,now)){
          if(!witness)problem('The check was incomplete. Please restart.')
          return vector.slice()
        }
        onPrompt(task.message)
      }finally{reading?.vector.fill(0)}
    }
    signal.throwIfAborted()
  }finally{
    signal.removeEventListener('abort',discard)
    discard()
  }
}
