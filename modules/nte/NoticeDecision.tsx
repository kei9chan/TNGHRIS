import React,{useEffect,useRef,useState} from 'react';
import Card from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import SignaturePad,{SignaturePadRef} from '../../components/ui/SignaturePad';
import {workflowRpc,phTime} from './workflow';
import MemoEditor from './memo/MemoEditor';
import MemoPreview from './memo/MemoPreview';
import {storedFile} from './memo/files';
import type {Person} from './memo/model';
import NTEDeductionPanel from './NTEDeductionPanel';
const cls='w-full rounded-lg border border-slate-300 bg-white p-3 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
const fields:Record<string,string>={facts:'Established facts',evidence:'Evidence considered',explanation:'Employee explanation or recorded non-submission',findings:'Findings for each allegation',policy:'Applicable company policy',circumstances:'Aggravating and mitigating circumstances',reasons:'Management’s reasons supporting the decision'};
const NoticeDecision:React.FC<{nteId:string;refresh:number;people:Person[];evidence:string[]}>=({nteId,refresh,people,evidence})=>{
 const[w,setW]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[version,setVersion]=useState(0),[reason,setReason]=useState(''),[dates,setDates]=useState(''),[rtw,setRtw]=useState('');
 const sig=useRef<SignaturePadRef>(null),lock=useRef(false);
 const [copy,setCopy]=useState<Blob>();
 const[serviceTime,setServiceTime]=useState('');
 useEffect(()=>{let live=true;workflowRpc('get_nod_workflow',{p_nte_id:nteId}).then(v=>{if(live){setW(v);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[nteId,refresh,version]);
 async function act(action:string,data:any={}){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await workflowRpc('act_on_nod',{p_nte_id:nteId,p_action:action,p_data:data});setVersion(x=>x+1);}catch(e){setError((e as Error).message);}finally{lock.current=false;setBusy(false);}}
 const d=w?.decision,i=w?.implementation,editing=w?.canReview&&['Draft','Rejected'].includes(d?.status);
 return <Card id="notice-of-decision" title="Notice of Decision">
  {error&&<p role="alert" className="mb-3 text-red-600 dark:text-red-300">{error}</p>}
  {!d?<p>No issued decision. Management drafting opens after the response window closes.</p>:<div className="space-y-4">
   <p className="font-semibold">{i?.status||d.status}</p>{d.document_reference&&<p>{d.document_reference} · {phTime(d.sent_to_employee_at)}</p>}
   {editing?<MemoEditor caseId={nteId} decision={d} people={people} evidence={evidence} onSaved={()=>setVersion(v=>v+1)}/>:<>
    {d.review_fields.employeePdf?<Button variant="secondary" onClick={async()=>{try{setCopy(await storedFile(d.review_fields.employeePdf));}catch(e){setError((e as Error).message);}}}>Open employee copy</Button>:<>
    <p className="font-bold">{d.resolution_type==='CaseDismissed'?'Closed — no violation found':d.resolution_type}</p>
    {Object.entries(fields).map(([key,label])=><section key={key}><h3 className="font-semibold">{label}</h3><p className="whitespace-pre-wrap">{d.review_fields[key]||'Not recorded'}</p></section>)}
    <p>Effective date: {d.review_fields.effectiveDate||'Not recorded'}</p>
    {d.resolution_type==='Suspension'&&<div><p>{d.suspension_days} suspension days · {i?.suspensionProgress||d.review_fields.scheduleStatus} · {(i?.scheduled_dates||d.review_fields.dates||[]).join(', ')}</p>{i?.actual_dates?.length>0&&<p>Actual dates served: {i.actual_dates.join(', ')} · Return to work: {i.return_to_work}</p>}</div>}
    </>}
    {!w.isEmployee&&<ul>{d.approver_steps.map((s:any)=><li key={s.userId}>{s.userName}: {s.status}</li>)}</ul>}
   </>}
   {w.canApprove&&<><label className="block">Review comments / rejection reason<textarea className={cls} value={reason} onChange={e=>setReason(e.target.value)}/></label><div className="flex gap-3"><Button disabled={busy} onClick={()=>act('approve',{reason})}>Approve decision</Button><Button disabled={busy||!reason.trim()} variant="secondary" onClick={()=>act('reject',{reason})}>Return for review</Button></div></>}
   {w.isEmployee&&d.status==='Pending Acknowledgement'&&<><p>Acknowledge receipt of this decision. This is not consent to salary deduction.</p><SignaturePad ref={sig}/><Button disabled={busy} onClick={()=>act('acknowledge',{signature:sig.current?.getSignatureDataUrl()})}>Acknowledge Notice of Decision</Button></>}
   {d.resolution_type==='Salary Deduction'&&<NTEDeductionPanel nteId={nteId} refresh={version}/>}
   {w.canReview&&i&&!d.employee_acknowledged_at&&!i.decision_service_at&&<details><summary>Record valid service of the decision</summary><div className="mt-3 space-y-3"><label className="block">Actual receipt date and time — Philippine time<input type="datetime-local" className={cls} value={serviceTime} onChange={e=>setServiceTime(e.target.value)}/></label><label className="block">Proof of valid service<textarea className={cls} value={reason} onChange={e=>setReason(e.target.value)}/></label><Button disabled={busy||!serviceTime||!reason} onClick={()=>act('decision_service',{receivedAt:serviceTime+':00+08:00',proof:reason})}>Record service evidence</Button><p className="text-sm">This does not sign an Authority to Deduct for the employee.</p></div></details>}
   {w.canReview&&i&&d.resolution_type==='Suspension'&&i.status!=='Fully Served'&&<details><summary>Record suspension implementation</summary><div className="mt-3 space-y-3"><label className="block">Dates (YYYY-MM-DD, separated by commas)<input className={cls} value={dates} onChange={e=>setDates(e.target.value)}/></label>
    {i.schedule_status==='TBA'?<Button disabled={busy} onClick={()=>act('schedule',{dates:dates.split(',').map(x=>x.trim())})}>Confirm and send schedule</Button>:<><label className="block">Evidence that the days were fully served<textarea className={cls} value={reason} onChange={e=>setReason(e.target.value)}/></label><label className="block">Return-to-work date<input type="date" className={cls} value={rtw} onChange={e=>setRtw(e.target.value)}/></label><Button disabled={busy} onClick={()=>act('served',{dates:dates.split(',').map(x=>x.trim()),reason,returnToWork:rtw})}>Confirm all suspension days fully served</Button></>}
   </div></details>}
   {w.canReview&&i&&d.status==='Acknowledged'&&!['Suspension','Salary Deduction'].includes(d.resolution_type)&&i.status!=='Completed'&&<><label className="block">Implementation / closure evidence<textarea className={cls} value={reason} onChange={e=>setReason(e.target.value)}/></label><Button disabled={busy||!reason.trim()} onClick={()=>act('complete',{reason})}>Confirm implementation and close</Button></>}
  </div>}
  {copy&&<MemoPreview file={copy} name={d?.document_reference||'Notice-of-Decision'} onClose={()=>setCopy(undefined)}/>}
 </Card>;
}
export default NoticeDecision;
