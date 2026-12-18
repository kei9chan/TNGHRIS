import assert from 'node:assert/strict'

// Isolated browser test. Supply scripted landmarks at the camera/model boundary
// so the actual controller, preview, countdown, movement and matching run together.
async function openStation({page,go,click,wait,shown,snap}){
  await go()
  await click('#live')
  await wait('#pairState','is paired')
  await click('#pairAction')
  await click('#beginStation')
  await click('#checkDevice')
  await snap('portrait-checks')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&
    document.querySelector('#endChecks').getBoundingClientRect().bottom<=innerHeight))
  await click('#endChecks')
  await page.setViewport({width:1024,height:768})
  await page.evaluateOnNewDocument(()=>{
    const timer=window.setTimeout
    window.heartbeats=0
    window.setTimeout=(fn,ms,...args)=>{
      const id=timer(fn,ms,...args)
      if(ms===45000&&fn.constructor.name==='AsyncFunction'){
        window.refreshStation=async()=>{clearTimeout(id);await fn(...args);window.heartbeats++}
      }
      return id
    }
  })
  await go()
  await click('#live')
  await wait('#pairState','is paired')
  await click('#pairAction')
  await click('#beginStation')
  await wait('#startLabel','Test my face')
  await click('#live')
}

export async function guidedBlink({page,go,click,wait,shown,msg,snap,fixture,profile=false}){
  if(profile)await shown('#notice')
  else await openStation({page,go,click,wait,shown,snap})
  await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=640
    canvas.height=480
    const ctx=canvas.getContext('2d')
    navigator.mediaDevices.getUserMedia=async opts=>{
      if(opts.audio!==false || opts.video.facingMode.exact!=='user')throw Error('Unexpected media request')
      const feed=canvas.captureStream(24)
      const track=feed.getVideoTracks()[0]
      window.track=track
      const draw=()=>{
        if(window.freeze)return
        ctx.fillStyle='#34315e'
        ctx.fillRect(0,0,640,480)
        ctx.fillStyle='#c3fd91'
        ctx.beginPath()
        ctx.arc(320,235,148,0,Math.PI*2)
        ctx.fill()
        ctx.fillStyle='#342454'
        const {left,right,offset}=window.reading
        for(const [pos,gap] of [[-55,left],[55,right]]){
          ctx.beginPath()
          ctx.ellipse(320+pos-150*offset,220,11,gap<.23?2:19,0,0,Math.PI*2)
          ctx.fill()
        }
        ctx.strokeStyle='#342454'
        ctx.lineWidth=8
        ctx.beginPath()
        ctx.arc(320-150*offset,243,50,.6,Math.PI-.6)
        ctx.stroke()
        if(window.dark){
          ctx.fillStyle='#050505'
          ctx.fillRect(0,0,640,480)
        }
      }
      draw()
      const timer=setInterval(()=>track.readyState==='live'?draw():clearInterval(timer),40)
      return feed
    }
    const eye=(x,gap)=>[[0,0],[1,-2*gap],[3,-2*gap],[4,0],[3,2*gap],[1,2*gap]].map(([dx,y])=>({x:x+10*dx,y:130+10*y}))
    window.reading={left:.33,right:.29,offset:0,identity:.1}
    window.descriptors=0
    window.misses=0
    const net={isLoaded:true}
    window.faceapi={
      tf:{setBackend:async()=>true,getBackend:()=>'cpu',ready:async()=>{}},
      nets:{tinyFaceDetector:net,faceLandmark68Net:net,faceRecognitionNet:net},
      TinyFaceDetectorOptions:class{},
      detectAllFaces:async()=>{
        if(window.drop==='once'){
          // All detector scales run on the same captured frame. Restore
          // detection only on the next task, after the alternate scale.
          window.drop='frame'
          window.beforeMiss=window.descriptors
          setTimeout(()=>{window.drop=null},0)
        }
        if(window.drop){window.misses++;return []}
        return [{score:.92,box:{x:140,y:70,width:360,height:360}}]
      },
      extractFaces:async()=>[Object.assign(document.createElement('canvas'),{width:360,height:360})],
      detectFaceLandmarks:async()=>({
        getLeftEye:()=>eye(80,window.reading.left),
        getRightEye:()=>eye(220,window.reading.right),
        getNose:()=>[null,null,null,{x:170+180*window.reading.offset,y:195}],
        getMouth:()=>[{x:130,y:250},{x:210,y:250}],
        align:()=>({})
      }),
      computeFaceDescriptor:async()=>{
        window.descriptors++
        return new Float32Array(128).fill(window.reading.identity)
      },
      euclideanDistance:(a,b)=>Math.abs(a[0]-b[0])*Math.sqrt(128)
    }
    const makeTone=AudioContext.prototype.createOscillator
    window.tones=0
    AudioContext.prototype.createOscillator=function(...args){
      window.tones++
      return makeTone.apply(this,args)
    }
  })
  const set=(left=.33,right=.29,offset=0,identity=.1)=>page.evaluate(val=>{window.reading=val},{left,right,offset,identity})
  const recover=async()=>{
    const stage=await msg('#stage'), cue=await msg('#ask')
    const tones=await page.evaluate(()=>window.tones)
    await page.evaluate(()=>{window.beforeMiss=null;window.drop='once'})
    await page.waitForFunction(()=>window.beforeMiss!==null&&window.descriptors>=window.beforeMiss+3)
    assert.equal(await msg('#stage'),stage)
    assert.equal(await msg('#ask'),cue)
    // Keep the camera and its frame clock running, but hide the face long
    // enough to show coaching. No missing frame may contribute to a hold.
    await page.evaluate(()=>{window.drop='sustained'})
    await wait('#feedback','inside the guide')
    await snap('guidance')
    const before=await page.evaluate(()=>[window.misses,window.descriptors])
    await page.waitForFunction(n=>window.misses>=n+6,{},before[0])
    assert.equal(await page.evaluate(()=>window.descriptors),before[1])
    assert.equal(await page.evaluate(()=>window.track.readyState),'live')
    await page.evaluate(()=>{window.drop=null})
    await page.waitForFunction(n=>window.descriptors>=n+3,{},before[1])
    await wait('#ask',cue)
    assert.equal(await msg('#stage'),stage)
    assert.equal(await page.evaluate(()=>window.tones),tones)
  }
  const untilClose=async(withMisses=false)=>{
    for(const turn of [1,2]){
      await wait('#stage','Arrow '+turn+' of 2')
      if(withMisses){
        await snap('turn-'+turn)
        if(turn===2)await recover()
      }
      const sign=(await msg('#ask')).includes('left')?1:-1
      await set(.33,.29,.17*sign)
      await wait('#ask',turn===1?'Face front and wait':'Look forward')
      await set()
    }
    await set()
    await wait('#ask','Blink slowly')
    assert.match(await msg('#stage'),/Step 5 of 5/)
    if(withMisses)await recover()
  }
  if(profile){
    assert.equal(await page.$eval('#create',e=>e.disabled),true)
    assert.equal(await page.$eval('#how',e=>e.hidden),true)
    await click('#agree')
    const results=[]
    for(const button of ['#create','#again']){
      const start=Date.now()
      await click(button)
      await untilClose()
      if(button==='#create'){
        for(const [width,height] of [[375,667],[390,844],[768,1024],[820,1180],[1024,768]]){
          await page.setViewport({width,height})
          await page.waitForFunction(()=>document.querySelector('#faceGuide').style.width)
          assert.ok(await page.evaluate(()=>{
            const bounds=sel=>document.querySelector(sel).getBoundingClientRect()
            const guide=bounds('#faceGuide'),video=bounds('video'),cue=bounds('#cuePanel')
            return document.documentElement.scrollWidth<=innerWidth&&bounds('#cancel').bottom<=innerHeight&&
              video.height>=180&&cue.bottom<=video.top+1&&guide.top>=video.top&&guide.bottom<=video.bottom
          }),'Profile viewport '+width)
          if(width===390)await snap('mobile')
        }
      }
      await set(.2,.18)
      await wait('#ask','Open both eyes')
      await set()
      await shown(button==='#create'?'#again':'#practiceHome')
      assert.equal(await page.evaluate(()=>window.track.readyState),'ended')
      results.push(Date.now()-start)
    }
    await snap('matched')
    console.log('Synthetic UI elapsed ms including automation and first layout checks',results)
    assert.match(await msg('#practiceMessage'),/Face matched/)
    await click('#repeatPractice')
    assert.equal(await page.$eval('#agree',e=>e.checked),false)
    await click('#exit')
    await shown('#practiceHome')
    assert.equal(await page.evaluate(()=>localStorage.length),0)
    console.log('PASS: profile practice consent, two scans, match, camera closure, cleanup, no kiosk activation.')
    return
  }
  await click('#agree')
  await click('#create')
  await untilClose(true)
  await wait('#feedback','Close both eyes together')
  for(const [width,height] of [[1024,768],[1180,820],[1024,670],[1024,768]]){
    await page.setViewport({width,height})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      document.querySelector('#cancel').getBoundingClientRect().bottom<=innerHeight &&
      document.querySelector('video').getBoundingClientRect().height>200),'Live camera layout '+width)
  }
  await snap('close-both')
  await set(.17,.29)
  await wait('#feedback','one eye')
  await set()
  await wait('#feedback','one eye')
  assert.equal(await page.evaluate(()=>window.tones),4)
  await set(.2,.18)
  await wait('#ask','Open both eyes')
  assert.match(await msg('#feedback'),/Blink detected|Open both eyes/)
  assert.equal(await page.evaluate(()=>window.tones),5)
  await snap('open-both')
  await set()
  await wait('#headline','Reference ready')
  assert.match(await msg('#detail'),/Blink confirmed/)
  assert.equal(await page.evaluate(()=>window.track.readyState),'ended')
  await click('#again')
  await page.keyboard.type('102480')
  await click('#go')
  await untilClose()
  await set(.2,.18)
  await wait('#ask','Open both eyes')
  await set()
  await shown('#confirm')
  assert.match(await msg('#reason'),/Blink confirmed/)
  await click('#decline')
  await page.keyboard.type('102480')
  await click('#go')
  await untilClose()
  // A different face appearing during recovery cannot inherit the turns.
  await page.evaluate(()=>{window.drop='sustained'})
  await wait('#feedback','inside the guide')
  await set(.20,.18,0,.65)
  await page.evaluate(()=>{window.drop=null})
  await wait('#detail','same face at step 5')
  assert.equal(await page.evaluate(()=>window.track.readyState),'ended')
  assert.equal(await page.evaluate(()=>window.tones),14)
  assert.equal(await page.$eval('#decision',e=>e.hidden),true)
  console.log('PASS: single and sustained detection gaps at turn and blink, same-step recovery, wink, chime, confirmation, cleanup and mismatch refusal.')

  const {hr,admin,tablet}=fixture
  await click('#exit')
  await set()
  for(const fault of ['drop','freeze']){
    await click('#live')
    await click('#agree')
    await click('#create')
    await wait('#stage','Arrow 1')
    await page.evaluate(key=>{window[key]=true},fault)
    if(fault==='drop')await wait('#feedback','inside the guide')
    await wait('#detail',fault==='drop'?'steady view':'Video paused',15000)
    assert.equal(await page.evaluate(()=>window.track.readyState),'ended')
    assert.equal(await page.$eval('#decision',e=>e.hidden),true)
    await page.evaluate(key=>{window[key]=false},fault)
    await click('#exit')
  }
  console.log('PASS: a prolonged loss of visibility and a frozen camera both stop the attempt without a result.')
  const suite=async()=>{
    await click('#checkDevice')
    assert.equal(await page.$eval('#runCase',b=>b.disabled),true)
    assert.equal(await page.evaluate(()=>window.track.readyState),'ended')
    await click('#checkOptIn')
    for(const label of ['Match my face','Check photo']){
      await click('#runCase')
      await untilClose()
      await set(.20,.18)
      await wait('#ask','Open both eyes')
      await set()
      await wait('#runCase',label)
      assert.equal(await page.evaluate(()=>window.track.readyState),'ended')
    }
  }
  await suite()
  await snap('camera-checks')
  await click('#checkList button:nth-child(5)')
  await page.evaluate(()=>{window.dark=true})
  await click('#runCase')
  await wait('#feedback','Too dark')
  await wait('#checkNote','Low light detected')
  await page.evaluate(()=>{window.dark=false})
  assert.equal(await page.evaluate(()=>window.track.readyState),'ended')
  // Hold the same pose through a real motion deadline. Use the same timer and
  // frame validation as normal checks, without delaying every CI run.
  if(process.env.MOA_FULL_REPLAY==='1'){
    await click('#runCase')
    await wait('#stage','Arrow 1')
    await wait('#testMedia','photo')
    await wait('#checkNote','photo did not finish',53000)
    await click('#runCase')
    await wait('#stage','Arrow 1')
    await wait('#testMedia','video')
    const sign=(await msg('#ask')).includes('left')?1:-1
    await set(.33,.29,.17*sign)
    await wait('#ask','Face front and wait')
    await set()
    await wait('#stage','Arrow 2')
    await set(.17,.18)
    await new Promise(r=>setTimeout(r,240))
    await set()
    await wait('#checkNote','recording did not finish',53000)
    await wait('#checkTitle','Checks finished')
    assert.equal(await page.$eval('#runCase',b=>b.hidden),true)
    await snap('checked')
    await click('#checkList button:nth-child(3)')
  }
  // Deliberately respond live on the photo step. A match here is a stop
  // condition, never an attendance action or evidence of a safe camera.
  await click('#runCase')
  await untilClose()
  await set(.20,.18)
  await wait('#ask','Open both eyes')
  await set()
  await wait('#checkTitle','Testing stopped')
  assert.match(await msg('#checkNote'),/Stop the pilot/)
  assert.ok(await page.$eval('#runCase',b=>b.hidden))
  await snap('stop-test')
  await click('#endChecks')
  assert.equal(await msg('#checkList'),'')
  assert.equal(await msg('#checkNote'),'')
  await click('#checkDevice')
  await click('#checkOptIn')
  await click('#runCase')
  await wait('#stage','Arrow 1')
  await click('#cancel')
  await shown('#checkDevice')
  assert.equal(await page.evaluate(()=>window.track.readyState),'ended')
  assert.equal(await msg('#checkList'),'')
  await admin()
  assert.equal((await hr()).events.length,0)
  await tablet()
  console.log('PASS: consent, operator checks, dim-light coaching, unexpected match stop, cancellation, no test punches.')
  await shown('#vEnroll')
  await click('#vEnroll')
  assert.ok(await page.$eval('#vGo',e=>e.disabled))
  await page.type('#vCode',fixture.invite)
  assert.ok(await page.$eval('#vGo',e=>e.disabled))
  await click('#vAgree')
  await click('#vGo')
  await wait('#vHeading','Set up your test face')
  const challenge=async()=>{
    await click('#vAction')
    await untilClose()
    await set(.20,.18)
    await wait('#ask','Open both eyes')
    await set()
  }
  await challenge()
  await wait('#vHeading','Save test profile?')
  await click('#vAction')
  await wait('#vHeading','Your private test ID')
  const id=(await msg('#vID')).replace(/ /g,'')
  assert.match(id,/^[0-9]{8}$/)
  const vault=async()=>page.evaluate(()=>new Promise((resolve,reject)=>{
    const r=indexedDB.open('moa-local-references')
    r.onsuccess=()=>{
      const db=r.result
      const all=db.transaction('sealed').objectStore('sealed').getAll()
      all.onsuccess=()=>{resolve(all.result.map(x=>[Object.keys(x).sort().join(','),x.iv.byteLength,x.ciphertext.byteLength]));db.close()}
      all.onerror=reject
    }
  }))
  assert.deepEqual(await vault(),[['ciphertext,iv',12,528]])
  await click('#vBack')
  assert.equal(await msg('#vID'),'')
  const testPunch=async (action,scenario='normal')=>{
    await click('#vPunch')
    await page.type('#vCode',id)
    await click('#vAgree')
    await click('#vGo')
    await wait('#vHeading','Test clock-'+action)
    await challenge()
    await wait('#vHeading','Confirm test clock-'+action)
    if(scenario==='pause'){
      // The operator pauses while the iPad is already on the confirmation screen.
      await admin()
      const {revision}=await fixture.daily()
      const held=await fixture.daily({p_action:'pause',p_revision:revision})
      await tablet()
      await click('#vAction')
      await shown('#vHold')
      assert.equal(await page.$eval('#vOptions',e=>e.hidden),true)
      assert.equal(await page.$eval('#vID',e=>e.textContent),'')
      assert.equal(await page.evaluate(()=>window.track.readyState),'ended')
      assert.equal((await vault()).length,1)
      await page.evaluate(()=>window.refreshStation())
      await page.waitForFunction(()=>window.heartbeats>=1)
      await shown('#vHold')
      await snap('pilot-paused')
      assert.equal((await vault()).length,1)
      await admin()
      assert.equal((await fixture.daily()).days.at(-1).completed,0)
      await fixture.daily({p_action:'resume',p_values:{investigated:true},p_revision:held.revision})
      await tablet()
      await page.evaluate(()=>window.refreshStation())
      await shown('#vPunch')
      assert.equal(await page.$eval('#vHold',e=>e.hidden),true)
      assert.equal((await vault()).length,1)
      console.log('PASS: HR pause blocks a pending confirmation, keeps the enrolled reference and resumes only after investigation.')
      return
    }
    if(scenario==='expire'){
      // Simulate iPad sleep pausing timers past the confirmation deadline.
      await page.evaluate(()=>{
        const now=Date.now
        Date.now=()=>now()+21000
        document.querySelector('#vAction').click()
        Date.now=now
      })
      await wait('#vHeading','Check expired')
      await click('#vBack')
      return
    }
    await page.evaluate(()=>{
      const confirm=document.querySelector('#vAction').onclick
      confirm()
      confirm()
    })
    await wait('#vHeading','Test clock-'+action+' saved')
    await click('#vBack')
  }
  await testPunch('in','pause')
  await testPunch('in','expire')
  await testPunch('in')
  await testPunch('out')
  await admin()
  const status=await hr()
  assert.deepEqual(status.events.filter(e=>e.confirmed).map(e=>e.action),['out','in','enroll'])
  await hr('remove',status.members[0].id,true)
  await tablet()
  await click('#vPunch')
  await page.type('#vCode',id)
  await click('#vAgree')
  await click('#vGo')
  await wait('#vError','Check the code')
  await click('#vCancel')
  await go()
  await click('#live')
  await wait('#pairState','is paired')
  await click('#pairAction')
  await click('#beginStation')
  await shown('#vEnroll')
  assert.deepEqual(await vault(),[])
  console.log('PASS: HR invite through PostgreSQL, matching test ID, encrypted local reference, test in/out, removal, denial and local cleanup.')
}
