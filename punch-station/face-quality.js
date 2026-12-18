// Use luminance only to check image quality. Never infer identity from it.
const luma=(p,i)=>(54*p[i]+183*p[i+1]+19*p[i+2])/256
function metrics(pixels,width){
  const size=pixels.length/4
  if(!size)return {issue:'visibility',light:0,sharpness:0}
  let sum=0,dark=0,bright=0,energy=0,edges=0
  // RMS of horizontal and vertical luminance changes, in levels out of 255.
  // Measure across roughly 1% of the crop so a close face isn't penalized
  // just because its features occupy more pixels.
  const dx=4*Math.max(1,Math.round(width/100)),dy=width*dx
  for(let i=0;i<pixels.length;i+=4){
    const y=luma(pixels,i)
    sum+=y
    if(y<22)dark++
    if(y>242)bright++
    if(i%(4*width)>=dx){energy+=(y-luma(pixels,i-dx))**2;edges++}
    if(i>=dy){energy+=(y-luma(pixels,i-dy))**2;edges++}
  }
  return {
    issue:dark>size*.8?'dim':bright>size*.8?'glare':'',
    light:sum/size,sharpness:Math.sqrt(energy/Math.max(1,edges))
  }
}
export function lightIssue(pixels){return metrics(pixels,pixels.length/4).issue}

export function inspectQuality(canvas,box){
  // Meter the inner part of a detected face. With no detection, the center
  // of the preview can indicate extreme lighting but can't establish focus.
  const {x,y,width,height}=box||{x:0,y:0,width:canvas.width,height:canvas.height}
  const w=Math.max(1,Math.round(width*.5)),h=Math.max(1,Math.round(height*.5))
  const pixels=canvas.getContext('2d').getImageData(Math.round(x+width*.25),Math.round(y+height*.25),w,h).data
  try{
    const {issue,light,sharpness}=metrics(pixels,w)
    const quality={light,sharpness}
    if(issue==='dim')return {...quality,reason:'Too dark · Face a light or turn one on',issue}
    if(issue==='glare')return {...quality,reason:'Too bright · Move out of direct light',issue}
    if(issue)return {...quality,reason:'Look at the camera',issue}
    // Only reject near-featureless crops. Noise can produce sharp edges,
    // so passing this check is never evidence of a face or a live person.
    if(box&&sharpness<1.5)return {...quality,reason:'Image unclear · Hold still and check the lens',issue:'blur'}
    return quality
  }finally{pixels.fill(0)}
}

export function exposure(canvas,box){
  const {issue,reason}=inspectQuality(canvas,box)
  return issue&&issue!=='blur'?{issue,reason}:null
}

// A media clock alone may keep ticking with a stalled video callback. The
// watchdog requires an independent count of video frames, excluding drops.
// Never mix native presentedFrames and playback-quality counters.
function displayed(video){
  try{
    const q=video.getVideoPlaybackQuality?.()
    const total=q?.totalVideoFrames??video.webkitDecodedFrameCount
    const dropped=q?.droppedVideoFrames??video.webkitDroppedFrameCount
    if(Number.isSafeInteger(total)&&Number.isSafeInteger(dropped)&&total>=dropped&&dropped>=0)
      return total-dropped
  }catch{ /* Optional video metrics unavailable. */ }
}

export function freshFrame(video,signal,prior){
  return new Promise((resolve,reject)=>{
    if(signal.aborted)return reject(signal.reason)
    let native=typeof video.requestVideoFrameCallback==='function'&&!prior?.playback
    let callback,animation,watchdog,done=false
    let clock,count
    const deadline=setTimeout(()=>finish(null),prior?3500:6500)
    function stopNative(){
      native=false
      clearTimeout(watchdog)
      if(callback!=null){
        try{video.cancelVideoFrameCallback?.(callback)}catch{ /* A late callback is ignored. */ }
        callback=undefined
      }
    }
    function finish(value,aborted=false){
      if(done)return
      done=true
      clearTimeout(deadline)
      signal.removeEventListener('abort',abort)
      stopNative()
      if(animation!=null)cancelAnimationFrame(animation)
      if(aborted)reject(signal.reason)
      else resolve(value)
    }
    function abort(){finish(null,true)}
    function ready(){return video.readyState>=2&&video.videoWidth>0&&video.videoHeight>0}
    function poll(){
      if(done)return
      const time=video.currentTime, frame=displayed(video)
      // On switch, wait for a new frame relative to THIS request. The two
      // APIs have different time bases. Once switched, stay on playback
      // counters for the attempt so a delayed callback can't count twice.
      const last=prior?.playback?prior:{time:clock,frame:count}
      if(last.frame!=null){
        if(frame==null||time<last.time||frame<last.frame)return finish(null)
        if(ready()&&Number.isFinite(time)&&time>last.time&&frame>last.frame)
          return finish({time,frame,playback:true})
      }else{
        // Older browsers without either frame API must advance media time.
        if(prior&&time<prior.time)return finish(null)
        if(ready()&&Number.isFinite(time)&&(!prior||time>prior.time))return finish({time})
      }
      animation=requestAnimationFrame(poll)
    }
    function recover(unavailable=false){
      if(done||!native||animation!=null)return
      // Keep listening for a late native frame until an independent
      // playback counter has actually advanced. Some engines report 0
      // throughout a MediaStream even when native callbacks are healthy.
      if(unavailable)stopNative()
      if(count==null)return unavailable?finish(null):undefined
      poll()
    }
    function update(now,metadata){
      if(done||!native)return
      const time=metadata?.mediaTime??video.currentTime,frame=metadata?.presentedFrames
      if(prior&&(time<prior.time||frame<prior.frame))return finish(null)
      if(!ready()||!Number.isFinite(time)||time<0||(frame!=null&&(!Number.isSafeInteger(frame)||frame<0))||
        (prior&&(time===prior.time||(frame!=null&&frame===prior.frame))))return request()
      finish({time,frame})
    }
    function request(){
      clearTimeout(watchdog)
      // After repeated metadata, require progress beyond the repeat, too.
      clock=video.currentTime
      count=displayed(video)
      if(count!=null)watchdog=setTimeout(recover,300)
      try{callback=video.requestVideoFrameCallback(update)}
      catch{recover(true)}
    }
    signal.addEventListener('abort',abort,{once:true})
    if(native)request()
    else {
      clock=video.currentTime
      count=displayed(video)
      animation=requestAnimationFrame(poll)
    }
  })
}
