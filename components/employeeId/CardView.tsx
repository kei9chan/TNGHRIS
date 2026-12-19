import React,{useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {bars,download,Issued,logoSource,pdf,portrait,readImage,renderCard,request,safeLayout} from './cards'
import './id.css'

export function useImage(url?:string,privatePhoto=false){
 const [loaded,set]=useState<{url:string;img?:HTMLImageElement;error?:boolean}>()
 useEffect(()=>{
  let live=true
  set(undefined)
  if(url)(privatePhoto?portrait(url):readImage(url)).then(img=>{if(live)set({url,img})}).catch(()=>{if(live)set({url,error:true})})
  return ()=>{live=false}
 },[url,privatePhoto])
 return {img:loaded?.url===url?loaded?.img:undefined,error:!!url&&loaded?.url===url&&loaded.error,loading:!!url&&loaded?.url!==url}
}

export function CardView({employee,manage=false,onClose}:{employee:string;manage?:boolean;onClose:()=>void}){
 const [card,setCard]=useState<Issued|null>()
 const [problem,error]=useState('')
 const ref=useRef<HTMLCanvasElement>(null)
 const [busy,setBusy]=useState(false)
 const layout=card?safeLayout(card,card.orientation,card.layout):undefined
 const logo=useImage(card?(layout?.logo||logoSource(card)):'')
 const photo=useImage(!layout?.items.photo.hidden?card?.photo:'',true)
 const bg=useImage(layout?.background)
 const close=useRef(onClose);close.current=onClose
 useEffect(()=>{
   let active=true
   const clear=()=>{if(document.hidden)close.current()}
   const hide=window.setTimeout(()=>close.current(),120000)
   document.addEventListener('visibilitychange',clear)
   request<Issued|null>('view',undefined,employee).then(data=>{if(active)setCard(data)}).catch(()=>{if(active)error('Could not open this ID. Close and try again.')})
   return ()=>{active=false;clearTimeout(hide);document.removeEventListener('visibilitychange',clear)}
 },[employee])
 const failed=logo.error||photo.error||bg.error
 const ready=!!card&&!failed&&!logo.loading&&!photo.loading&&!bg.loading
 useEffect(()=>{
   if(!ref.current||!ready||!layout||!card)return
   const canvas=ref.current
   renderCard(canvas,card,card.orientation,layout,card,{photo:photo.img,logo:logo.img,background:bg.img},card.token)
   return ()=>{canvas.width=0}
 },[ready,card,photo.img,logo.img,bg.img])
 async function save(kind:'pdf'|'png'|'label'){
   if(!card||!ref.current||busy)return
   setBusy(true);error('')
   try{
     const fresh=await request<Issued|null>('view',undefined,employee)
     if(!fresh||card.revision!==fresh.revision){setCard(null);throw Error('This ID changed. Close and reopen it.')}
     if(!ref.current)return
     if(kind==='pdf')await pdf(ref.current,card.orientation)
     else if(kind==='label')download(bars(card.token),'Employee-barcode')
     else download(ref.current,'Employee-ID')
   }catch(e){error(e instanceof Error?e.message:'Download failed. Please retry.')}finally{setBusy(false)}
 }
 return <div className="eid eid-view">
   <div className="eid-row"><strong>Employee ID</strong><button className="eid-btn" onClick={onClose}>Close</button></div>
   {problem&&<div role="alert">{problem}</div>}
   {failed?<p role="alert">An ID image could not be loaded. Reopen the ID or ask HR to refresh the artwork or portrait.</p>:card===null?<p>No current digital ID. {manage?'Use the ID Generator to issue or replace a card.':'Contact HR to request one.'}</p>:!ready&&!problem?<p role="status">Loading ID…</p>:null}
   {ready&&card&&<><canvas ref={ref} className={'eid-card '+card.orientation} aria-label={'Issued employee ID for '+card.name}/>
    <div className="eid-actions">
      <button className="eid-btn main" disabled={busy} onClick={()=>void save('pdf')}>Print PDF</button>
      <button className="eid-btn" disabled={busy} onClick={()=>void save('png')}>Save PNG</button>
      {manage&&<button className="eid-btn" disabled={busy} onClick={()=>void save('label')}>Barcode only</button>}
    </div>
    <p className="eid-note">Keep this ID private. It hides after two minutes or when you leave this tab.</p></>}
 </div>
}
export default function ProfileId({employee,manage,unit}:{employee:string;manage:boolean;unit?:string}){
 const [show,set]=useState(false)
 return <div className="eid eid-panel">
  {!show?<div className="eid-row"><strong>Employee ID</strong><div className="eid-actions">
    <button className="eid-btn" onClick={()=>set(true)}>View ID</button>
    {manage&&<Link className="eid-btn main" to={'/employees/id-generator?employee='+encodeURIComponent(employee)+'&unit='+encodeURIComponent(unit||'')}>Manage ID</Link>}
  </div></div>:<CardView employee={employee} manage={manage} onClose={()=>set(false)}/>}
 </div>
}
