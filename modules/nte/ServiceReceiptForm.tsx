import React,{useRef,useState} from 'react';
import Button from '../../components/ui/Button';
import {workflowRpc} from './workflow';

type Props={
  key?:React.Key;
  nteId:string;
  method:'personal'|'other';
  onRecorded:()=>void;
  onCancel:()=>void;
};

export default function ServiceReceiptForm({nteId,method,onRecorded,onCancel}:Props){
  const [time,setTime]=useState(''),[proof,setProof]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const lock=useRef(false);
  async function save(e:React.FormEvent){
    e.preventDefault();
    if(lock.current||!time||!proof.trim())return;
    lock.current=true;setBusy(true);setError('');
    try{
      await workflowRpc('record_nte_receipt',{
        p_nte_id:nteId,p_received_at:time+'+08:00',
        p_proof:method==='personal'?'Served personally — '+proof.trim():proof.trim()
      });
    }catch(cause){
      setError(cause instanceof Error?cause.message:'Could not save the receipt. Retry here.');
      return;
    }finally{lock.current=false;setBusy(false);}
    onRecorded();
  }
  const field='mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
  return <form onSubmit={save} aria-label="Record service" className="my-2 space-y-3">
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      <label className="block text-sm font-medium">Actual receipt date and time (Philippine time)
        <input type="datetime-local" required className={field} value={time} onChange={e=>setTime(e.target.value)}/></label>
      <Button size="sm" variant="secondary" onClick={() => {
        const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
        setTime(local.format(new Date()).replace(' ', 'T'));
      }}>Use current Philippine time</Button>
      <label className="block text-sm font-medium">Proof of service or document reference
        <textarea required rows={2} className={field} value={proof} onChange={e=>setProof(e.target.value)} placeholder="For example, a signed receiving-copy reference"/></label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" isLoading={busy} disabled={!time||!proof.trim()}>{method==='personal'?'Confirm personally served':'Confirm documented service'}</Button>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </fieldset>
    {error&&<p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  </form>;
}
