import {pilotRequest,referenceKey} from './pairing'

const by=id=>document.getElementById(id)
const manila=stamp=>new Date(stamp).toLocaleString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
const set=(id,value)=>{by(id).textContent=value}
const locked=()=>document.body.classList.contains('station-only')&&!document.hidden

// Only authenticated ciphertext and an opaque slot ID go into this database.
// The other share lives in a separate server table until withdrawal or expiry.
async function vault(mode,work){
  const db=await new Promise((resolve,reject)=>{
    const r=indexedDB.open('moa-local-references',1)
    r.onupgradeneeded=()=>r.result.createObjectStore('sealed')
    r.onsuccess=()=>resolve(r.result)
    r.onerror=r.onblocked=()=>reject(Error('Local storage unavailable'))
  })
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('sealed',mode)
      const req=work(tx.objectStore('sealed'))
      tx.oncomplete=()=>resolve(req?.result)
      tx.onabort=tx.onerror=()=>reject(Error('Local reference unavailable'))
    })
  }finally{db.close()}
}
export async function purgeExcept(slots){
  const retain=new Set(slots)
  return vault('readwrite',store=>{
    const cursor=store.openCursor()
    cursor.onsuccess=()=>{
      const row=cursor.result
      if(row){if(!retain.has(row.key))row.delete();row.continue()}
    }
  })
}
async function seal(s){
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},s.key,s.reference)
  if(!s.key)throw Error('Cancelled')
  await vault('readwrite',store=>store.put({iv,ciphertext},s.slot))
}
async function read(s){
  const item=await vault('readonly',store=>store.get(s.slot))
  if(!item)throw Error('Missing reference')
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:item.iv},s.key,item.ciphertext)
  const vector=new Float32Array(data)
  if(vector.length!==128||!vector.every(Number.isFinite)||!vector.some(Boolean)){
    vector.fill(0)
    throw Error('Bad reference')
  }
  return vector
}

