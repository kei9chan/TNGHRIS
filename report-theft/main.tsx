import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { createRoot } from 'react-dom/client';
import { compressEvidencePhoto } from '../utils/compressEvidencePhoto';
import './style.css';

type Unit = {id:string;name:string};
const endpoint = '/api/report-theft';
const preselected = new URLSearchParams(location.search).get('unit') || '';
function hex(bytes: Uint8Array) { return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''); }
function makeClaimCode() { return hex(crypto.getRandomValues(new Uint8Array(16))).toUpperCase().match(/.{4}/g)!.join('-'); }
async function preparePhoto(file: File) {
  const jpeg = await compressEvidencePhoto(file);
  return new Promise<string>((resolve,reject)=>{
    const reader = new FileReader();
    reader.onload = ()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror = ()=>reject(new Error('Could not read the photo.'));
    reader.readAsDataURL(jpeg);
  });
}

function UnitQr({unit}:{key?:React.Key;unit:Unit}) {
  const [open,setOpen] = useState(false);
  const [qr,setQr] = useState('');
  const [error,setError] = useState('');
  const url = new URL('/report-theft/',location.origin);
  url.searchParams.set('unit',unit.id);
  useEffect(()=>{
    if (!open) return;
    let current=true;
    QRCode.toDataURL(url.href,{width:768,margin:4,errorCorrectionLevel:'M'})
      .then(src=>{if(current)setQr(src);}).catch(()=>{if(current)setError('Could not create the QR code. Reopen the QR to retry.');});
    return ()=>{current=false;};
  },[open,url.href]);
  return <section className="qr">
    <button className="text-button no-print" type="button" aria-expanded={open} onClick={()=>{setOpen(!open);setError('');}}>{open?'Hide QR code':'Get this BU’s QR code'}</button>
    {open && <div className="poster"><h2>Report Theft &amp; Get a Reward</h2><p>{unit.name}</p>
      {qr && <><img width="218" height="218" src={qr} alt={'Anonymous reporting QR for '+unit.name}/><p>Scan to report anonymously to BOD.</p><p>₱10,000 for a qualifying verified report · ₱20,000 total for a qualifying live alert.</p>
      <div className="actions no-print"><a href={qr} download={'Report-Theft-'+unit.name.replace(/[^A-Za-z0-9]+/g,'-')+'.png'}>Download QR</a><button type="button" onClick={()=>window.print()}>Print poster</button></div></>}
      {error && <p role="alert">{error}</p>}
    </div>}
  </section>;
}

