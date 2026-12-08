import React,{useEffect,useRef,useState} from 'react';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import SignaturePad,{SignaturePadRef} from '../../components/ui/SignaturePad';
import {NTE} from '../../types';
import {deadlineLabel,phTime,workflowRpc,uploadResponse,validateAttachment,validateLink,openResponseAttachment} from './workflow';
import NoticeDecision from './NoticeDecision';
import ServiceReceiptForm from './ServiceReceiptForm';
import ServiceAttemptEntry from './ServiceAttemptEntry';
import NTEServiceEmail from './NTEServiceEmail';
const inputClass='w-full rounded-lg border border-slate-300 bg-white p-3 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
const NTEWorkflowPanel:React.FC<{nte:NTE;people:{id:string;name:string;title:string}[];onChanged:()=>void}>=({nte,onChanged,people})=>{
 const[w,setW]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0);
 const[text,setText]=useState(''),[link,setLink]=useState(''),[file,setFile]=useState<File|null>(null);
 const [serviceMethod,setServiceMethod]=useState<'personal'|'other'|null>(null);
 const signature=useRef<SignaturePadRef>(null),lock=useRef(false),uploaded=useRef<{file:File,path:string}|null>(null);
 useEffect(()=>{let active=true;setW(null);workflowRpc('get_nte_response_workflow',{p_nte_id:nte.id}).then(v=>{if(active)setW(v);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[nte.id,refresh]);
 async function run(fn:()=>Promise<unknown>){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await fn();setRefresh(x=>x+1);onChanged();}catch(e){setError(e instanceof Error?e.message:'Unable to save. Please retry.');}finally{lock.current=false;setBusy(false);}}
 useEffect(()=>{if(window.location.hash==='#nte-receipt')document.getElementById('nte-receipt')?.scrollIntoView();},[nte.id]);
 const reload=()=>{setServiceMethod(null);setRefresh(v=>v+1);onChanged();};
 const acknowledge=()=>run(()=>workflowRpc('record_nte_receipt',{p_nte_id:nte.id}));
 const submit=()=>run(async()=>{
  if(!text.trim())throw new Error('Enter your written explanation.');validateLink(link);
  if(signature.current?.isEmpty())throw new Error('Sign your written explanation before submitting.');
  let path:string|null=null;if(file){if(uploaded.current?.file!==file)uploaded.current={file,path:await uploadResponse(nte.id,file)};path=uploaded.current.path;}
  await workflowRpc('submit_nte_explanation',{p_nte_id:nte.id,p_explanation:text,p_signature:signature.current?.getSignatureDataUrl(),p_link:link.trim()||null,p_attachment:path});
 });
 return <div id="nte-receipt" className="space-y-5 scroll-mt-6">
  <Card title="Receipt and written explanation">
   {error&&<p role="alert" className="mb-3 text-red-600 dark:text-red-300">{error}</p>}
   {!w?<p>Loading response window…</p>:<div className="space-y-4">
    {!w.published?<p>Pending issuance. No employee response period has started.</p>:!w.receipt?<>
     <p><strong>Awaiting receipt.</strong> The response period starts only when receipt or valid service is documented.</p>
    </>:<><p>Received: <strong>{phTime(w.receipt.received_at)}</strong></p><p className="rounded-lg bg-violet-50 p-3 text-violet-950 dark:bg-violet-950 dark:text-violet-100">Written explanation due: <strong>{deadlineLabel(w.receipt.deadline_exclusive)}</strong></p>
     {w.receipt.closed_at&&<p className="font-semibold">{w.receipt.non_submission_notice?'For Management Review and Decision — No Response':'For Management Review and Decision'}</p>}
     {w.receipt.non_submission_notice&&<details><summary>Notice of non-submission</summary><p className="mt-3 whitespace-pre-wrap">{w.receipt.non_submission_notice}</p></details>}
    </>}
    {w.published&&<div className="space-y-3">
     {w.assignee&&<p>Assigned for service: <strong>{w.assignee}</strong></p>}
     {w.employeeConfirmed&&<p><strong>Employee Acknowledged</strong></p>}
     {w.isRecipient&&!w.employeeConfirmed&&nte.body?.trim()&&nte.status!=='Closed'&&<><p>{w.wording}</p><Button disabled={busy} onClick={acknowledge}>Confirm receipt</Button></>}
     {w.formalRequired&&<p>Formal service pending</p>}
     {w.formalCompleted&&<p>Marked served by HR · {phTime(w.formalCompleted)}</p>}
     {w.canRecordService&&nte.status!=='Closed'&&<>{serviceMethod?
       <ServiceReceiptForm key={nte.id+serviceMethod} nteId={nte.id} method={serviceMethod} attempts={w.attempts} completed={!!w.formalCompleted}
        onCancel={()=>setServiceMethod(null)} onRecorded={reload}/>:
       <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={()=>setServiceMethod('personal')}>{w.formalCompleted?'Add dated correction':'Record personal service'}</Button>
        <Button disabled={busy} variant="secondary" onClick={()=>setServiceMethod('other')}>Record employee reply or acknowledgment</Button>
        {!w.formalRequired&&!w.formalCompleted&&<Button disabled={busy} variant="secondary" onClick={()=>run(()=>workflowRpc('require_nte_formal_service',{p_nte_id:nte.id}))}>Require formal service</Button>}
        {w.receipt&&!w.formalRequired&&!w.formalCompleted&&['Employee acknowledgment','Employee explanation','External acknowledgment'].includes(w.receipt.method)&&<Button disabled={busy} onClick={()=>run(()=>workflowRpc('complete_nte_electronic_service',{p_nte_id:nte.id}))}>Mark served from electronic receipt</Button>}
       </div>}</>}
    </div>}
    {w.canRespond&&<div className="space-y-4 border-t pt-4">
     <h3 className="text-lg font-bold">Reply to this NTE</h3>
     <label className="block">Your written explanation<textarea rows={7} maxLength={50000} className={inputClass} value={text} onChange={e=>setText(e.target.value)}/></label>
     <label className="block">Attachment (optional, maximum 5 MB)<input type="file" accept=".pdf,.jpg,.jpeg,.png,.docx" className="block w-full py-3" onChange={e=>{try{const f=e.target.files?.[0]||null;if(f)validateAttachment(f);setFile(f);setError('');}catch(err){setError((err as Error).message);e.target.value='';setFile(null);}}}/></label>
     <label className="block">Or paste an attachment link (optional)<input type="url" className={inputClass} placeholder="https://…" value={link} onChange={e=>setLink(e.target.value)}/></label>
     <p className="text-sm">For a linked document, give HR permission to open it. The 5 MB limit applies to uploaded files.</p>
     <p className="font-medium">Your signature</p><SignaturePad ref={signature}/>
     <Button disabled={busy} onClick={submit}>{busy?'Saving…':'Submit written explanation'}</Button>
    </div>}
    {nte.employeeResponse&&<section className="space-y-2"><h3 className="font-bold">Submitted explanation</h3><p className="whitespace-pre-wrap">{nte.employeeResponse}</p>{nte.responseDate&&<p>{phTime(nte.responseDate.toISOString())}</p>}
     {nte.employeeResponseEvidenceUrl&&<a className="block break-all text-violet-600 underline" href={nte.employeeResponseEvidenceUrl} target="_blank" rel="noreferrer">Open linked attachment</a>}
     {w.receipt?.response_attachment&&<Button variant="secondary" onClick={()=>openResponseAttachment(w.receipt.response_attachment).catch(e=>setError(e.message))}>Download attachment</Button>}
    </section>}
    {w.receipt&&<NTEServiceEmail nteId={nte.id} refresh={refresh} onChanged={()=>{setRefresh(v=>v+1);onChanged();}}/>}
    <details open={w.formalRequired||undefined}><summary className="cursor-pointer font-semibold">Case timeline</summary><ol className="mt-3 space-y-2">{w.events.map((e:any)=><li key={e.id}>{phTime(e.occurred_at)} — {e.event==='Employee dashboard notification delivered'?'Notification posted in HRIS (not proof of receipt)':e.event}
     {e.details?.assignee && <p>Assigned to {e.details.assigneeName || people.find(p=>p.id===e.details.assignee)?.name || 'HR staff'}{e.details.assignedBy?' by '+e.details.assignedBy:''}</p>}
     {e.details?.attemptId && w.attempts?.some((a:any)=>a.id===e.details.attemptId) && e.event!=='HR marked NTE served' && <ServiceAttemptEntry nteId={nte.id} entry={w.attempts.find((a:any)=>a.id===e.details.attemptId)} canComplete={w.canRecordService && !w.formalCompleted && (!String(e.details.outcome||'').startsWith('refused')||w.canReviewRefusal)} busy={busy} run={run}/>}
     {e.details?.version && <span className="ml-2 text-xs">Version {e.details.version}</span>}
     {e.details?.serviceEmail&&<div className="mt-1 break-words text-sm text-slate-600 dark:text-slate-300">
      {e.details.subject&&<p>{e.details.subject}</p>}
      {e.details.providerId&&<p>Message ID: {e.details.providerId}</p>}
      {e.details.status&&<p>Status: {e.details.status}</p>}
      {e.details.to&&<p>To: {e.details.to.join(', ')}</p>}
      {e.details.cc&&<p>CC: {e.details.cc.join(', ')}</p>}
      {e.details.sentAt&&<p>Sent: {phTime(e.details.sentAt)}</p>}
      {e.details.error&&<p>{e.details.error}</p>}
     </div>}
    </li>)}</ol></details>
   </div>}
  </Card>
  {w?.published&&<NoticeDecision key={nte.id} nteId={nte.id} people={people} evidence={[nte.evidenceUrl||'',nte.employeeResponseEvidenceUrl||'']} refresh={refresh}/>}
 </div>;
}
export default NTEWorkflowPanel;