export function volunteers({show,home,scan}){
  let pilot,session,timer,revision=0
  const intro=by('stationIntro').textContent
  const current=s=>s===session && locked()
  function wipe(s){
    s.reference?.fill(0)
    s.reference=null
    s.proof=null
    s.key=null
  }
  function reset(){
    clearTimeout(timer)
    const old=session
    session=undefined
    if(old){
      wipe(old)
      if(old.ticket&&!old.saving)void pilotRequest('cancel',old.ticket).catch(()=>{})
    }
    by('vCode').value=''
    by('vBack').disabled=false
    by('vAgree').checked=false
    by('vAction').onclick=null
    set('vID','')
    set('vError','')
  }
  function hide(paused=false){
    revision++
    pilot=null
    by('vOptions').hidden=true
    by('vHold').hidden=!paused
    by('stationIntro').hidden=paused
    set('stationIntro',intro)
    by('welcome').classList.remove('withPilot')
  }
  // Pause only volunteer work. A hold must never act like an unpair or
  // revoke surviving profiles. Operators may still run local camera checks.
  function hold(){
    hide(true)
    if(session)home()
  }
  async function sync(){
    if(!locked())return hide()
    const run=++revision
    try{
      const state=await pilotRequest('status')
      if(run!==revision||!locked())return
      const slots=state.ok?state.slots:[]
      if(!Array.isArray(slots))throw Error('Invalid response')
      if(state.paused){
        hold()
        await purgeExcept(slots)
        return
      }
      // Do not remove a just-issued slot using an older status response.
      if(session?.starting)return
      if(session&&(!state.ok||session.slot&&!slots.includes(session.slot)))home()
      await purgeExcept(slots)
      if(run!==revision||!locked())return
      if(!state.ok)return hide()
      pilot=state
      by('vHold').hidden=true
      by('stationIntro').hidden=false
      set('stationIntro','Use the regular clock first. Then test your clock-in or clock-out here.')
      by('vOptions').hidden=false
      by('welcome').classList.add('withPilot')
    }catch{
      if(run!==revision)return
      if(session)home()
      hide()
    }
  }
  function panel(s,title,message,caption,fn,expires=30000,state=''){
    if(!current(s))return
    by('vPanel').dataset.state=state
    show('vPanel')
    set('vHeading',title);set('vMessage',message)
    const button=by('vAction')
    button.disabled=false
    button.hidden=!fn
    button.onclick=fn
    set('vAction',caption)
    set('vBack',fn?'Cancel':'Done')
    clearTimeout(timer)
    timer=setTimeout(home,expires)
  }
  function finish(s,title,message,displayId,state='failure'){
    if(!current(s))return
    if(s.ticket&&!s.saving)void pilotRequest('cancel',s.ticket).catch(()=>{})
    s.ticket=null
    s.starting=false
    wipe(s)
    set('vID',displayId?displayId.slice(0,4)+' '+displayId.slice(4):'')
    panel(s,title,message,'',null,displayId?30000:11000,state)
  }
  function start(enroll){
    if(!pilot||!locked()||session)return
    reset()
    session={enroll,errors:0}
    set('vTitle',enroll?'Enroll with HR':'Test clock-in or out')
    set('vLabel',enroll?'12-digit code from HR':'Your 8-digit test ID')
    by('vCode').maxLength=enroll?12:8
    set('vPolicy',enroll?'The camera takes live images for this optional test. Only an encrypted face reference stays on this iPad. HR can remove you at any time.':'The camera takes live images to match your test profile on this iPad. No photo is saved or sent to HR.')
    set('vUntil','HR can compare test times, duration and retries with attendance until '+manila(pilot.until)+' Manila time. Use the regular clock for pay.')
    set('vChoice',enroll?'I received the notice and choose to enroll.':'I choose to make a test punch.')
    by('vGo').disabled=true
    show('vJoin')
    timer=setTimeout(home,90000)
  }
  function valid(){
    return session&&!session.starting&&by('vAgree').checked&&new RegExp('^[0-9]{'+(session.enroll?12:8)+'}$').test(by('vCode').value)
  }
  async function begin(){
    const s=session
    if(!s||!current(s)||!valid())return
    revision++
    s.starting=true
    by('vGo').disabled=true
    set('vError','Checking the code…')
    const code=by('vCode').value
    by('vCode').value=''
    try{
      const result=await pilotRequest(s.enroll?'enroll':'punch',null,code,true)
      if(!current(s)){
        if(result.ok)void pilotRequest('cancel',result.ticket).catch(()=>{})
        return
      }
      if(result.paused)return hold()
      if(!result.ok){
        set('vError','Check the code with HR. After five misses, wait one minute.')
        s.starting=false
        return
      }
      s.ticket=result.ticket
      s.slot=result.slot
      s.action=result.action
      if(!s.ticket||!s.slot||!(s.enroll?s.action==='enroll':['in','out'].includes(s.action)))throw Error()
      const key=await referenceKey(s.slot,result.share)
      if(!current(s))return
      s.key=key
      if(!s.enroll){
        const template=await read(s)
        if(!current(s)){template.fill(0);return}
        s.reference=template
        s.key=null
      }
      revision++
      s.starting=false
      ready(s)
    }catch{
      finish(s,'Check with HR','The test profile is unavailable. Check Wi-Fi and use the usual clock. HR can re-enroll you if needed.')
    }
  }
  function ready(s){
    panel(s,s.enroll?'Set up your test face':'Test clock-'+s.action,
      'Stay alone in the frame. Follow two arrows with your head. Face forward between turns, then blink once with both eyes. The chime means you can open your eyes.',
      'Start face check',()=>{
        if(!current(s))return
        clearTimeout(timer)
        scan({creating:s.enroll,live:true,reference:s.reference,present:()=>current(s),
          failed:message=>failed(s,message),
          passed:vector=>{
            if(!current(s))return
            if(s.enroll)s.reference=vector.slice()
            else {s.reference.fill(0);s.reference=null}
            // Only the current local match can confirm this exact server ticket.
            // No biometric material is included in the confirmation.
            const proof=s.proof={ticket:s.ticket,action:s.action,slot:s.slot,at:performance.now(),wall:Date.now()}
            panel(s,s.enroll?'Save test profile?':'Confirm test clock-'+s.action+'?',
              s.enroll?'This profile is for the MOA trial only. You will get a private test ID.':'Face matched for this test. Keep using the official clock.',
              s.enroll?'Save test profile':'Confirm test clock-'+s.action,()=>confirm(s,proof),20000,'success')
          }})
      })
  }
  function failed(s,message){
    if(!current(s))return
    if(++s.errors>=2)return finish(s,'Check paused',message+' Use the regular clock and ask HR for help.')
    panel(s,'One retry available',message,'Try again',async()=>{
      by('vAction').disabled=true
      try{
        const result=await pilotRequest('retry',s.ticket)
        if(!current(s))return
        if(result.paused)return hold()
        if(!result.ok)throw Error()
        if(current(s))ready(s)
      }catch{finish(s,'Test paused','Check with HR and use the regular clock.')}
    },30000,'failure')
  }
  async function confirm(s,proof){
    if(!current(s)||s.saving||proof!==s.proof)return
    s.proof=null
    if(!proof||!s.ticket||proof.ticket!==s.ticket||proof.slot!==s.slot||proof.action!==s.action||
       performance.now()-proof.at>=20000||Date.now()-proof.wall>=20000||Date.now()<proof.wall)
      return finish(s,'Check expired','Start a new face check. No test punch was saved.')
    s.saving=true
    clearTimeout(timer)
    timer=setTimeout(home,30000)
    by('vAction').disabled=true
    set('vAction','Saving…')
    by('vBack').disabled=true
    try{
      if(s.enroll)await seal(s)
      wipe(s)
      if(!current(s))return
      const result=await pilotRequest('confirm',s.ticket)
      if(!current(s))return
      if(result.paused)return hold()
      if(!result.ok||result.action!==s.action||!result.recorded)throw Error()
      if(s.enroll)finish(s,'Your private test ID','Remember this number for test punches. Tap Done before leaving. Use the regular clock for work.',result.testId,'success')
      else finish(s,'Test clock-'+s.action+' saved',manila(result.recorded)+' Manila time. Official attendance and pay were unchanged.',null,'success')
    }catch{
      finish(s,'No confirmation','Ask HR to check test activity before trying again. Use the regular clock for attendance.')
    }finally{by('vBack').disabled=false}
  }
  by('vEnroll').onclick=()=>start(true)
  by('vPunch').onclick=()=>start(false)
  by('vGo').onclick=begin
  by('vCancel').onclick=by('vBack').onclick=home
  by('vCode').oninput=by('vAgree').onchange=()=>{by('vGo').disabled=!valid()}
  return {reset,hide,sync,get active(){return !!session}}
}