function Portal() {
  const [units,setUnits]=useState<Unit[]>([]), [loaded,setLoaded]=useState(false), [retry,setRetry]=useState(0);
  const [unit,setUnit]=useState(preselected), [timing,setTiming]=useState(''), [where,setWhere]=useState(''), [what,setWhat]=useState(''), [when,setWhen]=useState('');
  const [file,setFile]=useState<File|null>(null), [busy,setBusy]=useState(false), [error,setError]=useState(''), [loadError,setLoadError]=useState('');
  const [code]=useState(makeClaimCode), [receipt,setReceipt]=useState(''), [copied,setCopied]=useState(false);
  useEffect(()=>{
    let current=true;
    setLoadError('');
    fetch(endpoint,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'})
      .then(async r=>{if(!r.ok)throw Error();const v=await r.json();if(!Array.isArray(v.units))throw Error();return v.units as Unit[];})
      .then(list=>{if(current){setUnits(list);setLoaded(true);if(!list.some(u=>u.id===preselected))setUnit('');}})
      .catch(()=>{if(current)setLoadError('Business units could not load.');});
    return ()=>{current=false;};
  },[retry]);
  const selected=units.find(u=>u.id===unit);

  async function submit(e:React.FormEvent) {
    e.preventDefault(); if(busy||!selected||!timing)return;
    setBusy(true);setError('');
    try {
      const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code.replaceAll('-','')));
      const photo=file?await preparePhoto(file):null;
      const response=await fetch(endpoint,{method:'POST',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({unit,timing,location:where.trim(),observation:what.trim(),
          when:timing==='earlier'?when.trim():null,photo,claim_digest:hex(new Uint8Array(hash))})});
      const data=await response.json();
      if(response.status===409){setReceipt('previous');return;}
      if(!response.ok||!data.received_at)throw new Error(data.error||'Could not confirm receipt. Retry from this page.');
      setReceipt(data.received_at);
    } catch(cause){setError((cause as Error).message || 'Could not confirm receipt. Retry from this page.');}
    finally{setBusy(false);}
  }
  if(receipt)return <section className="card receipt"><p className="brand">The Nextperience Group</p><h1>Report received</h1>
    {receipt!=='previous' && <p>Received {new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date(receipt))} · Manila time</p>}
    <h2>Your private claim code</h2><output>{code}</output>
    <p>Save this code before closing the page. You’ll need it for follow-up and any approved reward. BOD cannot recover a lost code.</p>
    <div className="actions"><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(code);setCopied(true);}catch{setError('Select and copy the code above.');}}}>{copied?'Copied':'Copy code'}</button>
    <a download="TNG-private-claim-code.txt" href={'data:text/plain;charset=utf-8,'+encodeURIComponent('TNG HRIS private claim code\n'+code+'\nKeep this code private.')}>Save code as file</a></div>
    {error&&<p role="status">{error}</p>}</section>;
  return <><section className="card no-print"><p className="brand">The Nextperience Group</p><h1>Report Theft &amp; Get a Reward</h1>
    <p>Send a private report to BOD without signing in. You can leave out your name and contact details.</p>
    <p className="rewards"><strong>₱10,000</strong> for the first qualifying report BOD verifies. <strong>₱20,000 total</strong> if you report it while it’s happening. One reward per incident.</p>
    <form onSubmit={submit}><fieldset disabled={busy}>
      <label>Business unit<select required value={unit} onChange={e=>setUnit(e.target.value)}><option value="">Choose business unit</option>{units.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
      {loadError&&<p role="alert">{loadError} <button type="button" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>}
      {loaded&&preselected&&!units.some(u=>u.id===preselected)&&<p>This QR code’s unit is unavailable. Select the correct active unit above.</p>}
      <fieldset className="timing"><legend>When did it happen?</legend>
        {[['live','Happening Now'],['earlier','Earlier Incident']].map(([v,label])=><label key={v}><input required type="radio" name="timing" value={v} checked={timing===v} onChange={()=>setTiming(v)}/>{label}</label>)}
      </fieldset>
      {timing==='earlier'&&<label>Approximate date and time (Manila)<input value={when} maxLength={160} required onChange={e=>setWhen(e.target.value)} placeholder="For example, Saturday around closing"/></label>}
      <label>Where exactly?<input required value={where} maxLength={160} onChange={e=>setWhere(e.target.value)} placeholder="Station, room, or disposal point"/></label>
      <label>What did you see?<textarea required value={what} rows={4} maxLength={3000} onChange={e=>setWhat(e.target.value)}/></label>
      <label>Photo (optional)<input type="file" accept="image/*" onChange={e=>setFile(e.target.files?.[0]||null)}/></label>
      <p className="hint">Your safety comes first. You can report immediately without taking a photo or confronting anyone.</p>
      <button className="submit" disabled={busy||!selected||!timing||!where.trim()||!what.trim()||(timing==='earlier'&&!when.trim())}>{busy?'Sending…':timing==='live'?'Send live alert':'Send private report'}</button>
    </fieldset>{error&&<p role="alert">{error}</p>}</form></section>
    {selected&&<UnitQr key={selected.id} unit={selected}/>}</>;
}
createRoot(document.getElementById('root')!).render(<Portal/>);
