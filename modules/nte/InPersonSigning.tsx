import React,{useEffect,useRef,useState} from 'react';
import SignaturePad,{type SignaturePadRef} from '../../components/ui/SignaturePad';
import {ThemeProvider} from '../../context/ThemeContext';
import {workflowRpc} from './workflow';
import {pdfUrl} from './serviceDocuments';

export default function InPersonSigning(){
  const [notice,setNotice]=useState<{name:string;number:string;wording:string;url:string;expires:string}|null>(null);
  const [signed,setSigned]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const pad=useRef<SignaturePadRef>(null),lock=useRef(false);
  const token=sessionStorage.getItem('nte-signing-ticket');
  function end(){sessionStorage.removeItem('nte-signing-ticket');window.location.replace('/login');}
  useEffect(()=>{
    let active=true,url='',timer:ReturnType<typeof setTimeout>;
    if(!token){setError('Signing session unavailable. Return the device to HR.');return;}
    workflowRpc('present_nte_for_signing',{p_token:token}).then(d=>{
      if(!active)return;
      if(d.signed){setSigned(true);return;}
      url=pdfUrl(d.pdf);setNotice({name:d.name,number:d.number,wording:d.wording,url,expires:d.expires});
      timer=setTimeout(()=>{setNotice(null);setError('This signing session expired. Return the device to HR.');},Math.max(0,Date.parse(d.expires)-Date.now()));
    }).catch(e=>{if(active)setError(e.message);});
    return()=>{active=false;clearTimeout(timer);if(url)URL.revokeObjectURL(url);};
  },[token]);
  async function confirm(){
    if(lock.current||!notice)return;setError('');
    const signature=pad.current?.getSignatureDataUrl();
    if(pad.current?.isEmpty()||!signature){setError('Please sign before confirming receipt.');return;}
    lock.current=true;setBusy(true);
    try{await workflowRpc('present_nte_for_signing',{p_token:token,p_signature:signature});setSigned(true);setNotice(null);sessionStorage.removeItem('nte-signing-ticket');}
    catch(e){setError((e as Error).message);}finally{lock.current=false;setBusy(false);}
  }
  return <ThemeProvider><main className="mx-auto min-h-screen max-w-3xl space-y-4 bg-white p-5 text-slate-900">
    <h1 className="text-2xl font-bold">{signed?'Receipt saved':'Notice to Explain'}</h1>
    {signed?<p>Your receipt has been saved. Please return the device to HR.</p>:notice?<>
      <p><strong>{notice.name}</strong> · {notice.number}</p>
      <iframe title="Full issued Notice to Explain" src={notice.url} className="w-full rounded border" style={{height:'55vh'}}/>
      <a href={notice.url} download={notice.number+'.pdf'} className="inline-block underline">Download your copy</a>
      <p className="font-medium">{notice.wording}</p>
      <SignaturePad ref={pad} initialMode="draw"/>
      <div className="flex flex-wrap gap-3"><button disabled={busy} className="rounded bg-violet-800 px-4 py-3 text-white" onClick={confirm}>Sign and confirm receipt</button>
        <button disabled={busy} className="underline" onClick={()=>pad.current?.clear()}>Clear signature</button></div>
    </>:!error&&<p>Opening your notice…</p>}
    {error&&!signed&&<p role="alert" className="text-red-700">{error}</p>}
    <button className="block py-3 underline" disabled={busy} onClick={end}>Return device to HR · sign in</button>
  </main></ThemeProvider>;
}
