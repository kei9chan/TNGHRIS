import React, {useEffect, useRef, useState} from 'react'
import {channelRpc} from '../../services/attendanceChannels'

type Metrics = {
  detected:boolean; confidence:number|null; left:number|null; right:number|null
  offset:number|null; light:number|null; sharpness:number|null
  fps:number; ms:number; backend:string; reason:string
}
type Prompt = {step:number; title:string; help:string; feedback:string; issue?:string; metrics?:Metrics}
type View = 'closed'|'checking'|'consent'|'running'|'result'

const isAdmin=()=>channelRpc<boolean>('has_active_role',{p_role:'Admin'})
const secondary='min-h-11 rounded-xl border border-indigo-300 px-4 text-sm font-semibold text-indigo-800 dark:text-indigo-200'
const decimal=(value:number|null, places=2)=>value!=null&&Number.isFinite(value)?value.toFixed(places):'—'
const off=(stream:MediaStream)=>stream.getTracks().forEach(t=>t.stop())

function Readings({values:m}:{values:Metrics}){
  const fields=[
    ['Face',m.detected?'Detected':'Searching'],
    ['Detection confidence',m.confidence==null?'—':decimal(100*m.confidence,1)+'%'],
    ['Left eye ratio',decimal(m.left,3)],['Right eye ratio',decimal(m.right,3)],
    ['Head offset',decimal(m.offset,3)],['Light (0–255)',decimal(m.light,0)],
    ['Sharpness',decimal(m.sharpness,1)],['Analyzed frames/s',decimal(m.fps,1)],
    ['Processing (ms)',decimal(m.ms,0)],['Engine',m.backend]
  ]
  return <div>
    <dl className="grid grid-cols-2 gap-2">
      {fields.map(([label,value])=><div key={label} className="rounded-lg bg-slate-100 px-3 py-1.5 text-slate-950">
        <dt className="text-xs">{label}</dt>
        <dd className="font-semibold tabular-nums">{value}</dd>
      </div>)}
    </dl>
    <p className="mt-2 text-xs">Lower eye ratios indicate more closure. A head offset near zero means facing forward. Confidence measures face detection only.</p>
  </div>
}

