import {checkPairing} from './pairing'
import {purgeExcept} from './volunteers'
import {beginLive,openGuide,clearTrial,show,pilot} from './app'

const el=id=>document.getElementById(id)
const text=(id,message)=>{el(id).textContent=message}
const home=()=>navigator.standalone===true || matchMedia('(display-mode: standalone)').matches
const ipad=()=>/iPad/.test(navigator.userAgent)||(/Macintosh|MacIntel/.test(navigator.userAgent+' '+navigator.platform)&&navigator.maxTouchPoints>1)
const installed=()=>home()&&ipad()
const date=new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'})
const landscape=()=>matchMedia('(orientation:landscape)').matches
let serial=0, locked=false, paired=false, orientation, beat, deadline

function label(){
  text('startLabel', locked?'Test my face':!home()?'Install on iPad':paired?'Start station test':'Pair iPad')
}
function step(value){
  for(const name of ['install','pair','lock']){
    el('step-'+name).setAttribute('aria-pressed',String(name===value))
    el('panel-'+name).hidden=name!==value
  }
  if(value!=='pair')el('pairCode').value=''
  window.scrollTo(0,0)
}
function controls(id,caption,handle){
  const button=el(id)
  button.textContent=caption
  button.hidden=false
  button.onclick=handle
}
function pairing(){
  step('pair')
  if(!installed()){
    text('pairState','Open the iPad Home Screen app')
    text('pairHint','Add this page to the Home Screen in Safari on the branch iPad. Open the new Punch Station icon to enter your setup code.')
    controls('pairAction','Show installation steps',()=>step('install'))
    return
  }
  void connect()
}
function lockPanel(){
  step('lock')
  text('lockHint',paired?'Stay with the iPad. Leave the app to restore setup after the test.':'Pair the iPad from its Home Screen icon to test the lock.')
  controls('beginStation',paired?'Start station test':'Go to pairing',paired?begin:pairing)
}
async function connect(redeem=false,goToLock=false){
  if(!installed()||locked)return
  const value=el('pairCode').value.toUpperCase().replace(/[\s-]/g,'')
  if(redeem&&!/^[0-9A-F]{16}$/.test(value)){
    text('pairHint','Enter all 16 characters of the setup code, including any zeros.')
    return
  }
  const id=++serial
  el('pairCode').value=''
  for(const key of ['pairAction','pairDate','codeInput'])el(key).hidden=true
  text('pairHint','')
  text('pairState','Checking this iPad…')
  paired=false
  label()
  try{
    const status=await checkPairing(redeem?value:undefined)
    if(id!==serial||document.hidden)return
    if(status.active){
      paired=true
      label()
      text('pairState','This iPad is paired')
      el('pairDate').hidden=false
      text('pairDate','Renew by '+date.format(Date.parse(status.expires))+' Manila time')
      text('pairHint','HR can renew or release this pairing in Attendance Devices. Keep the regular clock in service.')
      controls('pairAction','Continue to lock test',lockPanel)
      if(goToLock&&!el('guide').hidden)lockPanel()
    }else{
      void purgeExcept([]).catch(()=>{})
      text('pairState',redeem?'Code invalid or expired':'Ready for a setup code')
      text('pairHint','On a separate device, ask HR to open Payroll → Attendance Devices & Punch Station → Gootopia MOA and generate a code. The code expires in 10 minutes.')
      el('codeInput').hidden=false
      controls('pairAction','Pair this iPad',()=>connect(true))
    }
  }catch{
    if(id!==serial)return
    text('pairState','Could not confirm this iPad')
    text('pairHint','Check Wi-Fi and local storage, then check the pairing again before requesting a new code.')
    controls('pairAction','Check again',pairing)
  }
}
function leave(){
  pilot.hide()
  serial++
  clearTimeout(beat)
  clearTimeout(deadline)
  locked=false
  paired=false
  el('pairCode').value=''
  el('lockStatus').hidden=true
  document.body.classList.remove('station-only')
  text('stationIntro','Scan your employee ID or use your six-digit PIN on a paired station.')
  label()
}
function stop(message){
  pilot.hide()
  if(!locked)return
  serial++
  clearTimeout(beat)
  clearTimeout(deadline)
  clearTrial()
  text('pauseReason',message)
  text('lockStatus','Paused')
  show('stopped')
}
function track(status,id){
  clearTimeout(deadline)
  void pilot.sync()
  const remaining=Date.parse(status.expires)-Date.parse(status.serverTime)
  deadline=setTimeout(()=>{if(id===serial)stop('The pairing expired. Ask HR to pair the iPad again.')},Math.min(86400000,remaining))
  beat=setTimeout(async()=>{
    if(!locked||id!==serial)return
    try{
      const next=await checkPairing()
      if(id!==serial)return
      if(next.active)track(next,id)
      else {void purgeExcept([]).catch(()=>{});stop('The iPad pairing is no longer active.')}
    }catch{if(id===serial)stop('The pairing could not be verified. Check your connection.')}
  },45000)
}
async function begin(){
  if(!paired||!installed()||locked)return pairing()
  const id=++serial
  el('beginStation').disabled=true
  text('lockHint','Checking this iPad…')
  try{
    const status=await checkPairing()
    if(id!==serial||document.hidden||el('guide').hidden||el('panel-lock').hidden)return
    if(!status.active)throw new Error('Inactive pairing')
    locked=true
    orientation=landscape()
    document.body.classList.add('station-only')
    text('stationIntro','Face pilot only. Use the regular HRIS clock for attendance.')
    text('lockStatus','Station test')
    el('lockStatus').hidden=false
    label()
    clearTrial()
    track(status,id)
  }catch{
    if(id!==serial)return
    paired=false
    label()
    lockPanel()
    text('lockHint','Recheck the iPad pairing and Wi-Fi.')
  }finally{el('beginStation').disabled=false}
}
export function setup(){
  document.body.classList.toggle('installed',home())
  label()
  el('how').onclick=()=>{openGuide();step('install')}
  el('live').onclick=()=>{
    if(locked)return beginLive()
    openGuide()
    if(paired)return lockPanel()
    if(home())pairing()
    else step('install')
  }
  el('step-install').onclick=()=>step('install')
  el('step-pair').onclick=pairing
  el('step-lock').onclick=lockPanel
  el('pairCode').addEventListener('keydown',e=>{if(e.key==='Enter'&&!el('codeInput').hidden)void connect(true)})
  el('closeGuide').onclick=()=>{serial++;el('pairCode').value='';clearTrial()}
  window.addEventListener('pagehide',leave)
  window.addEventListener('resize',()=>{
    if(locked&&landscape()!==orientation)stop('The screen rotated. Turn off Motion in Guided Access and try again.')
  })
  window.addEventListener('offline',()=>stop('Wi-Fi disconnected. Reconnect before restarting the test.'))
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)leave()
    else if(installed()&&!el('guide').hidden&&(!el('panel-lock').hidden||!el('panel-pair').hidden)){
      const returnToLock=!el('panel-lock').hidden
      step('pair')
      void connect(false,returnToLock)
    }
  })
}
