import React,{useEffect,useState} from 'react';
import Button from '../../components/ui/Button';
import {caseRequest} from './serviceDocuments';
import {phTime,workflowRpc} from './workflow';

export default function NTEServiceEmail({nteId,refresh,onChanged}:{nteId:string;refresh:number;onChanged:()=>void}){
 const [reason,setReason]=useState(''),[showResend,setShowResend]=useState(false);
 const command=React.useRef(crypto.randomUUID()),checked=React.useRef(''),lock=React.useRef(false);
 const [delivery,setDelivery]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
 useEffect(()=>{
  let active=true,timer:ReturnType<typeof setTimeout>;
  setDelivery(null);
  const load=async()=>{try{const d=await workflowRpc('get_nte_service_email',{p_nte_id:nteId});if(!active)return;setDelivery(d);setError('');const pending=d?.history?.filter((m:any)=>m.providerId&&m.status==='sent').map((m:any)=>m.providerId).join(',');
      if(pending && checked.current!==pending){checked.current=pending;try{await caseRequest('nte-check-delivery',nteId);if(active)setRevision(v=>v+1);}catch{ /* Stored status remains available; HR can refresh it. */ }}
      if(d&&(['queued','sending'].includes(d.status)||d.history?.some((m:any)=>['queued','sending'].includes(m.status))))timer=setTimeout(load,15000);}catch(e){if(active)setError((e as Error).message);}};
  void load();return()=>{active=false;clearTimeout(timer);};
 },[nteId,refresh,revision]);
 const retry=async()=>{if(busy)return;setBusy(true);setError('');try{await workflowRpc('retry_nte_service_email',{p_nte_id:nteId});setRevision(v=>v+1);onChanged();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 const action=async(fn:()=>Promise<unknown>)=>{if(lock.current)return;lock.current=true;setBusy(true);setError('');
  try{await fn();setRevision(v=>v+1);onChanged();}catch(e){setError((e as Error).message);}finally{lock.current=false;setBusy(false);}};
 const resend=()=>action(async()=>{await workflowRpc('resend_nte_copy',{p_nte_id:nteId,p_command:command.current,p_reason:reason});
   command.current=crypto.randomUUID();setReason('');setShowResend(false);});
 const download=async()=>{if(busy)return;setBusy(true);setError('');try{
  const result=await workflowRpc('get_nte_service_email',{p_nte_id:nteId,p_include_pdf:true});
  if(!result?.attachment?.content)throw Error('The served PDF is not ready yet.');
  const bytes=Uint8Array.from(atob(result.attachment.content),c=>c.charCodeAt(0));
  const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
  const a=document.createElement('a');a.href=url;a.download=result.attachment.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
 }catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 if(!delivery&&!error)return null;
 const labels:Record<string,string>={delivered:'Delivered — confirmed by provider',bounced:'Bounced',queued:'Queued',sending:'Sending',sent:'Sent — accepted by email provider',failed:'Failed — HR attention needed',review:'Provider verification required'};
 return <section className="space-y-2 rounded-xl border border-slate-200 p-4 dark:border-slate-700" aria-label="Served NTE email">
  <h3 className="font-bold">Served NTE email</h3>
  {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
  {delivery&&<>
   <p className="break-words font-medium">{delivery.subject}</p>
   <p><strong>{labels[delivery.status]||delivery.status}</strong></p>
   <p className="break-all">To: {delivery.to?.join(', ')}</p>
   {delivery.cc&&<p className="break-all">CC: {delivery.cc.join(', ')}</p>}
   <p>Recorded service: {phTime(delivery.servedAt)}</p>
   {delivery.sentAt&&<p>Sent: {phTime(delivery.sentAt)}</p>}
   {delivery.attemptedAt&&!delivery.sentAt&&<p>Last attempt: {phTime(delivery.attemptedAt)}</p>}
   {delivery.error&&<p className="text-amber-800 dark:text-amber-200">{String(delivery.error).startsWith('pdf_') ? 'The served PDF could not be prepared. No email was submitted for this attempt. If a retry gives the same result, contact the HRIS administrator.' : delivery.error}</p>}
   <div className="flex flex-wrap gap-2">
    {delivery.hasPdf&&<Button variant="secondary" disabled={busy} onClick={download}>Download served PDF</Button>}
    {delivery.history?.some((m:any)=>m.providerId)&&<Button variant="secondary" disabled={busy} onClick={()=>action(()=>caseRequest('nte-check-delivery',nteId))}>Check delivery status</Button>}
    {delivery.canResend&&<Button variant="secondary" disabled={busy} onClick={()=>setShowResend(!showResend)}>Resend exact PDF</Button>}
    {(delivery.canRetry||(delivery.status==='bounced'&&delivery.canResend))&&<a href="/employees/list" className="inline-block p-2 underline">Review employee and reporting contacts</a>}
    {delivery.canRetry&&<Button disabled={busy} onClick={retry}>{busy?'Please wait…':'Retry service email'}</Button>}
   </div>
   {showResend&&<div className="space-y-2"><label className="block">Reason for authorized resend<input className="block w-full rounded border p-2" value={reason} maxLength={1000} onChange={e=>setReason(e.target.value)}/></label>
    <Button disabled={busy||!reason.trim()} onClick={resend}>Confirm resend</Button></div>}
   {!!delivery.history?.length&&<ol className="divide-y">{delivery.history.map((m:any)=><li className="space-y-1 py-2 text-sm break-words" key={m.id}>
     <strong>{m.resend?'Authorized resend':'Initial email'} · {labels[m.status]||m.status}</strong>
     <p>{m.subject}</p><p>To: {m.to?.join(', ')} · CC: {m.cc?.join(', ')}</p>
     {m.sentAt&&<p>{phTime(m.sentAt)} · Message ID: {m.providerId}</p>}
     {m.attachment&&<p>{m.attachment}</p>}{m.reason&&<p>{m.reason}</p>}{m.resend&&<p>{m.requestedBy} · {m.resendReason}</p>}
     {m.resend&&m.status==='failed'&&<Button size="sm" disabled={busy} onClick={()=>action(()=>workflowRpc('retry_nte_copy_delivery',{p_delivery:m.id}))}>Retry this resend</Button>}
   </li>)}</ol>}
  </>}
 </section>;
}
