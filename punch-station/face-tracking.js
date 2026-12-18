// A detector confidence score tells us where a face might be. It is never
// identity evidence. Use a second scale on the SAME frame when localization
// is noisy, and leave the descriptor threshold independent of either score.
export const detectionFloor=.62
export async function locateFace(lib,canvas,validate,guard=false){
  // Keep the original full-frame pass. A different grid can recover a face
  // straddling detector cells. Check a finer grid for small bystanders at
  // entry, reacquisition, intermittently and on every possible final frame.
  let best=[]
  for(const inputSize of guard?[416,480,352,320]:[416,352,320]){
    if(inputSize<416&&best[0]?.score>=detectionFloor)break
    const found=await lib.detectAllFaces(canvas,new lib.TinyFaceDetectorOptions({scoreThreshold:.38,inputSize}))
    validate()
    if(found.length>1)return found
    if(!found.length)continue
    if(best.length){
      const a=best[0].box,b=found[0].box
      const gap=Math.hypot(a.x+a.width/2-b.x-b.width/2,a.y+a.height/2-b.y-b.height/2)
      if(gap>Math.max(a.width,b.width)*.65)return [...best,...found]
    }
    // At high confidence keep the same crop, even on guarded frames.
    if(!best.length||best[0].score<detectionFloor&&found[0].score>best[0].score)best=found
  }
  return best
}

export function distanceTo(lib,vector,reference){
  if(!(vector instanceof Float32Array)||!(reference instanceof Float32Array)||
     vector.length!==128||reference.length!==128||!vector.every(Number.isFinite)||
     !reference.every(Number.isFinite)||!vector.some(Boolean)||!reference.some(Boolean))return Infinity
  const gap=lib.euclideanDistance(vector,reference)
  return Number.isFinite(gap)&&gap>=0?gap:Infinity
}

// Preserve completed instructions through short visibility gaps. An unclear
// frame never counts toward a gesture. A prolonged gap needs a fresh sequence
// with the SAME person. The outer 45-second deadline never resets.
export function continuity(){
  let missedAt,good=0,started=false,changedAt,lastGood,uncertain=0
  function clear(){missedAt=undefined;changedAt=undefined;good=0;uncertain=0}
  return {
    miss(time,identity=false){
      good=0
      missedAt??=time
      if(identity){changedAt??=time;uncertain++}
      if(changedAt!=null&&time-changedAt>=1800)return 'mismatch'
      if(started&&time-missedAt>=7500)return 'expired'
      // Don't flash a correction for a single frame mid-gesture.
      return !started||time-missedAt>=360?'coach':'pause'
    },
    found(time){
      if(missedAt==null){
        const longGap=lastGood!=null&&time-lastGood>2400
        started=true;lastGood=time
        return longGap?'recalibrate':'count'
      }
      if(started&&time-missedAt>=7500)return 'expired'
      if(changedAt!=null&&time-changedAt>=1800)return 'mismatch'
      // Once we have a witness, reacquire on two matched, fresh frames.
      if(started&&++good<2)return 'pause'
      // A single ambiguous frame is not a new identity. Both recovery
      // frames must match the original and enrolled anchors. Multiple
      // ambiguous frames or a longer gap still require a new challenge.
      const restart=started&&(time-missedAt>=2600||uncertain>1||changedAt!=null&&time-changedAt>=900)
      started=true;lastGood=time
      clear()
      return restart?'restart':'count'
    }
  }
}
