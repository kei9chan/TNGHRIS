import React from 'react';
import Button from '../../components/ui/Button';
import {downloadSignedReceipt,openServiceProof} from './serviceDocuments';
import {outcomes} from './ServiceReceiptForm';
import {phTime,workflowRpc} from './workflow';
export default function ServiceAttemptEntry({entry,nteId,canComplete,busy,run}:{entry:any;nteId:string;canComplete:boolean;busy:boolean;run:(f:()=>Promise<unknown>)=>void}){
 return <div className="mt-1 space-y-1 rounded border p-3 text-sm">
   <strong>{outcomes[entry.outcome]||entry.outcome}</strong>
   <p>{phTime(entry.actual_at)} · {entry.server_name} · {entry.location}</p>
   <p>Entered by {entry.enteredBy} · {phTime(entry.entered_at)}</p>
   <p>{entry.source}</p>
   {entry.notes&&<p className="whitespace-pre-wrap">{entry.notes}</p>}
   {entry.witnesses&&<p>Witnesses: {entry.witnesses}</p>}
   {entry.tracking&&<p>{entry.carrier} · Tracking {entry.tracking}</p>}
   {entry.prior_attempt&&<p>Linked to prior entry {entry.prior_attempt}</p>}
   <div className="flex flex-wrap gap-2">
     {entry.attachment&&<Button size="sm" variant="secondary" onClick={()=>run(()=>openServiceProof(entry.attachment))}>Download proof</Button>}
     {entry.signed&&<Button size="sm" variant="secondary" onClick={()=>run(()=>downloadSignedReceipt(nteId,entry.id))}>Download signed receipt</Button>}
     {canComplete&&['signed','refused_signature','refused_copy','courier_received'].includes(entry.outcome)&&
       <Button size="sm" disabled={busy} onClick={()=>run(()=>workflowRpc('complete_nte_service',{p_nte_id:nteId,p_attempt:entry.id}))}>{entry.outcome.startsWith('refused')?'Confirm reviewed refusal and mark served':'Mark served'}</Button>}
   </div>
 </div>;
}
