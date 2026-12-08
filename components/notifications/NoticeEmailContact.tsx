import React,{useEffect,useState} from 'react';
import {workflowRpc} from '../../modules/nte/workflow';
import {caseRequest} from '../../modules/nte/serviceDocuments';
import Button from '../ui/Button';
export default function NoticeEmailContact(){
 const [info,setInfo]=useState<any>(null),[code,setCode]=useState(''),[sent,setSent]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let active=true;workflowRpc('my_nte_notice_contact').then(v=>{if(active)setInfo(v);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[]);
 async function submit(check:boolean){setBusy(true);setError('');try{
   if(check){if(!await workflowRpc('confirm_nte_email_code',{p_code:code}))throw Error('Incorrect or expired code. Check your email or request a new code.');setInfo({...info,verified:true});}
   else {const result=await caseRequest('nte-verify-contact');if(result.verified)setInfo({...info,verified:true});else setSent(true);}
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <section className="space-y-2 rounded-xl border p-4"><h3 className="font-bold">Confidential HR notices</h3>
 {info&&<p>{info.email||'No recorded email'} · {info.verified?'Verified':'Verification needed'}</p>}
 {info?.email&&!info.verified&&<><Button size="sm" disabled={busy} onClick={()=>submit(false)}>{sent?'Resend code':'Verify my email'}</Button>
 {sent&&<label className="block">Six-digit email code<input value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,'').slice(0,6))} inputMode="numeric" autoComplete="one-time-code" className="m-2 w-28 rounded border p-2"/><Button size="sm" disabled={busy||code.length!==6} onClick={()=>submit(true)}>Confirm email</Button></label>}</>}
 <p className="text-sm">You can link Telegram below for private reminders. If you lose access to your email or Telegram, ask HR to update your contact details or provide your notice in person.</p>
 {error&&<p role="alert">{error}</p>}</section>;
}
