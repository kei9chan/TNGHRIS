import React,{useEffect,useState} from 'react';
import Button from '../../components/ui/Button';
import {phTime,workflowRpc} from './workflow';

export default function NTEServiceEmail({nteId,refresh,onChanged}:{nteId:string;refresh:number;onChanged:()=>void}){
 const [delivery,setDelivery]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
 useEffect(()=>{
  let active=true,timer:ReturnType<typeof setTimeout>;
  setDelivery(null);
  const load=async()=>{try{const d=await workflowRpc('get_nte_service_email',{p_nte_id:nteId});if(!active)return;setDelivery(d);setError('');if(d&&['queued','sending'].includes(d.status))timer=setTimeout(load,15000);}catch(e){if(active)setError((e as Error).message);}};
  void load();return()=>{active=false;clearTimeout(timer);};
 },[nteId,refresh,revision]);
 const retry=async()=>{if(busy)return;setBusy(true);setError('');try{await workflowRpc('retry_nte_service_email',{p_nte_id:nteId});setRevision(v=>v+1);onChanged();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 const download=async()=>{if(busy)return;setBusy(true);setError('');try{
  const result=await workflowRpc('get_nte_service_email',{p_nte_id:nteId,p_include_pdf:true});
  if(!result?.attachment?.content)throw Error('The served PDF is not ready yet.');
  const bytes=Uint8Array.from(atob(result.attachment.content),c=>c.charCodeAt(0));
  const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
  const a=document.createElement('a');a.href=url;a.download=result.attachment.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 if(!delivery&&!error)return null;
 const labels:Record<string,string>={queued:'Queued',sending:'Sending',sent:'Sent — accepted by email provider',failed:'Failed — HR attention needed',review:'Provider verification required'};
 return <section className="space-y-2 rounded-xl border border-slate-200 p-4 dark:border-slate-700" aria-label="Served NTE email">
  <h3 className="font-bold">Served NTE email</h3>
  {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
  {delivery&&<>
   <p><strong>{labels[delivery.status]||delivery.status}</strong></p>
   <p className="break-all">To: {delivery.to?.join(', ')}</p>
   {delivery.cc&&<p className="break-all">CC: {delivery.cc.join(', ')}</p>}
   <p>Recorded service: {phTime(delivery.servedAt)}</p>
   {delivery.sentAt&&<p>Sent: {phTime(delivery.sentAt)}</p>}
   {delivery.attemptedAt&&!delivery.sentAt&&<p>Last attempt: {phTime(delivery.attemptedAt)}</p>}
   {delivery.error&&<p className="text-amber-800 dark:text-amber-200">{String(delivery.error).startsWith('pdf_') ? 'The served PDF could not be prepared. No email was submitted for this attempt. If a retry gives the same result, contact the HRIS administrator.' : delivery.error}</p>}
   <div className="flex flex-wrap gap-2">
    {delivery.hasPdf&&<Button variant="secondary" disabled={busy} onClick={download}>Download served PDF</Button>}
    {delivery.canRetry&&<Button disabled={busy} onClick={retry}>{busy?'Please wait…':'Retry service email'}</Button>}
   </div>
  </>}
 </section>;
}