export default function MoaFaceDiagnostics({revision}:{revision:string}){
  const [eligible,setEligible]=useState(false)
  const [view,setView]=useState<View>('closed')
  const [consent,setConsent]=useState(false)
  const [message,setMessage]=useState('')
  const [prompt,setPrompt]=useState<Prompt>()
  const [source,setSource]=useState('')
  const live=useRef<AbortController|null>(null)
  const video=useRef<HTMLVideoElement>(null)

  function close(note=''){
    live.current?.abort()
    live.current=null
    setView('closed');setConsent(false);setPrompt(undefined);setMessage(note);setSource('')
  }
  useEffect(()=>{
    let mounted=true
    void isAdmin().then(ok=>{if(mounted)setEligible(ok===true)}).catch(()=>{})
    const hide=()=>close()
    const visibility=()=>{if(document.hidden)hide()}
    document.addEventListener('visibilitychange',visibility)
    window.addEventListener('pagehide',hide)
    return ()=>{
      mounted=false
      document.removeEventListener('visibilitychange',visibility)
      window.removeEventListener('pagehide',hide)
      live.current?.abort()
    }
  },[])

  async function open(start=false){
    if(document.hidden || (start&&(!consent||view!=='consent')))return
    close()
    setView('checking')
    const gate=new AbortController()
    live.current=gate
    const {signal}=gate
    // Ask the authenticated MOA administrator RPC again before opening the
    // camera. A failed or stalled renewal also clears any visible readings.
    const denied=()=>{if(!signal.aborted)close('Could not confirm MOA administrator access. Refresh the setup status.')}
    let expiry=setTimeout(denied,8000)
    let refresh:ReturnType<typeof setTimeout>
    const lifetime=setTimeout(()=>close(),120000)
    signal.addEventListener('abort',()=>{
      clearTimeout(expiry);clearTimeout(refresh);clearTimeout(lifetime)
    },{once:true})
    async function allowed():Promise<boolean>{
      try{
        const [admin,state]=await Promise.all([isAdmin(),channelRpc<{revision:string}>('moa_pilot_admin',{p_action:'status'})])
        if(signal.aborted)return false
        if(admin!==true||!revision||state?.revision!==revision||document.hidden){denied();return false}
        clearTimeout(expiry)
        expiry=setTimeout(denied,16000)
        refresh=setTimeout(()=>void allowed(),10000)
        return true
      }catch{denied();return false}
    }
    if(!await allowed() || signal.aborted)return
    if(!start){setView('consent');return}

    const camera=video.current
    if(!camera||!navigator.mediaDevices?.getUserMedia){
      close('Front camera unavailable. Open HRIS directly in a browser with camera access.')
      return
    }
    const scan=new AbortController()
    signal.addEventListener('abort',()=>scan.abort(),{once:true})
    const active=()=>!scan.signal.aborted&&!document.hidden
    let started:number|undefined
    let step='',deadline='Camera permission timed out. Allow camera access and try again.'
    function finish(text:string){
      if(!active())return
      scan.abort()
      setPrompt(undefined);setView('result');setSource('')
      const elapsed=started==null?'':' Scan time '+decimal((performance.now()-started)/1000,1)+' s.'
      setMessage(step+text+elapsed)
    }
    let timer=setTimeout(()=>finish(deadline),45000)
    scan.signal.addEventListener('abort',()=>{
      clearTimeout(timer)
      camera.pause()
      camera.srcObject=null
    },{once:true})
    setView('running');setMessage('Waiting for the front camera…')
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{exact:'user'},width:{ideal:640},height:{ideal:480}}})
      if(!active()){off(stream);return}
      const track=stream.getVideoTracks()[0]
      scan.signal.addEventListener('abort',()=>off(stream),{once:true})
      const settings=track?.getSettings?.()
      if(!track||track.readyState!=='live'||(settings?.facingMode&&settings.facingMode!=='user')){
        finish('The front camera is unavailable.');return
      }
      track.addEventListener('ended',()=>finish('The camera disconnected.'),{once:true,signal:scan.signal})
      camera.srcObject=stream
      deadline='The camera preview did not start. Close other camera apps and retry.'
      await camera.play()
      if(!active())return
      const rate=settings?.frameRate?' · '+decimal(settings.frameRate,1)+' fps camera setting':''
      setSource(camera.videoWidth+' × '+camera.videoHeight+rate)
      deadline='Face models took too long to load. Check the connection and try again.'
      setMessage('Preparing the on-device face check…')
      const engine=await import('../../punch-station/self-test.js')
      if(!active())return
      await engine.ready()
      if(!active())return
      clearTimeout(timer)
      deadline='No usable camera frames arrived.'
      timer=setTimeout(()=>finish(deadline),45000)
      setMessage('Looking for a face…')
      started=performance.now()
      const vector=await engine.verify(camera,scan.signal,null,(next:Prompt)=>{
        if(!active())return
        step='Step '+next.step+' · '
        deadline='Timed out. '+(next.metrics?.reason||next.feedback||next.title)
        setPrompt(next)
      })
      vector.fill(0)
      if(!active())return
      step=''
      finish('Movement check completed. The camera is off and the temporary reference has been cleared.')
    }catch(e){
      const {feedback,name}=e as {feedback?:string;name?:string}
      const issues:Record<string,string>={
        NotAllowedError:'Camera permission denied. Allow access in your browser.',
        NotFoundError:'No camera found.', NotReadableError:'Camera in use. Close other camera apps.',
        OverconstrainedError:'No front camera is available on this device.',
      }
      finish(feedback||issues[name]||'The camera or face model could not complete this step. Restart the test.')
    }
  }

  if(!eligible)return null
  return <div id="moa-diagnostics" className="mt-4 text-sm">
    <div className="flex flex-wrap items-center gap-3">
      {view==='closed'?<button type="button" className={secondary} onClick={()=>void open()}>Camera diagnostics</button>:<>
        <h3 className="font-bold">Camera diagnostics · MOA administrators</h3>
        <button type="button" className={secondary} onClick={()=>close()}>Stop and clear</button>
      </>}
    </div>
    {view==='checking'&&<p role="status">Checking MOA access…</p>}
    {view==='consent'&&<div className="mt-3 rounded-xl bg-indigo-50 p-4 text-indigo-950">
      <p>This checks the front camera on this device. No photo, face measurements or test results are saved or uploaded. It cannot enroll anyone or record attendance.</p>
      <label className="my-3 flex items-start gap-2"><input type="checkbox" className="h-5 w-5 shrink-0" checked={consent} onChange={e=>setConsent(e.target.checked)}/>I agree to test my own face in private, away from staff and guests.</label>
      <button type="button" disabled={!consent} className="min-h-11 rounded-xl bg-indigo-700 px-4 font-bold text-white disabled:opacity-50" onClick={()=>void open(true)}>Start diagnostic test</button>
    </div>}
    {(view==='closed'||view==='result')&&message&&<p className="mt-2 font-semibold" role="status">{message}</p>}
    <div className={view==='running'?'mt-3 grid gap-3 md:grid-cols-2':'hidden'} hidden={view!=='running'}>
      <div>
        <p className="text-xl font-bold" role="status">{prompt?'Step '+prompt.step+' · '+prompt.title:message}</p>
        <p>{prompt?.help}</p>
        <video ref={video} autoPlay playsInline muted className="my-2 max-h-80 w-full rounded-xl bg-slate-950 object-contain" style={{transform:'scaleX(-1)'}}/>
        {source&&<p className="mb-2 text-xs">{source}</p>}
        {prompt&&<p className={'rounded-xl p-3 font-semibold '+(prompt.issue?'bg-amber-100 text-amber-950':'bg-blue-100 text-blue-950')}>{prompt.metrics?.reason||prompt.feedback}</p>}
      </div>
      {prompt?.metrics&&<Readings values={prompt.metrics}/>}
    </div>
  </div>
}
