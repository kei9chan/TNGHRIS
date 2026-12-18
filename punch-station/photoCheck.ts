// Advisory visibility only. No landmarks, identity matching, liveness or templates.
export type PhotoCheck = 'one'|'none'|'multiple'|'unavailable'
type Detector = {
  tf:{
    setWasmPaths?:(path:string)=>void, setThreadsCount:(n:number)=>void,
    env:()=>{set:(name:string,v:boolean)=>void}, ready:()=>Promise<void>,
    setBackend:(name:string)=>Promise<boolean>
  },
  nets:{tinyFaceDetector:{isLoaded:boolean,loadFromUri:(s:string)=>Promise<void>}},
  TinyFaceDetectorOptions:new(options:{inputSize:number,scoreThreshold:number})=>unknown,
  detectAllFaces:(frame:HTMLCanvasElement,options:unknown)=>PromiseLike<unknown[]>
}
const root='/punch-station/vision'
let loading:Promise<Detector>|undefined
async function load(){
  const host=window as Window & {faceapi?:Detector}
  if(!host.faceapi){
    await new Promise<void>((resolve,reject)=>{
      const script=document.createElement('script')
      script.src=root+'/vision.js'
      script.onload=()=>resolve()
      script.onerror=()=>{script.remove();reject(new Error('Detector offline'))}
      document.head.append(script)
    })
  }
  const api=host.faceapi!
  // Avoid compiling a WebGL pipeline on the first employee's photo. Use
  // only local, single-threaded WASM with the bundled CPU fallback.
  const {tf}=api
  let ready=false
  if(typeof WebAssembly!=='undefined'&&tf.setWasmPaths){
    try{
      tf.setWasmPaths(root+'/')
      tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT',false)
      tf.setThreadsCount(1)
      ready=await tf.setBackend('wasm')
    }catch{ /* CPU below */ }
  }
  if(!ready&&!await tf.setBackend('cpu'))throw new Error('Detector unavailable')
  await tf.ready()
  if(!api.nets.tinyFaceDetector.isLoaded)await api.nets.tinyFaceDetector.loadFromUri(root)
  return api
}
export function model(){
  return loading??=load().catch(e=>{loading=undefined; throw e})
}
export function preparePhotoCheck(){
  void model().catch(()=>{})
}
export async function checkPhoto(canvas:HTMLCanvasElement):Promise<PhotoCheck>{
  let timeout=0,expired=false
  const inspect=async():Promise<PhotoCheck>=>{
    const api=await model()
    if(expired)return 'unavailable'
    const faces=await api.detectAllFaces(canvas,new api.TinyFaceDetectorOptions({inputSize:416,scoreThreshold:.4}))
    return faces.length===1?'one':faces.length?'multiple':'none'
  }
  try{
    return await Promise.race([inspect(),new Promise<PhotoCheck>(resolve=>{
      timeout=window.setTimeout(()=>resolve('unavailable'),1500)
    })])
  }catch{return 'unavailable'}
  finally{clearTimeout(timeout);expired=true;canvas.width=0}
}
