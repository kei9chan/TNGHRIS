import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Action,actions,labels,capture,enqueue,queued,removeQueued,stationRpc,StationRejection} from '../../services/punchStation';
import { BarcodeScanner, ScanIcon, sampleBadge } from '../../punch-station/BarcodeScanner';
import { checkPhoto, preparePhotoCheck, type PhotoCheck } from '../../punch-station/photoCheck';
import { submitCapture } from '../../punch-station/photoAudit';
import './punchStation.css';
type Mode='scan'|'photo'|'standby'|'employee'|'pin'|'action'|'supervisor'|'busy'|'result'|'error';
const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
const unavailable='The camera is unavailable. No punch was saved. Try again or ask your supervisor for help.';
export default function PunchStation(){
 const video=useRef<HTMLVideoElement>(null);const stream=useRef<MediaStream|null>(null);const lock=useRef(false);const syncLock=useRef(false);
 const [token,setToken]=useState(()=>localStorage.getItem('punch-device')||'');const [pair,setPair]=useState('');
 const [device,setDevice]=useState<any>(()=>{try{return JSON.parse(localStorage.getItem('punch-device-info')||'null');}catch{return null;}});
 const [offlineReady,setOfflineReady]=useState(false);
 const [online,setOnline]=useState(false);const [clock,setClock]=useState(new Date());const [mode,setMode]=useState<Mode>('standby');const [message,setMessage]=useState('');const [camera,setCamera]=useState(false);const [pending,setPending]=useState(0);
 const [employee,setEmployee]=useState('');const [pin,setPin]=useState('');const [supervisor,setSupervisor]=useState(false);const [auth,setAuth]=useState<any>(null);const [badge,setBadge]=useState('');const [alpha,setAlpha]=useState(false);
 // The scanner owns its camera and releases it before photo capture.
 useEffect(()=>{if(mode==='action'&&(!auth||auth.requiresClock))preparePhotoCheck();},[mode,auth]);
 const [photoAction,setPhotoAction]=useState<Action|null>(null);
 const [seconds,setSeconds]=useState(0);
 // Match the guide to the actual video, including iPad rotation and letterboxing.
 const [{width,height},setVideoSize]=useState({width:0,height:0});
 const fitGuide=(screen:HTMLVideoElement)=>setVideoSize({width:screen.videoWidth,height:screen.videoHeight});
 const radius=Math.min(width*.38,height*.285);
 const requestId=useRef(0);
 const cameraTimer=useRef<number|undefined>(undefined);
 const shutdown=useCallback(()=>{
   requestId.current++;
   window.clearTimeout(cameraTimer.current);
   stream.current?.getTracks().forEach(t=>{t.onended=null;t.stop();});
   stream.current=null;
   if(video.current)video.current.srcObject=null;
   setCamera(false);setPhotoAction(null);setSeconds(0);
 },[]);
 const reset=useCallback(()=>{shutdown();setMode('standby');setEmployee('');setPin('');setAlpha(false);setAuth(null);setBadge('');setSupervisor(false);setMessage('');lock.current=false;},[shutdown]);
 const cameraFailure=useCallback((id:number,message=unavailable)=>{
   if(id!==requestId.current)return;
   shutdown();setMessage(message);setMode('error');lock.current=false;
 },[shutdown]);
 const startCamera=async(id:number,previewOnly=false)=>{
   if(document.hidden||!navigator.mediaDevices?.getUserMedia)throw Error(unavailable);
   cameraTimer.current=window.setTimeout(()=>cameraFailure(id),18000);
   const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:640,height:480},audio:false});
   if(id!==requestId.current||document.hidden){media.getTracks().forEach(t=>t.stop());return false;}
   stream.current=media;
   const screen=video.current,track=media.getVideoTracks()[0];
   if(!screen||!track||track.getSettings?.().facingMode==='environment')throw Error(unavailable);
   track.onended=()=>cameraFailure(id);
   screen.srcObject=media;
   await screen.play();
   if(id!==requestId.current||document.hidden)return false;
   if(screen.srcObject!==media||track.readyState!=='live'||screen.paused)throw Error(unavailable);
   fitGuide(screen);setCamera(true);
   if(previewOnly){
     window.clearTimeout(cameraTimer.current);
     cameraTimer.current=window.setTimeout(shutdown,10000);
   }
   return true;
 };
 const health=useCallback(async()=>{if(!token)return;try{const d=await stationRpc('punch_station_status',{p_device_token:token});setDevice(d);localStorage.setItem('punch-device-info',JSON.stringify(d));setOnline(true);}catch{setOnline(false);}},[token]);
 useEffect(()=>{const timer=setInterval(()=>setClock(new Date()),1000);return()=>clearInterval(timer);},[]);
 // Stop a pending permission request or countdown on handoff. A completed
 // capture still finishes its existing encrypted queue / submission path.
 const saving=useRef(false);
 useEffect(()=>{
   const leave=()=>{if(!saving.current)reset();else shutdown();};
   const hide=()=>{if(document.hidden)leave();};
   document.addEventListener('visibilitychange',hide);
   window.addEventListener('pagehide',leave);
   return()=>{document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',leave);shutdown();};
 },[reset,shutdown]);
 useEffect(()=>{void health();const timer=setInterval(health,15000);window.addEventListener('online',health);const off=()=>setOnline(false);window.addEventListener('offline',off);return()=>{clearInterval(timer);window.removeEventListener('online',health);window.removeEventListener('offline',off);};},[health]);
 useEffect(()=>{if(mode==='busy'||mode==='standby'||mode==='photo'||mode==='scan')return;const timer=setTimeout(reset,mode==='error'?6500:mode==='result'?4500:60000);return()=>clearTimeout(timer);},[mode,employee,pin,reset]);
 useEffect(()=>{navigator.serviceWorker?.register('/punch-station/sw.js',{scope:'/punch-station/'}).then(async()=>{const r=await navigator.serviceWorker.ready;const channel=new MessageChannel();channel.port1.onmessage=e=>setOfflineReady(e.data===true);r.active?.postMessage({type:'PREPARE',urls:performance.getEntriesByType('resource').map(e=>e.name).filter(u=>u.startsWith(location.origin+'/assets/')&&/\.(js|css)$/.test(u))},[channel.port2]);}).catch(()=>{});void queued().then(r=>setPending(r.length)).catch(()=>setMessage('Local storage unavailable. Contact your supervisor.'));},[]);
 const sync=useCallback(async()=>{if(!online||syncLock.current||lock.current)return;syncLock.current=true;try{for(const row of await queued()){const {localDeviceId,...payload}=row.payload;if(localDeviceId!==device?.deviceId)throw new Error('Pending captures belong to another device');await submitCapture(token,payload);await removeQueued(row.id);}setPending((await queued()).length);}catch{/* Keep evidence intact, including uncertain online submissions. */}finally{syncLock.current=false;}},[online,token,device?.deviceId]);
 useEffect(()=>{void sync();const timer=setInterval(sync,15000);return()=>clearInterval(timer);},[sync]);
 const identify=useCallback(async(card?:string)=>{
   if(lock.current||document.hidden)return;
   if(card?.toUpperCase()===sampleBadge){
     setMode('error');setMessage('Sample ID read. This test card cannot record attendance.');return;
   }
   lock.current=true;setMode('busy');setMessage('Checking credentials…');
   const id=++requestId.current;
   try{
     if(!online){
       if(!offlineReady||!card||!device||!(Date.parse(device.expiresAt)>Date.now()))throw new Error('Offline badge capture requires a previously authorized device. Contact your supervisor.');
       setBadge(card);setAuth(null);setMode('action');return;
     }
     const a=await stationRpc('punch_station_auth',{p_device_token:token,p_badge:card||null,p_employee_code:card?null:employee,p_pin:card?null:pin,p_supervisor:supervisor});
     if(id!==requestId.current||document.hidden)return;
     setPin('');setAuth(a);setBadge(card||'');setMode(a.supervisor?'supervisor':'action');
   }catch(e){if(id===requestId.current){setMessage((e as Error).message);setMode('error');}}
   finally{if(id===requestId.current)lock.current=false;}
 },[online,offlineReady,device,token,employee,pin,supervisor]);
 useEffect(()=>{if(mode!=='standby'||!token)return;let buffer='';let last=0;const onKey=(e:KeyboardEvent)=>{if(e.target instanceof HTMLInputElement)return;if(Date.now()-last>1000)buffer='';last=Date.now();if(e.key==='Enter'&&buffer){e.preventDefault();const code=buffer;buffer='';if(/^[A-Za-z0-9_-]{8,128}$/.test(code))void identify(code);}else if(/^[A-Za-z0-9_-]$/.test(e.key)){buffer=(buffer+e.key).slice(-128);}};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);},[mode,token,identify]);
 const punch=async(action:Action)=>{
   if(mode!=='action'||lock.current||syncLock.current||document.hidden)return;
   lock.current=true;
   const attempt=++requestId.current;
   setPhotoAction(action);setMode('photo');
   let photo:string;
   let check:Promise<PhotoCheck>=Promise.resolve('unavailable');
   try{
     if(!await startCamera(attempt))return;
     const screen=video.current!;
     const initial=screen.currentTime;
     for(const value of [2,1]){
       setSeconds(value);
       await wait(1000);
       if(attempt!==requestId.current||document.hidden)return;
     }
     const track=stream.current?.getVideoTracks()[0];
     if(!track||track.muted||screen.paused||screen.currentTime<=initial||screen.srcObject!==stream.current)throw Error(unavailable);
     photo=await capture(screen,frame=>{check=checkPhoto(frame);});
     if(attempt!==requestId.current||document.hidden)return;
   }catch(e){
     const denied=(e as Error).name==='NotAllowedError';
     cameraFailure(attempt,denied?'Camera access was denied. Allow camera access on this iPad or ask your supervisor. No punch was saved.':unavailable);
     return;
   }
   shutdown();saving.current=true;setMode('busy');setMessage('Photo taken. Saving attendance…');
   try{
     const id=crypto.randomUUID();
     const capturedAt=new Date().toISOString();
     const payload={p_id:id,p_ticket:auth?.ticket||null,p_action:action,p_photo:photo,p_captured_at:capturedAt,p_offline_badge:auth?null:badge,localPhotoAudit:device?.moaMatching===true,p_photo_check:await check};
 await enqueue(id,{...payload,localDeviceId:device?.deviceId});setPending((await queued()).length);
 if(auth){try{const saved=await submitCapture(token,payload);await removeQueued(id);if(saved.status!=='Accepted')setMessage('Captured and synced. Pending HR verification.');else setMessage(`${labels[action]} saved at ${new Date(saved.timestamp).toLocaleTimeString('en-PH',{timeZone:'Asia/Manila'})}. Your attendance photo was saved.`);}catch(e){if(e instanceof StationRejection){await removeQueued(id);throw e;}setMessage('Captured on this tablet. Save not confirmed — pending sync and verification. Do not punch again.');}}
 else setMessage('Captured on this tablet. Pending sync and HR verification. Do not punch again.');
 setPending((await queued()).length);setMode('result');
 }catch(e){setMessage((e as Error).message);setMode('error');}finally{saving.current=false;lock.current=false;}};
 const supervisorAction=async(action:string,fn:()=>unknown)=>{
   shutdown();
   const id=requestId.current;
   try{
     await stationRpc('punch_station_supervisor_action',{p_device_token:token,p_ticket:auth?.ticket,p_action:action});
     if(id===requestId.current&&!document.hidden)await fn();
   }catch(e){if(id===requestId.current){shutdown();setMessage((e as Error).message);setMode('error');}}
 };
 const preview=async()=>{
   const id=requestId.current;
   try{await startCamera(id,true);}catch{cameraFailure(id,'Camera test unavailable. Check permissions and try again.');}
 };
 const key=(value:string)=>{if(value==='Enter'){if(mode==='employee'){setMode('pin');setAlpha(false);}else void identify();return;}const setter=mode==='employee'?setEmployee:setPin;setter(v=>value==='Clear'?'':value==='⌫'?v.slice(0,-1):(v+value).slice(0,mode==='employee'?40:supervisor?12:6));};
 const usePin=()=>{setSupervisor(false);setMode('employee');};
 return <main className="punch-station"><header><div><strong>Punch Station</strong><small>{device?.name||'TNG HRIS'}</small></div><div className={online?'ps-online':'ps-offline'}>{online?'● System Online':'● Offline / connection unverified'}<small>{pending} capture(s) pending sync · {offlineReady?'Offline prepared':'Preparing offline mode'}</small></div><div><strong>{clock.toLocaleTimeString('en-PH',{timeZone:'Asia/Manila'})}</strong><small>{clock.toLocaleDateString('en-PH',{timeZone:'Asia/Manila',weekday:'long',month:'short',day:'numeric'})}</small></div></header>
 {token&&mode==='scan'?<BarcodeScanner onRead={identify} onClose={reset} onPin={online?usePin:undefined}/>:<section className="ps-body">
 <div className="ps-camera">
   <div className="ps-preview">
     <video ref={video} autoPlay muted playsInline aria-label="Front camera preview" onResize={e=>fitGuide(e.currentTarget)} />
     {camera&&radius>0&&<svg className="ps-frame" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
       <ellipse cx={width/2} cy={height/2} rx={radius} ry={radius*4/3} fill="none" stroke="#fffc" strokeWidth="3" vectorEffect="non-scaling-stroke"/>
     </svg>}
   </div>
   {camera?<div className="ps-caption">{supervisor?'Preview only · No photo saved':'Keep your face inside the oval'}</div>:
    <div className="ps-notice">
      <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 6h3l2-3h6l2 3h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><circle cx="12" cy="12.5" r="4"/>
      </svg>
      {!token?<><strong>Employee ID or PIN</strong><p>Live attendance station</p><span>Every punch includes a photo. At Gootopia MOA, AI compares it with an approved profile photo for HR review.</span></>:supervisor?<strong>Camera off</strong>:
       <><strong>One photo per punch</strong>
        <p id="ps-photo-notice">We take your photo for attendance at clock-in, clock-out and breaks, whether you scan or use a PIN.</p>
        <p id="ps-monitor"> {device?.moaMatching?'AI compares ID and PIN punch photos with your HR-approved profile photo when available. HR reviews flagged or incomplete checks.':'AI checks for missing or multiple faces when available. HR can review flagged photos.'}</p>
        <span>Only authorized staff can view your photo. No video is saved. AI flags never change pay or attendance.</span>
        <b>Clock only for yourself.</b></>}
    </div>}
 </div>
 <div className="ps-controls">
 {!token?<><h1>Set up this tablet</h1><p>In Safari, tap Share → Add to Home Screen. Open the new icon, then enter the pairing credential from Payroll → Punch Station Settings.</p><input aria-label="Device pairing token" type="password" value={pair} onChange={e=>setPair(e.target.value)} autoComplete="off"/><button onClick={async()=>{try{const d=await stationRpc('punch_station_status',{p_device_token:pair});setDevice(d);localStorage.setItem('punch-device-info',JSON.stringify(d));localStorage.setItem('punch-device',pair);setToken(pair);setPair('');}catch(e){setMessage((e as Error).message);}}}>Connect Punch Station</button>
  {localStorage.getItem('punch-device')&&<button className="ps-secondary" onClick={()=>{setToken(localStorage.getItem('punch-device')||'');setPair('');reset();}}>Back to paired station</button>}<p>{message}</p></>:
 mode==='standby'?<>
   <h1>Ready to punch?</h1>
   <p>Scan your employee ID. If you left it at home, enter your employee number and six-digit PIN.</p>
   {!online&&<p className="ps-warning">Offline captures require sync and HR verification. PIN fallback is unavailable.</p>}
   <button className="ps-scan-start" aria-describedby="ps-photo-notice ps-monitor" onClick={()=>setMode('scan')}><ScanIcon/>Scan ID barcode</button>
   <button className="ps-pin-start" aria-describedby="ps-photo-notice ps-monitor" disabled={!online} onClick={usePin}>Forgot your ID? Use PIN</button>
   <div className="ps-device-actions">
     <button className="ps-secondary" disabled={!online} onClick={()=>{setSupervisor(true);setMode('employee');}}>Supervisor access</button>
     <button className="ps-secondary" onClick={()=>{reset();setToken('');setOnline(false);}}>Enter HR device pairing</button>
   </div>
 </>:
 mode==='employee'||mode==='pin'?<><h2>{supervisor?'Supervisor access':'Employee verification'}</h2><p>{mode==='employee'?'Enter your employee number':supervisor?'Enter separate 8–12 digit supervisor PIN':'Enter your personal 6-digit PIN'}</p><output>{mode==='employee'?employee||'Employee ID':'●'.repeat(pin.length)||'PIN'}</output><div className={'ps-keypad '+(alpha?'ps-alpha':'')}>{(alpha?'ABCDEFGHIJKLMNOPQRSTUVWXYZ-_'.split(''):['1','2','3','4','5','6','7','8','9','Clear','0','⌫']).map(k=><button key={k} onClick={()=>key(k)}>{k}</button>)}</div>{mode==='employee'&&<button className="ps-secondary" onClick={()=>setAlpha(!alpha)}>{alpha?'123':'ABC'}</button>}<button disabled={mode==='employee'?!employee:supervisor?pin.length<8:pin.length!==6} onClick={()=>key('Enter')}>Enter</button><button className="ps-secondary" onClick={reset}>Cancel</button></>:
 mode==='action'?<>
   <h1>{auth?`Hello, ${auth.name}`:'Offline badge capture'}</h1>
   {auth&&(!auth.requiresClock||!actions(auth.state).length)?<p>No clock action is required. Contact your supervisor if this is unexpected.</p>:<>
     <p className="ps-alert">Lower your ID and look at the camera. Your photo will be taken after a 2-second countdown.</p>
     {!auth&&<p>This punch needs HR verification after sync.</p>}
     {(auth?actions(auth.state):Object.keys(labels) as Action[]).map(a=><button key={a} aria-describedby="ps-photo-notice ps-monitor" onClick={()=>punch(a)}>{labels[a]}</button>)}
   </>}
   <button className="ps-secondary" onClick={reset}>Cancel</button>
 </>:
 mode==='photo'?<>
   <p className="ps-action">{photoAction&&labels[photoAction]}</p>
   <h1>Look at the camera</h1>
   <p role="status" className="ps-countdown">{seconds?`Photo in ${seconds}…`:'Starting the front camera…'}</p>
   <button className="ps-secondary" onClick={reset}>Cancel punch</button>
 </>:
 mode==='supervisor'?<><h1>Supervisor access active</h1><p>{camera?'Preview on':'Camera off'} · {online?'Online':'Offline'}</p><p>For corrections or employee information, use your authorized HRIS account on your own device.</p><button onClick={()=>camera?shutdown():supervisorAction("Camera test",preview)}>{camera?'Stop preview':'Camera test · 10-second preview only'}</button><button onClick={()=>supervisorAction("Reconnect kiosk",health)}>Reconnect kiosk</button><button onClick={()=>supervisorAction("Exit supervisor mode",reset)}>Exit supervisor mode</button></>:
 <div role={mode==='error'?'alert':'status'} aria-live="polite"><h1>{mode==='busy'?'Please wait…':mode==='error'?(supervisor?'Supervisor action unavailable':'Punch not completed'):message.startsWith('Captured')?'Pending confirmation':'Saved'}</h1><p>{message}</p>{mode==='error'&&<button className="ps-secondary" onClick={reset}>Try again</button>}</div>}
 </div></section>}<footer>If the tablet or camera fails, contact your supervisor for the manual attendance log.</footer></main>;
}
