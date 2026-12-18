// A single saved JPEG, after the punch. The station never reads a reference.
// The same crop + model run on HR's device when HR approves a profile photo.
import { model } from './photoCheck'
import { locateFace, detectionFloor } from './face-tracking.js'
import { inspectQuality } from './face-quality.js'
import { stationRpc } from '../services/punchStation'

const root='/punch-station/vision'
let ready:Promise<any>|undefined
function recognition(){
  return ready??=model().then(async (api:any)=>{
    for(const net of [api.nets.faceLandmark68Net,api.nets.faceRecognitionNet]){
      if(!net.isLoaded)await net.loadFromUri(root)
    }
    return api
  }).catch(e=>{ready=undefined;throw e})
}
type Sample={vector:number[],issue:null}|{vector:null,issue:'none'|'multiple'|'unclear'|'unavailable'}
export async function sample(blob:Blob):Promise<Sample>{
  const canvas=document.createElement('canvas')
  let portrait:HTMLCanvasElement|undefined,aligned:HTMLCanvasElement|undefined
  try{
    const api=await recognition()
    const bitmap=await createImageBitmap(blob)
    try{
      const scale=Math.min(1,800/Math.max(bitmap.width,bitmap.height))
      canvas.width=Math.round(bitmap.width*scale)
      canvas.height=Math.round(bitmap.height*scale)
      canvas.getContext('2d',{willReadFrequently:true})!.drawImage(bitmap,0,0,canvas.width,canvas.height)
    }finally{bitmap.close()}
    const found=await locateFace(api,canvas,()=>{},true)
    if(found.length!==1)return {vector:null,issue:found.length?'multiple':'none'}
    const face=found[0],box=face.box
    if(face.score<detectionFloor||Math.min(box.width,box.height)<85||inspectQuality(canvas,box).issue)
      return {vector:null,issue:'unclear'}
    const bounds=box.floor().clipAtImageBorders(canvas.width,canvas.height)
    if(bounds.width* bounds.height < box.width*box.height*.88)return {vector:null,issue:'unclear'}
    portrait=(await api.extractFaces(canvas,[face]))[0]
    const marks=await api.detectFaceLandmarks(portrait)
    const rect=marks.align(bounds,{useDlibAlignment:true})
    aligned=(await api.extractFaces(canvas,[rect]))[0]
    const vector:Float32Array=await api.computeFaceDescriptor(aligned)
    try{
      if(vector.length!==128||!vector.every(Number.isFinite)||!vector.some(Boolean))return {vector:null,issue:'unclear'}
      return {vector:Array.from(vector),issue:null}
    }finally{vector.fill(0)}
  }catch{return {vector:null,issue:'unavailable'}}
  finally{
    canvas.width=0
    if(portrait)portrait.width=0
    if(aligned)aligned.width=0
  }
}

// Serialize CPU work during offline catch-up. A lost job is visible to HR
// after three minutes, including crashes and network interruptions.
let work=Promise.resolve()
function schedule(device:string,id:string,job:string,jpeg:string){
  work=work.then(async()=>{
    const bytes=Uint8Array.from(atob(jpeg),c=>c.charCodeAt(0))
    const blob=new Blob([bytes],{type:'image/jpeg'})
    bytes.fill(0)
    const result=await sample(blob)
    try{
      await stationRpc('punch_station_finish_moa',{p_device_token:device,p_id:id,p_job:job,
        p_issue:result.issue,p_vector:result.vector})
    }finally{result.vector?.fill(0)}
  }).catch(()=>{})
}
type LocalCapture={p_id:string,p_photo:string,p_photo_check?:string,localPhotoAudit?:boolean}
export async function submitCapture(device:string,row:LocalCapture){
  const {localPhotoAudit,...payload}=row
  const rpc=!payload.p_photo_check?'punch_station_submit':localPhotoAudit?'punch_station_submit_moa':'punch_station_submit_checked'
  const saved=await stationRpc(rpc,{...payload,p_device_token:device})
  if(localPhotoAudit&&saved?.auditJob&&saved.id===payload.p_id)schedule(device,payload.p_id,saved.auditJob,payload.p_photo)
  return saved
}
