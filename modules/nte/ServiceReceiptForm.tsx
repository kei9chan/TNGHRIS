import React, {useRef,useState} from 'react';
import Button from '../../components/ui/Button';
import {useAuth} from '../../hooks/useAuth';
import {supabase} from '../../services/supabaseClient';
import {workflowRpc} from './workflow';
import {downloadIssued,issuedPdf,uploadServiceProof} from './serviceDocuments';

export const outcomes:Record<string,string>={
  documented:'Documented service',signed:'Received and signed', refused_signature:'Received a copy but declined to sign',
  refused_copy:'Declined to receive the copy',unavailable:'Employee unavailable / service not completed',
  courier:'Sent through delivery service',courier_received:'Courier delivery documented',
  external_reply:'Employee reply or explanation received outside HRIS',external_ack:'Explicit employee acknowledgment received outside HRIS',correction:'Dated correction',
};
const field='mt-1 block w-full min-w-0 rounded-lg border border-slate-300 bg-white p-2 text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-white';
type Entry={id:string;outcome:string;tracking?:string;actual_at:string};
type Props={nteId:string;method:'personal'|'other';onRecorded:()=>void;onCancel:()=>void;attempts?:Entry[];completed?:boolean};
function manilaNow(){
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date()).replace(' ','T');
}

