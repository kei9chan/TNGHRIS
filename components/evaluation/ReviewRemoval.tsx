import React, {useCallback, useEffect, useState} from 'react';
import {useAuth} from '../../hooks/useAuth';
import {supabase} from '../../services/supabaseClient';
import {Role} from '../../types';
import type {Review} from './reviewMonitorModel';
import Modal from '../ui/Modal';
import ActionItemCard from '../dashboard/ActionItemCard';

type Request = {id:string; employee:string; evaluation:string; title:string; name:string;
  due:string|null; requestedBy:string; reason:string; requestedAt:string; answers:number; complete:boolean};
type Workspace = {head:boolean; enabled:boolean; pending:Request[]};
const formatDay=(date:string|null)=>date?new Date(date+'T12:00:00Z').toLocaleDateString('en-PH',
  {timeZone:'Asia/Manila',day:'numeric',month:'short',year:'numeric'}):'No deadline';

function useRemovalQueue(headOnly=false){
  const {user}=useAuth();
  const roles=user?.roles?.length?user.roles:user?[user.role]:[];
  const enabled=roles.includes(Role.HRManager)||(!headOnly&&roles.includes(Role.HRStaff));
  const [data,setData]=useState<Workspace|null>(null);
  const [failure,setFailure]=useState('');
  const [revision,setRevision]=useState(0);
  const reload=useCallback(()=>setRevision(n=>n+1),[]);
  useEffect(()=>{
    let active=true;
    setFailure('');setData(null);
    if(!enabled)return;
    Promise.resolve(supabase.rpc('evaluation_removal_workspace')).then(({data,error})=>{
      if(error)throw error;
      if(active)setData(data);
    }).catch(()=>{if(active)setFailure('Evaluation deletion requests could not load.');});
    window.addEventListener('focus',reload);
    return ()=>{active=false;window.removeEventListener('focus',reload);};
  },[enabled,user?.id,revision,reload]);
  return {data,failure,reload};
}

export function useEvaluationRemovalAction(){
  const {data,failure,reload}=useRemovalQueue(true);
  if(failure)return <p role="alert">{failure} <button className="underline" onClick={reload}>Retry</button></p>;
  if(!data?.head||!data.pending.length)return null;
  const n=data.pending.length;
  return <ActionItemCard title="Evaluation deletion requests" icon={<span aria-hidden="true">−</span>}
    colorClass="bg-rose-100 text-rose-800" date={String(n)+' pending'} link="/evaluation/reviews?deletions=1"
    subtitle={data.pending[0].name+' · '+data.pending[0].requestedBy}/>;
}

export function useReviewRemoval(onRemoved:()=>void){
  const {data,failure,reload}=useRemovalQueue();
  const [selection,setSelection]=useState<{name:string;title:string;employee:string;evaluation:string;due:string|null;request?:Request}|null>(null);
  const [reason,setReason]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const close=()=>{if(!busy){setSelection(null);setReason('');setError('');}};
  const act=async(action:'request'|'delete'|'approve'|'decline')=>{
    if(!selection||busy)return;
    setBusy(true);setError('');setMessage('');
    try{
      const {data:out,error:err}=await supabase.rpc('evaluation_removal',{p_evaluation:selection.evaluation,
        p_employee:selection.employee,p_reason:reason.trim(),p_action:action,p_request:selection.request?.id??null});
      if(err)throw err;
      const removed=out.state==='approved'||out.state==='direct';
      setMessage(removed?'Review removed for '+selection.name+'. Responses and decision history were retained.':
        out.state==='declined'?'Request declined. The review remains in place.':'Deletion sent to Jed’s Action Items. The review stays on the dashboard until approved.');
      setSelection(null);setReason('');reload();
      if(removed)onRemoved();
    }catch(e){setError((e as Error).message||'Could not save this decision. Refresh and try again.');reload();}
    finally{setBusy(false);}
  };
  const button=(r:Review)=>{
    if(!data?.enabled||r.done||r.evaluation.status!=='InProgress')return null;
    const pending=data.pending.find(p=>p.evaluation===r.evaluation.id&&p.employee===r.employeeId);
    if(pending&&!data.head)return <span className="text-sm font-semibold">Awaiting Jed</span>;
    return <button type="button" className="!text-rose-700 dark:!text-rose-300" onClick={()=>setSelection({
      employee:r.employeeId,evaluation:r.evaluation.id,title:r.evaluation.name,name:r.name,due:r.due||null,request:pending
    })}>{pending?'Review deletion':data.head?'Delete review':'Request deletion'}</button>;
  };
  const request=selection?.request;
  const destructive='rounded-lg bg-rose-700 px-4 py-2 font-semibold text-white disabled:opacity-50';
  const panel=<>
    {failure&&<p role="alert">{failure} <button className="underline" onClick={reload}>Retry</button></p>}
    {message&&<p role="status" className="my-3 rounded-lg bg-emerald-50 p-3 text-emerald-900">{message}</p>}
    {data&&!data.enabled&&<p role="alert">Deletion is unavailable. Check the active HR Head assignment.</p>}
    {data?.head&&data.pending.length>0&&<section className="my-4 rounded-xl border bg-white p-4 dark:bg-slate-900">
      <h2 className="text-lg font-bold">Evaluation deletion requests ({data.pending.length})</h2>
      {data.pending.map(item=><div key={item.id} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <div><strong>{item.name} · {item.title}</strong><p className="text-sm">Due {formatDay(item.due)} · Requested by {item.requestedBy}</p>
          <p className="max-w-3xl break-words text-sm">{item.reason}</p></div>
        <button className="rounded-lg border px-4 py-2 font-semibold" onClick={()=>setSelection({...item,request:item})}>Review request</button>
      </div>)}
    </section>}
    {selection&&<Modal isOpen onClose={close} size="lg" title={request?'Review deletion request':data?.head?'Delete this review?':'Request deletion from Jed'}>
      <div className="space-y-4">
        <div><strong>{selection.name}</strong><p>{selection.title}</p><p>Due {formatDay(selection.due)}</p></div>
        {request&&<div className="rounded-lg border p-3"><strong>Requested by {request.requestedBy}</strong>
          <p className="break-words">{request.reason}</p><p>{request.answers} existing responses</p></div>}
        {request?.complete?<p>This review has since closed. You can decline this request.</p>:
          <p>Deletion removes only this employee’s review from active schedules, reminders and totals. Saved responses and the decision history are retained.</p>}
        <label className="block text-sm font-medium">{request?'Decision note (optional)':'Reason for deletion'}
          <textarea autoFocus value={reason} onChange={e=>setReason(e.target.value)} rows={3} maxLength={1000}
            placeholder={request?'Add a note':'For example, replaced by the December review'} className="mt-1 w-full rounded-lg border p-3 dark:bg-slate-900"/></label>
        {error&&<p role="alert" className="text-rose-700">{error}</p>}
        <div className="flex flex-wrap justify-end gap-3">
          <button disabled={busy} className="px-3 py-2" onClick={close}>Cancel</button>
          {request?<><button disabled={busy} className="rounded-lg border px-4 py-2" onClick={()=>void act('decline')}>Decline</button>
            {!request.complete&&<button disabled={busy||!data?.head} className={destructive} onClick={()=>void act('approve')}>Approve deletion</button>}</>:
            <button className={destructive} disabled={busy||!data?.enabled||reason.trim().length<3}
              onClick={()=>void act(data?.head?'delete':'request')}>{data?.head?'Delete review':'Send to Jed'}</button>}
        </div>
      </div>
    </Modal>}
  </>;
  return {button,panel};
}
