import React,{useEffect,useRef,useState} from 'react';
import {ClaimData,manilaTime,peso,priorityText,reviewStatuses} from '../utils/theftClaim';
import {claimRequest,preparePhoto} from './service';
import ClaimReward from './ClaimReward';

function Evidence({code,entry}:{code:string;entry:string}) {
  const [src,setSrc]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function show(){
    setBusy(true);setError('');
    try{const data=await claimRequest<{photo:string}>(code,{action:'photo',entry});setSrc(data.photo);}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <>{src?<img className="evidence" alt="Photo attached to this reply" src={'data:image/jpeg;base64,'+src}/>:
    <button type="button" disabled={busy} onClick={show}>{busy?'Opening…':'View attached photo'}</button>}{error&&<p role="alert">{error}</p>}</>;
}
export default function Claim({initialCode}:{initialCode:string}) {
  const [code,setCode]=useState(initialCode),[data,setData]=useState<ClaimData|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[sent,setSent]=useState('');
  const [body,setBody]=useState(''),[file,setFile]=useState<File|null>(null);
  const entry=useRef(crypto.randomUUID()),fileInput=useRef<HTMLInputElement>(null),epoch=useRef(0);
  async function lookup(value:string){
    const op=++epoch.current;setBusy(true);setError('');setSent('');
    try{const found=await claimRequest<ClaimData>(value,{action:'lookup'});if(op===epoch.current)setData(found);}
    catch(e){if(op===epoch.current)setError((e as Error).message);}
    finally{if(op===epoch.current)setBusy(false);}
  }
  useEffect(()=>{if(initialCode)void lookup(initialCode);return ()=>{epoch.current++;};},[initialCode]);
  async function reply(e:React.FormEvent){
    e.preventDefault();if(busy||(!body.trim()&&!file))return;
    const op=++epoch.current;setBusy(true);setError('');setSent('');
    try{
      const photo=file?await preparePhoto(file):null;
      const next=await claimRequest<ClaimData>(code,{action:'reply',entry:entry.current,body:body.trim(),photo});
      if(op!==epoch.current)return;
      setData(next);setBody('');setFile(null);entry.current=crypto.randomUUID();
      if(fileInput.current)fileInput.current.value='';
      setSent('Your proof was sent to BOD. Your original report time is saved.');
    }catch(e){if(op===epoch.current)setError((e as Error).message);}finally{if(op===epoch.current)setBusy(false);}
  }
  function close(){epoch.current++;setData(null);setCode('');setBody('');setFile(null);setError('');setSent('');entry.current=crypto.randomUUID();}
  return <section className="card"><p className="brand">The Nextperience Group</p><h1>Check My Claim</h1>
    {!data?<><p>Use the private code from your receipt to check the outcome, read BOD’s questions, add proof, and claim an approved reward.</p>
      <form onSubmit={e=>{e.preventDefault();if(!busy)void lookup(code);}}><fieldset disabled={busy}>
        <label>Private claim code<input value={code} autoComplete="off" spellCheck={false} autoCapitalize="characters" required maxLength={100}
          placeholder="Enter your 32-character code" onChange={e=>setCode(e.target.value)}/></label>
        <button className="submit" disabled={busy||!code.trim()}>{busy?'Checking…':'Open my claim'}</button></fieldset></form>
      <p className="hint">Anyone with this code can open the claim. BOD cannot recover a lost code.</p></>:
      <><p>{data.unit_name} · {data.location}</p><div className="claim-status"><strong>{reviewStatuses[data.status]}</strong>
        <span>Received {manilaTime(data.received_at)} · Manila</span>
        <span>{data.timing==='live'?'Live report':'Earlier incident'} · {peso(data.amount)} offered when you reported</span></div>
      {!data.payout&&priorityText[data.priority]&&<p>{priorityText[data.priority]}</p>}
      <ClaimReward claim={data} code={code} busy={busy} onBusy={setBusy} onUpdate={next=>{setData(next);setError('');setSent('');}}/>
      <div className="actions"><button disabled={busy} onClick={()=>void lookup(code)}>Refresh status</button><button disabled={busy} onClick={close}>Close claim</button></div>
      <h2>Messages and proof</h2>
      {data.messages.length===0?<p className="hint">BOD’s questions and your replies will appear here.</p>:
      <ol className="thread">{data.messages.map(m=><li key={m.id}><strong>{m.kind==='reply'?'You':'BOD'}</strong> <small>{manilaTime(m.time)} · Manila</small>
        {m.body&&<p>{m.body}</p>}{m.has_photo&&<Evidence code={code} entry={m.id}/>}</li>)}</ol>}
      {data.status!=='confirmed'&&<form onSubmit={reply}><fieldset disabled={busy}>
        <label>Add information or proof<textarea rows={3} maxLength={3000} value={body} onChange={e=>{entry.current=crypto.randomUUID();setBody(e.target.value);}}/></label>
        <label>Evidence photo (optional)<input ref={fileInput} type="file" accept="image/*" onChange={e=>{entry.current=crypto.randomUUID();setFile(e.target.files?.[0]||null);}}/></label>
        <p className="hint">Keep names and details that could identify you out of your message and photo.</p>
        <button className="submit" disabled={busy||(!body.trim()&&!file)}>{busy?'Please wait…':'Send proof to BOD'}</button>
      </fieldset></form>}</>}
    {error&&<p role="alert">{error}</p>}{sent&&<p role="status">{sent}</p>}
  </section>;
}
