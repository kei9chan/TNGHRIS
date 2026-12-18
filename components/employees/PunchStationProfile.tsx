import React,{useEffect,useRef,useState} from 'react'
import {channelRpc} from '../../services/attendanceChannels'

const states={
  closed:['Enrollment closed','HR will open registration after the iPad checks. You can try the camera now.'],
  outside:['MOA staff only','This pilot is for eligible Gootopia MOA employees. You can still try the camera.'],
  paused:['Pilot paused','Wait for HR to resume the pilot before using the iPad.'],
  full:['Pilot full','All ten places are taken. Check again when a place opens.'],
  open:['Ready to request','Ask HR to meet you at the MOA iPad. Participation is optional.'],
  requested:['Request sent','Your name is on the HR list. Meet HR at the paired iPad to finish.'],
  invited:['Ready to scan','On the paired iPad, tap Enroll with HR. Enter the one-time code from HR and follow the camera prompts.'],
  scanning:['Scan in progress','Finish the live scan on the iPad, then refresh here.'],
  enrolled:['Enrolled for testing','At the paired iPad, choose Volunteer test clock. Enter your private test ID and follow the camera prompts.'],
}
type Setup={face:keyof typeof states;pending:boolean;hasPin:boolean;enabled:boolean;until:string|null}
type Action='status'|'request'|'cancel'|'pin'
const primary='inline-flex items-center justify-center rounded-xl bg-indigo-700 text-white min-h-11 px-4 font-semibold hover:bg-indigo-800 disabled:opacity-50'
const link='min-h-11 font-semibold text-indigo-700 dark:text-indigo-200 underline underline-offset-4 disabled:opacity-50'
const field='mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-slate-950 tracking-widest'
export default function PunchStationProfile(){
  const [setup,setSetup]=useState<Setup>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [pin,setPin]=useState('')
  const [confirm,setConfirm]=useState('')
  const [editing,setEditing]=useState(false)
  const [saved,setSaved]=useState(false)
  const serial=useRef(0)
  const panel=useRef<HTMLElement>(null)
  function clear(){setPin('');setConfirm('');setEditing(false)}
  async function run(action:Action='status'){
    const id=++serial.current
    setBusy(true);setError('');setSaved(false)
    if(action==='pin')clear()
    try{
      const next=await channelRpc<Setup>('my_punch_station',{p_action:action,p_pin:action==='pin'?pin:null})
      if(id!==serial.current)return
      if(!next||!Object.hasOwn(states,next.face))throw Error()
      setSetup(next)
      if(next.hasPin)clear()
      setSaved(action==='pin')
    }catch{
      if(id===serial.current){
        setSetup(undefined);clear()
        setError(action==='pin'?'Could not confirm your PIN. Refresh to check its status before trying again.':'Could not check Punch Station access. Refresh or ask HR for help.')
      }
    }finally{if(id===serial.current)setBusy(false)}
  }
  useEffect(()=>{
    void run()
    if(location.hash==='#punch-station')panel.current?.scrollIntoView({block:'start'})
    const hide=()=>{if(document.hidden)clear()}
    document.addEventListener('visibilitychange',hide)
    return ()=>{serial.current++;document.removeEventListener('visibilitychange',hide)}
  },[])
  useEffect(()=>{
    if(!setup?.until)return
    const ms=Date.parse(setup.until)-Date.now()
    if(ms<=0)return
    const timer=setTimeout(()=>void run(),ms+500)
    return ()=>clearTimeout(timer)
  },[setup])
  const valid=/^[0-9]{6}$/.test(pin)&&pin===confirm
  return <section id="punch-station" ref={panel} aria-labelledby="punch-heading" className="scroll-mt-24 rounded-2xl bg-white p-5 shadow-md dark:bg-slate-800 text-slate-900 dark:text-white">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 id="punch-heading" className="text-xl font-bold">Punch Station</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">Scan your HR-issued ID or use your employee number and PIN at a paired station. The face pilot remains separate.</p></div>
      <button className={link} disabled={busy} onClick={()=>void run()}>{busy?'Checking…':'Refresh status'}</button>
    </div>
    {error&&<p role="alert" className="mt-3 text-sm font-medium text-red-700 dark:text-red-300">{error}</p>}
    <div className="mt-4 grid gap-4 md:grid-cols-2">
      <div className="rounded-xl bg-indigo-50 p-4 text-indigo-950 space-y-3">
        <div className="flex flex-wrap items-center gap-2"><h3 className="font-bold">Face registration</h3>
          {setup&&<span role="status" className="rounded-full bg-white px-3 py-1 text-xs font-bold">{states[setup.face][0]}</span>}</div>
        {setup&&<p className="text-sm">{states[setup.face][1]} {setup.until&&<strong>{setup.face==='invited'?'Code expires':'Pilot ends'} {new Date(setup.until).toLocaleString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})} Manila time.</strong>}</p>}
        {setup?.face==='open'&&<button className={primary} disabled={busy} onClick={()=>void run('request')}>Request face registration</button>}
        {setup?.pending&&<button className="min-h-11 font-semibold underline" disabled={busy} onClick={()=>void run('cancel')}>Cancel request</button>}
        <p className="text-sm">Registration uses a live scan with HR. The paired iPad keeps an encrypted face reference for future matches. Your profile photo is for visual review only.</p>
        <a href="/punch-station/?mode=profile" className={setup?.face==='open'?'inline-flex items-center min-h-11 font-semibold underline':primary}>Try face check</a>
        <p className="text-xs">Two temporary scans on this device. Nothing is uploaded or enrolled.</p>
      </div>
      <div className="order-first rounded-xl border border-slate-200 dark:border-slate-600 p-4 space-y-3">
        <h3 className="font-bold">Personal PIN · 6 digits</h3>
        <p className="text-sm">Each punch includes a photo. AI can flag photos with no face or multiple faces for authorized HR review. It does not check who you are.</p>
        {setup&&<>
          <p role="status" className="text-sm">{saved?'PIN saved. ':setup.hasPin?'PIN set. ':''}{!setup.enabled?'HR must enable badge and PIN access before use. ':''}{setup.hasPin?'For a reset, contact HR.':'Choose a private code. Your face pilot ID is separate.'}</p>
          {!setup.hasPin&&(!editing?<button className={primary} disabled={busy} onClick={()=>setEditing(true)}>Set my PIN</button>:
            <form onSubmit={e=>{e.preventDefault();if(valid&&!busy)void run('pin')}} className="space-y-2">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm">New PIN<input className={field} type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={pin} onChange={e=>setPin(e.target.value.replace(/[^0-9]/g,''))}/></label>
                <label className="text-sm">Confirm PIN<input className={field} type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={confirm} onChange={e=>setConfirm(e.target.value.replace(/[^0-9]/g,''))}/></label>
              </div>
              {confirm.length===6&&!valid&&<p role="alert" className="text-sm">Both entries must match and contain six digits.</p>}
              <div className="flex gap-4"><button className={primary} type="submit" disabled={!valid||busy}>Save PIN</button><button className={link} type="button" onClick={clear}>Cancel</button></div>
            </form>)}
        </>}
      </div>
    </div>
  </section>
}
