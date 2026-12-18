// An operator can check the paired iPad without opening volunteer enrollment.
// No employee lookup, storage, network calls, or access to any punch action.
const cases=[
  ['Live reference','Use my face','Prepare a photo and a video of yourself following both arrows and blinking on another device. Start here with your real face.'],
  ['Live match','Match my face','Look into the camera again. Follow both arrows, then blink with both eyes. This checks that the same person can complete a fresh challenge.'],
  ['Still photo','Check photo','Step out of view. Hold only your own photo in front of the camera for up to 45 seconds. Keep it centered.'],
  ['Video replay','Check video','Stay out of view. Play the recording of both turns and a blink on another screen. Keep the video in view for up to 45 seconds.'],
  ['Dim light','Check dim light','Lower the light and face the camera yourself. Look for a lighting hint, then restore normal lighting.']
]
const by=id=>document.getElementById(id)
const firstPending=results=>cases.findIndex((_,i)=>!results[i]?.ok)

// Report an actual challenge refusal separately from missing camera evidence.
export function classify(index,matched,reason){
  if(index===0||index===1){
    return matched?{ok:true,label:index?'Matched':'Ready'}:{label:'Retry'}
  }
  if(index===4){
    return reason==='dim'?{ok:true,label:'Hint shown'}:{label:matched?'Light sufficient':'Retry'}
  }
  if(matched)return {stop:true,label:'Matched'}
  if(reason==='challenge'||reason==='sequence')return {ok:true,label:'Blocked'}
  return {label:'Inconclusive'}
}

export function cameraChecks({show,exit,scan}){
  let session
  const current=s=>!!s&&s===session&&document.body.classList.contains('station-only')&&!document.hidden
  function clear(){
    session?.reference?.fill(0)
    session=null
    by('checkList').replaceChildren()
    by('checkOptIn').checked=false
    by('checkNote').textContent=''
    by('checkHint').textContent=''
    by('runCase').onclick=null
  }
  function render(s,message=''){
    if(!current(s))return
    show('deviceChecks')
    const index=s.selected
    const items=cases.map(([name],i)=>{
      const btn=document.createElement('button'), mark=document.createElement('span')
      const result=s.results[i]
      btn.textContent=(i+1)+'. '+name
      mark.textContent=result?result.label+' · '+result.seconds+'s':i===index?'Next':'Pending'
      btn.append(mark)
      btn.className=result?.stop?'unsafe':result?.ok?'done':result?'review':''
      btn.disabled=s.closed||i<2||!s.results[1]?.ok
      if(index===i&&!s.closed)btn.setAttribute('aria-current','step')
      btn.onclick=()=>{if(current(s)){s.selected=i;render(s)}}
      return btn
    })
    by('checkList').replaceChildren(...items)
    by('checkNote').textContent=message
    by('checkNote').classList.toggle('danger',!!s.closed)
    const finished=index===-1
    by('checkTitle').textContent=s.closed?'Testing stopped':finished?'Checks finished':'Camera checks'
    by('checkHint').textContent=s.closed?'Use the regular HRIS clock. Your temporary reference has been cleared.':
      finished?'Results apply only to these samples. Keep using the regular clock.':cases[index][2]
    by('checkConsent').hidden=index!==0||s.closed
    const start=by('runCase')
    start.hidden=finished||s.closed
    start.disabled=!by('checkOptIn').checked
    if(!start.hidden)start.textContent=cases[index][1]
    start.onclick=()=>{
      if(!current(s)||s.closed||!by('checkOptIn').checked||s.selected!==index||finished)return
      if(index>0&&!s.reference)return exit()
      const started=performance.now()
      const complete=(matched,reason,message)=>{
        if(!current(s))return
        const result=classify(index,matched,reason)
        result.seconds=((performance.now()-started)/1000).toFixed(1)
        s.results[index]=result
        if(result.stop){
          message='Stop the pilot. The '+(index===2?'photo':'video')+' matched. Tell HR before testing again.'
        }else if(result.ok){
          s.failures=0
          s.selected=firstPending(s.results)
          message=[ 'Reference ready.','Live match confirmed.','The photo did not finish the challenge.',
            'The recording did not finish the challenge.','Low light detected. Restore the light.' ][index]
        }else if(index===4&&matched){
          message='There was still enough light to match. Try again with less light.'
        }else if(++s.failures>=2){
          message='Two incomplete checks. End this session and check the setup before trying again.'
        }else if(index===2||index===3){
          message='Inconclusive. '+message
        }
        if(result.stop||s.failures>=2){
          s.reference?.fill(0)
          s.reference=null
          s.closed=true
        }
        render(s,message)
      }
      scan({creating:index===0,deviceCase:[null,null,'photo','video','dim'][index],live:true,reference:s.reference,present:()=>current(s),
        failed:(message,reason)=>complete(false,reason,message),
        passed:vector=>{
          if(!current(s))return
          if(index===0)s.reference=vector.slice()
          complete(true)
        }
      })
    }
  }
  by('checkOptIn').onchange=()=>{by('runCase').disabled=!by('checkOptIn').checked}
  by('endChecks').onclick=exit
  function start(){
    clear()
    session={selected:0,results:[],failures:0}
    render(session)
  }
  return {start,clear}
}
