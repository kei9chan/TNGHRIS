// Only flag extreme clipping. Do not try to classify skin tone, estimate
// identity from brightness or send exposure readings anywhere.
export function lightIssue(pixels){
  let dark=0,bright=0
  for(let i=0;i<pixels.length;i+=4){
    const y=(54*pixels[i]+183*pixels[i+1]+19*pixels[i+2])/256
    if(y<22)dark++
    if(y>242)bright++
  }
  const size=pixels.length/4
  if(!size)return 'visibility'
  if(dark>size*.8)return 'dim'
  if(bright>size*.8)return 'glare'
  return ''
}

export function exposure(canvas,box){
  // Use the inner portion of the detected box, or the middle of the
  // preview if the detector has no result. Discard pixel data immediately.
  const {x,y,width,height}=box||{x:0,y:0,width:canvas.width,height:canvas.height}
  const w=Math.max(1,Math.round(width*.5)),h=Math.max(1,Math.round(height*.5))
  const pixels=canvas.getContext('2d').getImageData(Math.round(x+width*.25),Math.round(y+height*.25),w,h).data
  try{
    const issue=lightIssue(pixels)
    if(issue==='dim')return {reason:'Too dark · Face a light or turn one on',issue}
    if(issue==='glare')return {reason:'Too bright · Move out of direct light',issue}
    return null
  }finally{pixels.fill(0)}
}

// Sample only newly presented video frames. Display refreshes alone must
// never advance a hold. On older WebKit, require advancing video time.
export function freshFrame(video,signal,prior){
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted()
    const native=typeof video.requestVideoFrameCallback==='function'
    let id
    const timer=setTimeout(()=>finish(null),prior?3500:6500)
    function cancel(){
      clearTimeout(timer)
      signal.removeEventListener('abort',abort)
      if(native)video.cancelVideoFrameCallback?.(id)
      else cancelAnimationFrame(id)
    }
    function abort(){cancel();reject(signal.reason)}
    function finish(value){cancel();resolve(value)}
    function request(){
      id=native?video.requestVideoFrameCallback(update):requestAnimationFrame(update)
    }
    function update(now,metadata){
      const time=metadata?.mediaTime??video.currentTime
      const frame=metadata?.presentedFrames
      if(prior && (time<prior.time || frame<prior.frame))return finish(null)
      if(video.readyState<2||!video.videoWidth||!video.videoHeight||!Number.isFinite(time)||
        (prior && (time===prior.time || (frame!=null&&frame===prior.frame))))return request()
      finish({time,frame})
    }
    signal.addEventListener('abort',abort,{once:true})
    request()
  })
}