export default function ServiceReceiptForm({nteId,method,onRecorded,onCancel,attempts=[],completed=false}:Props){
  const {user}=useAuth();
  const [outcome,setOutcome]=useState(method==='other'?'external_reply':completed?'correction':'signed');
  const [server,setServer]=useState(user?.name||''),[location,setLocation]=useState(''),[time,setTime]=useState(manilaNow);
  const [notes,setNotes]=useState(''),[witnesses,setWitnesses]=useState(''),[carrier,setCarrier]=useState(''),[tracking,setTracking]=useState('');
  const [prior,setPrior]=useState(''),[source,setSource]=useState('Employee email reply'),[verified,setVerified]=useState(false);
  const [identity,setIdentity]=useState(false),[file,setFile]=useState<File|null>(null);
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const lock=useRef(false),command=useRef(crypto.randomUUID()),upload=useRef<{file:File;path:string}|null>(null);
  const choices=attempts.filter(a=>outcome==='correction'||a.outcome==='courier');
  const external=outcome==='external_ack'||outcome==='external_reply';
  const requireFile=external||['courier','courier_received'].includes(outcome);
  async function run(action:()=>Promise<void>){
    if(lock.current)return;lock.current=true;setBusy(true);setError('');
    try {await action();} catch(e){setError(e instanceof Error?e.message:'Could not save. Your entries are still here.');}
    finally {lock.current=false;setBusy(false);}
  }
  async function save(){
    if(requireFile&&!file)throw Error('Attach the supporting record.');
    if(external && file?.name.toLowerCase().endsWith('.eml')){
      const headers=(await file.slice(0,65536).text()).split(/\r?\n\r?\n/,1)[0].replace(/\r?\n[ \t]+/g,' ');
      if(/^auto-submitted:\s*(?!no(?:[; \t]|$))[^\s]+|^x-auto(?:reply|respond):\s*(?!no\b|false\b)\S+/im.test(headers)) throw Error('This email identifies itself as an automatic reply. Attach the employee’s own response.');
    }
    if(['signed','refused_signature','refused_copy','courier','courier_received'].includes(outcome)) await issuedPdf(nteId);
    if(file && upload.current?.file!==file)upload.current={file,path:await uploadServiceProof(nteId,file)};
    await workflowRpc('record_nte_attempt',{p_nte_id:nteId,p_command:command.current,p_outcome:outcome,p_actual_at:time+'+08:00',
      p_details:{server,location,notes,witnesses,carrier:outcome==='courier'?carrier:null,tracking:outcome==='courier'?tracking:null,
        prior:['correction','courier_received'].includes(outcome)?prior:null,attachment:file?upload.current?.path:null,
        method:external?source:null,humanVerified:external&&verified}});
    onRecorded();
  }
  async function present(){
    if(!identity||!location.trim())throw Error('Verify the employee’s identity and enter the location.');
    await issuedPdf(nteId);
    const token=await workflowRpc<string>('start_nte_signing',{p_nte_id:nteId,p_location:location});
    const {error}=await supabase.auth.signOut({scope:'local'});
    if(error || (await supabase.auth.getSession()).data.session)throw Error('HR sign-out could not be confirmed. Keep the device with HR and retry.');
    sessionStorage.setItem('nte-signing-ticket',token);
    window.location.replace('/nte-signing');
  }
  return <form className="my-3 space-y-3 rounded-lg border p-3" aria-label="Record service" onSubmit={e=>{e.preventDefault();void run(save);}}>
    <fieldset disabled={busy} className="space-y-3">
      <label className="block">Outcome<select className={field} value={outcome} onChange={e=>{setOutcome(e.target.value);setPrior('');}}>
        {Object.entries(outcomes).filter(([k])=>k!=='documented' && (!completed||['correction','external_ack','external_reply'].includes(k)) && (k!=='correction'||attempts.length) && (k!=='courier_received'||attempts.some(a=>a.outcome==='courier'))).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Actual date and time (Manila)<input className={field} type="datetime-local" step="1" value={time} required onChange={e=>setTime(e.target.value)}/></label>
        <label>Person who served or verified the record<input className={field} required maxLength={180} value={server} onChange={e=>setServer(e.target.value)}/></label>
        <label>Location or channel<input className={field} required maxLength={250} placeholder="HR office, email, or delivery address" value={location} onChange={e=>setLocation(e.target.value)}/></label>
        <label>Witnesses and statements (if any)<input className={field} maxLength={1500} value={witnesses} onChange={e=>setWitnesses(e.target.value)}/></label>
      </div>
      {!external&&outcome!=='correction'&&<div className="space-y-1"><Button type="button" size="sm" variant="secondary" onClick={()=>void run(()=>downloadIssued(nteId))}>Download exact NTE to serve</Button>
        <p className="text-sm">Offer the employee a paper copy or help them download their individual copy from HRIS.</p></div>}
      {outcome==='signed'&&<div className="space-y-2 rounded-lg bg-violet-50 p-3 text-violet-950">
        <label className="block"><input type="checkbox" checked={identity} onChange={e=>setIdentity(e.target.checked)}/> I verified the employee’s identity and will witness their signature.</label>
        <Button type="button" size="sm" disabled={!identity||!location.trim()} onClick={()=>void run(present)}>Present NTE to employee</Button>
        <p className="text-xs">HR will sign out on this device. Hand it over when the employee’s notice appears. Sign in again to return to HR.</p>
      </div>}
      {outcome==='courier'&&<div className="grid gap-3 sm:grid-cols-2"><label>Delivery service<input className={field} required value={carrier} onChange={e=>setCarrier(e.target.value)}/></label>
        <label>Tracking number<input className={field} required value={tracking} onChange={e=>setTracking(e.target.value)}/></label></div>}
      {['courier_received','correction'].includes(outcome)&&<label className="block">Related entry<select className={field} required value={prior} onChange={e=>setPrior(e.target.value)}><option value="">Select an entry</option>{choices.map(a=><option key={a.id} value={a.id}>{outcomes[a.outcome]} · {a.tracking||new Date(a.actual_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</option>)}</select></label>}
      {external&&<><label className="block">Receipt method<select className={field} value={source} onChange={e=>setSource(e.target.value)}>
        {['Employee email reply','Employee written explanation','Other explicit acknowledgment'].filter(v=>outcome==='external_ack'||v!=='Other explicit acknowledgment').map(v=><option key={v}>{v}</option>)}</select></label>
        <label className="block"><input type="checkbox" required checked={verified} onChange={e=>setVerified(e.target.checked)}/> {outcome==='external_ack'?'I verified that the employee explicitly confirmed receipt of this NTE.':'I verified that the employee personally responded about this NTE.'}</label></>}
      <label className="block">Service notes<textarea className={field} rows={3} required={outcome!=='courier'} maxLength={5000} value={notes} onChange={e=>setNotes(e.target.value)}
        placeholder={outcome==='refused_signature'?'Describe when the employee took the copy, declined to sign, and who witnessed it.':'Record what happened and identify any supporting evidence.'}/></label>
      <label className="block">Supporting file {requireFile?'(required)':'(optional)'}<input className="block max-w-full py-2" type="file" accept=".pdf,.jpg,.jpeg,.png,.docx,.eml" required={requireFile} onChange={e=>setFile(e.target.files?.[0]||null)}/></label>
      <div className="flex flex-wrap gap-2"><Button type="submit" isLoading={busy}>Save record</Button><Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button></div>
    </fieldset>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
  </form>;
}
