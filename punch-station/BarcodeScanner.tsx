import React, {useEffect, useRef, useState} from 'react'
import {BinaryBitmap, Code128Reader, GlobalHistogramBinarizer, RGBLuminanceSource} from '@zxing/library'

export const sampleBadge = 'DEMO0001'
const supported = /^[A-Za-z0-9_-]{8,128}$/
const startHint = 'Fit all the bars across the green line.'
const noCamera = 'Front camera unavailable. Check camera access and try again.'
type Props = {onRead:(code:string)=>void, onClose:()=>void, onPin?:(()=>void), practice?:boolean}

// Use the camera's native pixels across the guide. The mirrored CSS preview
// never touches the unmirrored bytes. Keep only a narrow strip in memory.
function readStrip(video:HTMLVideoElement, ctx:CanvasRenderingContext2D, reader:Code128Reader){
  const w=video.videoWidth, h=video.videoHeight
  const width=Math.min(1600,w), height=Math.min(128,Math.floor(h*.26))
  if(!width || height<16)return
  if(ctx.canvas.width!==width || ctx.canvas.height!==height){
    ctx.canvas.width=width
    ctx.canvas.height=height
  }
  ctx.drawImage(video,0,h*.37,w,h*.26,0,0,width,height)
  const bytes=ctx.getImageData(0,0,width,height).data
  const luminance=new RGBLuminanceSource(new Int32Array(bytes.buffer),width,height)
  try{
    // Code 128 includes a checksum. Never pass other formats or URLs into auth.
    return reader.decode(new BinaryBitmap(new GlobalHistogramBinarizer(luminance))).getText()
  }catch{return}
}

export function BarcodeScanner({onRead,onClose,onPin,practice}:Props){
  const video=useRef<HTMLVideoElement>(null)
  const [hint,setHint]=useState('Starting front camera…')
  const [retry,setRetry]=useState(0)
  const [error,setError]=useState(false)
  const [ratio,setRatio]=useState('4 / 3')
  // The clock, device status and connection can change while scanning.
  const callbacks=useRef({onRead,onClose})
  callbacks.current={onRead,onClose}
  useEffect(()=>{
    const screen=video.current!, strip=document.createElement('canvas')
    let media:MediaStream|undefined,ended=false,timer=0,deadline=0
    let last=-1, freshAt=0, first='', firstAt=0
    const stop=()=>{
      ended=true
      clearTimeout(timer);clearTimeout(deadline)
      media?.getTracks().forEach(t=>{t.onended=null;t.stop()})
      if(screen.srcObject===media)screen.srcObject=null
      strip.width=0
      first=''
    }
    const fail=(reason:string)=>{
      if(ended)return
      stop();setError(true);setHint(reason)
    }
    const leave=()=>{stop();callbacks.current.onClose()}
    const visibility=()=>{if(document.hidden)leave()}
    async function open(){
      setHint('Starting front camera…');setError(false)
      deadline=window.setTimeout(()=>fail('Camera did not start. Check permission and retry.'),15000)
      if(!navigator.mediaDevices?.getUserMedia||document.hidden)throw Error()
      media=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:'user',width:{ideal:1280},height:{ideal:720}}})
      if(ended||document.hidden){stop();return}
      const track=media.getVideoTracks()[0]
      if(!track||track.getSettings?.().facingMode==='environment')throw Error()
      track.onended=()=>fail(noCamera)
      screen.srcObject=media
      await screen.play()
      if(ended||document.hidden)return
      clearTimeout(deadline)
      deadline=window.setTimeout(()=>fail('Scan timed out. Try again with the barcode flat and well lit.'),20000)
      const reader=new Code128Reader()
      const ctx=strip.getContext('2d',{willReadFrequently:true})
      if(!ctx)throw Error()
      setHint(startHint)
      const started=freshAt=performance.now()
      const scan=()=>{
        if(ended)return
        if(document.hidden){leave();return}
        const now=performance.now()
        if(now-freshAt>3500){fail('Camera paused. Tap retry to restart it.');return}
        if(!track.muted&&!screen.paused&&screen.readyState>=2&&last!==screen.currentTime){
          last=screen.currentTime;freshAt=now
          let code:string|undefined
          try{ code=readStrip(screen,ctx,reader) }catch{fail(noCamera);return}
          if(code&&!supported.test(code)){fail('Unsupported ID. Use the Code 128 barcode issued by HR.');return}
          if(code){
            if(first===code&&now-firstAt<850){stop();callbacks.current.onRead(code);return}
            first=code;firstAt=now;setHint('Hold still…')
          }else if(now-firstAt>850){
            setHint(now-started>4000?'Move the card closer. Avoid glare and keep both ends in view.':startHint)
          }
        }
        timer=window.setTimeout(scan,120)
      }
      scan()
    }
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('pagehide',leave)
    open().catch(e=>fail(e?.name==='NotAllowedError'?'Camera access denied. Allow it in Safari and retry.':noCamera))
    return ()=>{stop();document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',leave)}
  },[retry])
  return <section className="ps-scanner">
    <h1>{error?'Unable to scan':practice?'Scan the sample ID':'Show your ID barcode'}</h1>
    <p role="status" className="ps-scan-hint">{hint}</p>
    <div className="ps-scan-stage" hidden={error}>
      <div className="ps-scan-video" style={{aspectRatio:ratio}}>
        <video ref={video} muted autoPlay playsInline aria-label="Barcode camera" onResize={e=>{
          const v=e.currentTarget
          if(v.videoWidth&&v.videoHeight)setRatio(v.videoWidth+' / '+v.videoHeight)
        }}/>
        <div className="ps-aim" aria-hidden="true"/>
      </div>
    </div>
    <p>{practice?'Test only. No attendance or photos saved.':'Lower your ID after the scan. Your attendance photo is taken only when you punch.'}</p>
    <div className="ps-scan-buttons">
      {error&&<button onClick={()=>setRetry(n=>n+1)}>Retry scan</button>}
      {onPin&&<button onClick={onPin}>Use PIN instead</button>}
      <button className="ps-secondary" onClick={onClose}>Cancel scan</button>
    </div>
  </section>
}

// Deliberately isolated from pairing, employee lookup, queue and attendance.
export function BarcodeTest(){
  const [state,change]=useState<'start'|'scan'|'ok'|'other'>('start')
  return <main className="punch-station ps-practice">
    <header><strong>Punch Station</strong><b>Scanner test only</b></header>
    {state==='scan'?<BarcodeScanner practice onRead={code=>change(code===sampleBadge?'ok':'other')} onClose={()=>change('start')}/>:
      <section className="ps-scanner">
        <ScanIcon/>
        <h1 role="status">{state==='start'?'Try the ID scanner':state==='ok'?'Sample ID read successfully':'Use the sample ID'}</h1>
        <p>{state==='ok'?'DEMO0001 · Code 128':state==='other'?'This test accepts only DEMO0001.':'Show the DEMO0001 barcode on another screen or a printed card.'}</p>
        <p className="ps-scan-hint">No attendance, photos or barcode images are saved in this test.</p>
        <button onClick={()=>change('scan')}>{state==='start'?'Start test scan':'Scan again'}</button>
        <a href="/punch-station/">Back to Punch Station</a>
      </section>}
  </main>
}
export function ScanIcon(){
  return <svg width="34" height="30" viewBox="0 0 34 30" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
    <path d="M2 9V2h7m16 0h7v7M2 21v7h7m16 0h7v-7M7 7v16M12 7v16M17 7v16M23 7v16M27 7v16"/><path strokeWidth="4" d="M17 7v16"/>
  </svg>
}
