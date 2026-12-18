import React,{useEffect,useState} from 'react';
import {supabase} from '../../services/supabaseClient';
// Downsize phone photos locally for the private 2 MB bucket.
async function fit(file:File){
 const image=await createImageBitmap(file)
 const canvas=document.createElement('canvas')
 try{
   const scale=Math.min(1,1200/Math.max(image.width,image.height))
   canvas.width=Math.round(scale*image.width)
   canvas.height=Math.round(scale*image.height)
   const ctx=canvas.getContext('2d')!
   ctx.fillStyle='#fff'
   ctx.fillRect(0,0,canvas.width,canvas.height)
   ctx.drawImage(image,0,0,canvas.width,canvas.height)
   const jpeg=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.9))
   if(!jpeg||jpeg.size>2097152)throw Error('Please select a smaller portrait.')
   return new File([jpeg],'portrait.jpg',{type:'image/jpeg'})
 }finally{image.close();canvas.width=0}
}
export default function EmployeePhoto({employeeId,name,editable=false,large=false,onUploaded,fitPhoto=false}:{employeeId:string;name:string;editable?:boolean;large?:boolean;onUploaded?:()=>void;fitPhoto?:boolean}){
 const [url,setUrl]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [revision,setRevision]=useState(0);
 useEffect(()=>{let active=true;setUrl('');const load=async()=>{const {data,error}=await supabase.from('employee_profile_photos').select('storage_path').eq('employee_id',employeeId).order('created_at',{ascending:false}).limit(1).maybeSingle();if(error||!data)return;const signed=await supabase.storage.from('employee-profile-photos').createSignedUrl(data.storage_path,3600);if(active)setUrl(signed.data?.signedUrl??'');};void load();const timer=setInterval(()=>void load(),3000000);return()=>{active=false;clearInterval(timer);};},[employeeId,revision]);
 const upload=async(file:File)=>{
   if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>(fitPhoto?20:2)*1048576){
     setError('Choose a JPG, PNG or WebP photo up to '+(fitPhoto?'20':'2')+' MB.');return
   }
   setBusy(true);setError('')
   try{
     if(fitPhoto&&file.size>2097152)file=await fit(file)
     const path=`${employeeId}/${crypto.randomUUID()}.${file.type.split('/')[1]}`;const {error}=await supabase.storage.from('employee-profile-photos').upload(path,file,{contentType:file.type,upsert:false});if(error)throw error;const result=await supabase.from('employee_profile_photos').insert({employee_id:employeeId,storage_path:path});if(result.error)throw result.error;setRevision(v=>v+1);onUploaded?.();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 return <div className="shrink-0">{url?<img src={url} alt={name} onError={()=>setUrl('')} className={`${large?'h-24 w-24':'h-10 w-10'} rounded-full object-cover`}/>:<div aria-label={`${name}: no profile photo`} className={`${large?'h-24 w-24 text-2xl':'h-10 w-10 text-sm'} flex items-center justify-center rounded-full bg-violet-100 font-bold text-violet-700`}>{name.trim().split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase()}</div>}{editable&&<label className="mt-2 block cursor-pointer text-sm underline">{busy?'Uploading…':'Upload profile photo'}<input disabled={busy} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const f=e.target.files?.[0];if(f)void upload(f);e.target.value='';}}/></label>}{error&&<p role="alert" className="max-w-48 text-xs text-red-600">{error}</p>}</div>;
}
