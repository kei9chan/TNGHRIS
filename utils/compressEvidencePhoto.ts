export async function compressEvidencePhoto(file:File,maxInputBytes=20*1024*1024):Promise<File>{
 if(!file.type.startsWith('image/')||file.size>maxInputBytes)throw new Error('Choose a JPEG, PNG or WebP photo within the upload limit.');
 let source:ImageBitmap|HTMLImageElement;let sourceUrl='';
 try{source=await createImageBitmap(file,{imageOrientation:'from-image'});}catch{sourceUrl=URL.createObjectURL(file);const img=new Image();img.src=sourceUrl;try{await img.decode();source=img;}catch{URL.revokeObjectURL(sourceUrl);throw new Error('This photo cannot be read. Please use JPEG, PNG or WebP.');}}
 try{
  const canvas=document.createElement('canvas');const width=source.width,height=source.height;if(!width||!height)throw new Error('Photo is empty.');const scale=Math.min(1,1280/Math.max(width,height));canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Photo compression is unavailable on this browser.');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(source,0,0,canvas.width,canvas.height);
  let blob:Blob|null=null;for(const quality of [.82,.72,.62,.55]){blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));if(blob&&blob.size<=400*1024)break;}
  if(!blob||blob.size>500*1024)throw new Error('Photo is too detailed to fit 500 KB. Retake closer to the item or reading.');
  return new File([blob],'evidence.jpg',{type:'image/jpeg'});
 }finally{if('close' in source)source.close();if(sourceUrl)URL.revokeObjectURL(sourceUrl);}
}
