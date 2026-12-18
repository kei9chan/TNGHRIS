import React, {useEffect,useRef} from 'react'
import JsBarcode from 'jsbarcode'

// A random 20-digit opaque credential keeps Code 128 compact. It never
// contains a name, employee number or PIN. Only its hash goes into storage.
export function freshCode(){
  let code=''
  while(code.length<20){
    const [n]=crypto.getRandomValues(new Uint8Array(1))
    if(n<200)code+=String(n%100).padStart(2,'0')
  }
  return code
}

export function BadgeLabel({code,name,onClear}:{code:string,name:string,onClear:()=>void}){
  const canvas=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const label=canvas.current!
    JsBarcode(label,code,{format:'CODE128',width:6,height:170,margin:72,marginTop:28,marginBottom:24,fontSize:36})
    const timer=window.setTimeout(onClear,120000)
    const hide=()=>{if(document.hidden)onClear()}
    document.addEventListener('visibilitychange',hide)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',hide);label.width=0}
  },[code,onClear])
  return <div className="rounded-xl bg-indigo-50 p-4 text-indigo-950 space-y-2">
    <strong>Barcode saved for {name}</strong>
    <p>Download now and print 70 mm wide for the employee’s ID. Keep it private. This copy clears after two minutes or when you leave this tab. HRIS cannot retrieve the code later.</p>
    <canvas className="block w-full max-w-md" ref={canvas} aria-label="New employee ID barcode"/>
    <div className="flex gap-5">
      <button className="font-bold underline min-h-11" onClick={()=>{
        const a=document.createElement('a')
        a.download='Punch-Station-ID.png'
        a.href=canvas.current!.toDataURL('image/png')
        a.click()
      }}>Download barcode</button>
      <button className="underline min-h-11" onClick={onClear}>Hide and clear</button>
    </div>
  </div>
}
