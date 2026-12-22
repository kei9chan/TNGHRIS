import {businessUnitName} from '../../utils/businessUnitName.ts';
import JsBarcode from 'jsbarcode'
import {supabase} from '../../services/supabaseClient'
import {resolveEmployeePosition} from '../../services/employeeProfile'

export type Direction='horizontal'|'vertical'
export const fields={logo:'Logo',photo:'Portrait',name:'Employee name',position:'Position',location:'Location',number:'Employee number',barcode:'Barcode'}
export type Field=keyof typeof fields
export const keys=Object.keys(fields) as Field[]
export type Box={x:number;y:number;w:number;h:number;hidden?:boolean;color?:string}
export type Layout={items:Record<Field,Box>;accent:string;logo?:string;background?:string;location?:string;light?:boolean}
export type Person={id:string;name:string;number?:string;position?:string;department?:string;photo?:string;photoId?:string;badge?:boolean;blocked?:boolean;issued?:boolean;revision:string;orientation?:Direction}
type Brand={unit:string;unitName:string;brand:string;logo?:string;logoPath?:string;logoBucket?:string}
export type Data=Brand&{people:Person[];designs:Partial<Record<Direction,{id:string;layout:Layout}>>}
export type Issued=Brand&Person&{orientation:Direction;layout?:Layout;token:string;issuedAt:string}
export async function request<T>(action:string,unit?:string,employee?:string,options:object={}):Promise<T>{
 const {data,error}=await supabase.rpc('employee_id_cards',{p_action:action,p_unit:unit||null,p_employee:employee||null,p_options:options})
 if(error)throw Error(error.message)
 return data as T
}
const palette:Record<string,[string,string,string]>={
 gootopia:['#6d3bd1','#321470','#c0fa4c'],bakebe:['#bd5a36','#602738','#ffceca'],
 tdm:['#d33b85','#711444','#ffdc77'],inflatable:['#087f8c','#073f61','#ffcf50'],
 'fun-roof':['#ff6b35','#19161C','#bcfc4c'],tng:['#21d4e2','#0f2545','#46dce2']
}
export const dimensions=(dir:Direction)=>dir==='vertical'?[1080,1712]:[1712,1080]
export const locationFor=(unit:string)=>businessUnitName(unit).replace(/^Gootopia\s*-?\s*/i,'').replace(/^Bakebe\s*-?\s*/i,'').replace(/^SM MOA$/i,'SM Mall of Asia')
const box=(x:number,y:number,w:number,h:number):Box=>({x,y,w,h})
export function standard(brand:string,dir:Direction):Layout{
 return {accent:(palette[brand]||palette.tng)[0],items:dir==='horizontal'?{
    logo:box(36,4,31,19),photo:box(5,8,27,56),name:box(36,24,60,18),position:box(36,43,59,7),
    location:box(36,51,60,6),number:box(36,59,55,6),barcode:box(4,73,92,24)
  }:{
    logo:box(24,2,52,13),photo:box(28,17,44,32),name:box(4,51,92,11),position:box(5,63,90,4.6),
    location:box(5,68,90,4),number:box(5,73,90,3.8),barcode:box(2,81,96,16)
  }}
}
export function bounded(key:Field,b:Box,dir:Direction):Box{
 const limit=(x:number,min:number,max:number)=>Math.min(max,Math.max(min,x))
 const code=key==='barcode'
 const w=limit(b.w,code?(dir==='vertical'?94:68):6,100),h=limit(b.h,code?(dir==='vertical'?13:20):3,100)
 return {...b,w,h,x:limit(b.x,0,100-w),y:limit(b.y,0,100-h),hidden:!!b.hidden&&key!=='barcode'&&key!=='name'}
}
export function safeLayout(data:Brand,dir:Direction,raw?:Layout){
 const base=standard(data.brand,dir)
 if(!raw?.items)return base
 const color=(v:any)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)?v:undefined
 const artwork=(v:any)=>typeof v==='string'&&/^data:image\/(jpeg|png|webp);base64,/.test(v)?v:undefined
 for(const k of keys){
   const b=raw.items[k]
   if(b&&[b.x,b.y,b.w,b.h].every(Number.isFinite))base.items[k]=bounded(k,{x:b.x,y:b.y,w:b.w,h:b.h,hidden:b.hidden,color:color(b.color)},dir)
 }
 return {...base,accent:color(raw.accent)||base.accent,logo:artwork(raw.logo),background:artwork(raw.background),location:typeof raw.location==='string'?raw.location.slice(0,80):'',light:!!raw.light}
}
export function collisions(layout:Layout){
 const a=layout.items.barcode
 return keys.filter(k=>{const b=layout.items[k];return k!=='barcode'&&!b.hidden&&a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h})
}
export function logoSource(data:Brand){
 if(data.logo&&/^data:image\/(webp|png|jpeg);base64,/.test(data.logo))return data.logo
 if(data.logoPath&&data.logoBucket)return supabase.storage.from(data.logoBucket).getPublicUrl(data.logoPath).data.publicUrl
 return ''
}
export async function readImage(url:string){
 const img=new Image();img.crossOrigin='anonymous';img.src=url
 await img.decode()
 return img
}
export async function portrait(path:string){
 const {data,error}=await supabase.storage.from('employee-profile-photos').download(path)
 if(error||!data)throw Error('Portrait unavailable')
 const url=URL.createObjectURL(data)
 try{return await readImage(url)}finally{URL.revokeObjectURL(url)}
}
export async function uploadArtwork(file:File,logo:boolean){
 if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>12*1024*1024)throw Error('Choose a PNG, JPEG or WebP file up to 12 MB.')
 const url=URL.createObjectURL(file)
 try{
  const img=await readImage(url)
  if(img.naturalWidth*img.naturalHeight>32000000)throw Error('Choose a smaller image.')
  const scale=Math.min(1,(logo?740:1900)/Math.max(img.naturalWidth,img.naturalHeight))
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale))
  const ctx=canvas.getContext('2d')!
  if(!logo){ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)}
  ctx.drawImage(img,0,0,canvas.width,canvas.height)
  const out=canvas.toDataURL(logo?'image/png':'image/jpeg',.92)
  if(out.length>(logo?800000:1250000))throw Error('Artwork is too detailed. Try a smaller file.')
  return out
 }finally{URL.revokeObjectURL(url)}
}
function drawImage(ctx:CanvasRenderingContext2D,im:HTMLImageElement,x:number,y:number,w:number,h:number,cover=false){
 const ratio=(cover?Math.max:Math.min)(w/im.naturalWidth,h/im.naturalHeight)
 const iw=im.naturalWidth*ratio,ih=im.naturalHeight*ratio
 ctx.drawImage(im,x+(w-iw)/2,y+(h-ih)*(cover?.36:.5),iw,ih)
}
// Some official marks are centered in square icon files. Fit the visible art,
// preserving the aspect ratio and the padding of any HR-uploaded replacement.
function drawMark(ctx:CanvasRenderingContext2D,im:HTMLImageElement,brand:string,x:number,y:number,w:number,h:number){
 const crops:Record<string,number[]>={gootopia:[32,59,274,200],tdm:[11,107,301,108],inflatable:[40,61,253,188]}
 const crop=im.naturalWidth===320&&im.naturalHeight===320?crops[brand]:null
 const [left,top,sw,sh]=crop||[0,0,im.naturalWidth,im.naturalHeight]
 const pad=brand==='inflatable'||brand==='tng'?Math.min(w,h)*.07:0
 const ratio=Math.min((w-2*pad)/sw,(h-2*pad)/sh)
 const tw=sw*ratio,th=sh*ratio,tx=x+(w-tw)/2,ty=y+(h-th)/2
 if(pad){
   ctx.fillStyle='#ffffff';ctx.beginPath();ctx.roundRect(tx-pad,ty-pad,tw+2*pad,th+2*pad,pad);ctx.fill()
 }
 ctx.drawImage(im,left,top,sw,sh,tx,ty,tw,th)
}
function fit(ctx:CanvasRenderingContext2D,text:string,x:number,y:number,w:number,h:number,fontSize:number,bold:number,center:boolean,wrap=false){
 if(!text)return
 ctx.textBaseline='middle';ctx.textAlign=center?'center':'left'
 let lines=[text]
 for(let size=fontSize;size>=15;size-=2){
   ctx.font=bold+' '+size+'px Arial, sans-serif'
   lines=[text]
   if(wrap&&ctx.measureText(text).width>w&&h>=size*2.05){
     const parts=text.split(' ')
     let best=Infinity
     for(let i=1;i<parts.length;i++){
       const pair=[parts.slice(0,i).join(' '),parts.slice(i).join(' ')]
       const width=Math.max(...pair.map(v=>ctx.measureText(v).width))
       if(width<best){best=width;lines=pair}
     }
   }
   if(lines.every(line=>ctx.measureText(line).width<=w))break
 }
 const step=h/lines.length
 lines.forEach((line,i)=>ctx.fillText(line,x+(center?w/2:0),y+step*(i+.53),w))
}
export function bars(code:string,w=1500,h=350){
 if(!/^\d{24}$/.test(code))throw Error('Invalid barcode.')
 const canvas=document.createElement('canvas')
 // Start + 12 pairs + checksum + stop, with quiet zones on both sides.
 const m=Math.floor(w/191)
 JsBarcode(canvas,code,{format:'CODE128',width:m,height:Math.floor(h*.86),displayValue:false,margin:12*m,marginTop:Math.floor(.07*h),marginBottom:Math.floor(.07*h),background:'#ffffff',lineColor:'#000000'})
 return canvas
}
export function renderCard(canvas:HTMLCanvasElement,d:Brand,dir:Direction,l:Layout,p?:Person,images:{photo?:HTMLImageElement;logo?:HTMLImageElement;background?:HTMLImageElement}={},token?:string){
 const [W,H]=dimensions(dir);canvas.width=W;canvas.height=H
 const ctx=canvas.getContext('2d')!,vertical=dir==='vertical'
 const [,dark,accent]=palette[d.brand]||palette.tng
 const color=l.light?dark:'#ffffff'
 const stripe=vertical?.79:.695
 ctx.fillStyle='white';ctx.fillRect(0,0,W,H)
 if(images.background)drawImage(ctx,images.background,0,0,W,H,true)
 else {
   ctx.save();ctx.beginPath();ctx.rect(0,0,W,H*stripe);ctx.clip()
   const g=ctx.createLinearGradient(0,0,W,H*.5)
   g.addColorStop(0,l.light?'#ffffff':dark);g.addColorStop(1,l.light?l.accent+'30':d.brand==='fun-roof'?'#421941':l.accent)
   ctx.fillStyle=g;ctx.fillRect(0,0,W,H)
   ctx.fillStyle=l.accent;ctx.globalAlpha=l.light?.12:.24
   for(const [x,y,r] of [[.97,-.035,.29],[.9,.85,.33],[-.21,.12,.41]]){
     ctx.beginPath();ctx.arc(W*x,H*y,W*r,0,Math.PI*2);ctx.fill()
   }
   ctx.globalAlpha=.8;ctx.fillStyle=l.light?l.accent:accent
   for(let i=0;i<3;i++)for(let j=0;j<3;j++){
     ctx.beginPath();ctx.arc(W-65-25*i,52+25*j,5,0,Math.PI*2);ctx.fill()
   }
   ctx.globalAlpha=1;ctx.fillStyle=l.light?l.accent:accent;ctx.fillRect(0,H*stripe-11,W,11);ctx.restore()
 }
 const values:Partial<Record<Field,string>>={
  name:p?.name||'Employee name',position:p?resolveEmployeePosition(p.position,p.department):'Position',
  location:l.location?.trim()||locationFor(d.unitName),number:p?p.number||'':'Employee number',
 }
 for(const key of keys){
  const b=l.items[key];if(b.hidden)continue
  const [x,y,w,h]=[b.x*W/100,b.y*H/100,b.w*W/100,b.h*H/100].map(Math.round)
  ctx.save()
  ctx.fillStyle=b.color||color
  if(key==='photo'){
    ctx.beginPath();ctx.roundRect(x,y,w,h,Math.min(w,h)*.122);ctx.clip()
    ctx.fillStyle='#e8ecf5';ctx.fillRect(x,y,w,h)
    if(images.photo)drawImage(ctx,images.photo,x,y,w,h,true)
    else {ctx.fillStyle='#a0aec2';ctx.beginPath();ctx.arc(x+w/2,y+h*.36,Math.min(w,h)*.19,0,2*Math.PI);ctx.fill();ctx.beginPath();ctx.ellipse(x+w/2,y+h*.98,w*.42,h*.36,0,0,2*Math.PI);ctx.fill()}
    ctx.lineWidth=16;ctx.strokeStyle='#ffffff';ctx.beginPath();ctx.roundRect(x,y,w,h,Math.min(w,h)*.122);ctx.stroke()
  }else if(key==='logo'){
    if(images.logo)drawMark(ctx,images.logo,l.logo?'':d.brand,x,y,w,h)
    else fit(ctx,d.unitName,x,y,w,h,h*.7,800,true)
  }else if(key==='barcode'){
    ctx.fillStyle='white';ctx.fillRect(x,y,w,h)
    if(token){const bar=bars(token,w,h);ctx.drawImage(bar,Math.round(x+(w-bar.width)/2),Math.round(y+(h-bar.height)/2))}
    else {
      ctx.fillStyle='#e8ecf4';ctx.beginPath();ctx.roundRect(x+w*.06,y+h*.1,w*.88,h*.8,20);ctx.fill()
      ctx.fillStyle='#52617a';fit(ctx,'Barcode appears on the issued ID',x,y,w*.98,h,42,600,true)
    }
  }else fit(ctx,values[key]||'',x,y,w,h,h*(key==='name'?.8:.76),key==='name'?800:key==='number'?600:500,vertical,key==='name')
  ctx.restore()
 }
}
export function download(canvas:HTMLCanvasElement,filename:string){
 const a=document.createElement('a');a.download=filename+'.png';a.href=canvas.toDataURL('image/png');a.click()
}
export async function pdf(canvas:HTMLCanvasElement,dir:Direction){
 const {jsPDF}=await import('jspdf')
 const [w,h]=dir==='vertical'?[53.98,85.6]:[85.6,53.98]
 const pdf=new jsPDF({unit:'mm',format:'a4',orientation:'portrait',compress:true})
 const x=(210-w)/2,y=23
 pdf.addImage(canvas.toDataURL('image/png'),'PNG',x,y,w,h,undefined,'FAST')
 pdf.setLineWidth(.15);pdf.setDrawColor(100)
 for(const i of [0,1])for(const j of [0,1]){
   const a=x+i*w,b=y+j*h,u=i?1:-1,v=j?1:-1
   pdf.line(a+u,b,a+u*4,b);pdf.line(a,b+v,a,b+v*4)
 }
 pdf.setFontSize(9);pdf.setTextColor(70)
 pdf.text('Print at 100% / Actual size. Trim to the corner marks.',105,y+h+14,{align:'center'})
 pdf.save('Employee-ID.pdf')
}
