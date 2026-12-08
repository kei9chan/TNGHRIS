import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { createRoot } from 'react-dom/client';
import Claim from './Claim';
import {FilePicker,FileUploads} from './Files';
import {endpoint,privacy} from './service';
import {peso,manilaTime,foodDrinkLabel,foodDrinkDescription,incidentLabel,type TheftIncidentType} from '../utils/theftClaim';
import './style.css';

type Unit = {id:string;name:string;standard_amount:number;live_amount:number;live_enabled:boolean;food_drink_amount?:number|null};
const preselected = new URLSearchParams(location.search).get('unit') || '';
function hex(bytes: Uint8Array) { return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''); }
function makeClaimCode() { return hex(crypto.getRandomValues(new Uint8Array(16))).toUpperCase().match(/.{4}/g)!.join('-'); }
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
      {qr && <><img width="218" height="218" src={qr} alt={'Anonymous reporting QR for '+unit.name}/><p>Even BOD cannot see your name or HRIS account through the form. We will check CCTV.</p><p><strong>{peso(unit.standard_amount)}</strong> for an earlier theft report{unit.live_enabled&&<> · <strong>{peso(unit.live_amount)} total</strong> for a live theft report</>}.</p>{unit.food_drink_amount != null && <p><strong>{peso(unit.food_drink_amount)}</strong> per confirmed incident of {foodDrinkLabel.toLowerCase()}.</p>}<p>The first qualifying report received gets the reward. After approval, choose any GCash recipient, including a friend or sibling.</p><p>Scan for current rates or to check a claim.</p>
      <div className="actions no-print"><a href={qr} download={'Report-Theft-'+unit.name.replace(/[^A-Za-z0-9]+/g,'-')+'.png'}>Download QR</a><button type="button" onClick={()=>window.print()}>Print poster</button></div></>}
      {error && <p role="alert">{error}</p>}
    </div>}
  </section>;
}

function Report({onClaim,onReceipt,onNew}:{key?:React.Key;onClaim:(code:string)=>void;onReceipt:(code:string)=>void;onNew:()=>void}) {
  const [units,setUnits]=useState<Unit[]>([]), [loaded,setLoaded]=useState(false), [retry,setRetry]=useState(0);
  const [unit,setUnit]=useState(preselected), [timing,setTiming]=useState(''), [where,setWhere]=useState(''), [what,setWhat]=useState(''), [when,setWhen]=useState('');
  const [category,setCategory]=useState<TheftIncidentType | ''>('');
  const [files,setFiles]=useState<File[]>([]), [busy,setBusy]=useState(false), [error,setError]=useState(''), [loadError,setLoadError]=useState('');
  const [code]=useState(makeClaimCode), [receipt,setReceipt]=useState(''), [copied,setCopied]=useState(false);
  useEffect(()=>{
    let current=true;
    setLoadError('');setLoaded(false);
    fetch(endpoint,privacy)
      .then(async r=>{if(!r.ok)throw Error();const v=await r.json();if(!Array.isArray(v.units))throw Error();return v.units as Unit[];})
      .then(list=>{if(current){setUnits(list);setLoaded(true);setUnit(currentUnit=>list.some(u=>u.id===currentUnit)?currentUnit:'');}})
      .catch(()=>{if(current)setLoadError('Business units could not load.');});
    return ()=>{current=false;};
  },[retry]);
  const selected=units.find(u=>u.id===unit);
  const offersFood = selected?.food_drink_amount != null;
  const incidentType = offersFood ? category : 'theft';
  const offeredAmount = !selected || !incidentType || !timing ? null
    : incidentType === 'food_drink' ? selected.food_drink_amount
    : timing === 'live' ? selected.live_amount : selected.standard_amount;

  async function submit(e:React.FormEvent) {
    e.preventDefault(); if(busy||!loaded||!selected||offeredAmount==null||!timing||(timing==='live'&&!selected.live_enabled))return;
    setBusy(true);setError('');
    try {
      const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code.replaceAll('-','')));
      const response=await fetch(endpoint,{method:'POST',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({unit,timing,incident_type:incidentType,location:where.trim(),observation:what.trim(),
          when:timing==='earlier'?when.trim():null,offered_amount:offeredAmount,photo:null,claim_digest:hex(new Uint8Array(hash))})});
      const data=await response.json();
      if(response.status===412){setTiming('');setCategory('');setLoaded(false);setRetry(n=>n+1);throw Error(data.error);}
      if(response.status===409){setReceipt('previous');onReceipt(code);return;}
      if(!response.ok||!data.received_at)throw new Error(data.error||'Could not confirm receipt. Retry from this page.');
      setReceipt(data.received_at);onReceipt(code);
    } catch(cause){setError((cause as Error).message || 'Could not confirm receipt. Retry from this page.');}
    finally{setBusy(false);}
  }
  if(receipt)return <section className="card receipt"><p className="brand">The Nextperience Group</p><h1>Report received</h1>
    {receipt!=='previous' && <p>Received {manilaTime(receipt)} · Manila time</p>}
    <h2>Your private claim code</h2><output>{code}</output>
    <p>Save this code before closing the page. You’ll need it for follow-up and any approved reward. BOD cannot recover a lost code.</p>
    <div className="actions"><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(code);setCopied(true);}catch{setError('Select and copy the code above.');}}}>{copied?'Copied':'Copy code'}</button>
    <a download="TNG-private-claim-code.txt" href={'data:text/plain;charset=utf-8,'+encodeURIComponent('TNG HRIS private claim code\n'+code+'\nKeep this code private.\nhttps://tnghris-omega.vercel.app/report-theft/#claim')}>Save code as file</a>
    <button type="button" onClick={()=>onClaim(code)}>Check My Claim</button></div>
    <FileUploads code={code} initial={files}/>
    <button className="text-button" onClick={onNew}>Start another report</button>
    {error&&<p role="status">{error}</p>}</section>;
  return <><section className="card no-print"><p className="brand">The Nextperience Group</p><h1>Report Theft &amp; Get a Reward</h1>
    <p><strong>Even BOD cannot see your name or HRIS account through this form.</strong> No sign-in is needed. Leave identifying details out of your description and attachments.</p>
    <form onSubmit={submit}><fieldset disabled={busy}>
      <label>Business unit<select required value={unit} onChange={e=>{setUnit(e.target.value);setCategory('');setTiming('');}}><option value="">Choose business unit</option>{units.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
      {loadError&&<p role="alert">{loadError} <button type="button" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>}
      {loaded&&preselected&&!units.some(u=>u.id===preselected)&&<p>This QR code’s unit is unavailable. Select the correct active unit above.</p>}
      {selected?<section className="offer" aria-label="Business unit rewards">
        <h2>Rewards for {selected.name}</h2><div className="offer-values"><div><strong>{peso(selected.standard_amount)}</strong><span>Earlier theft report</span></div>
        {selected.live_enabled?<div><strong>{peso(selected.live_amount)}</strong><span>Live theft report · total</span></div>:<div>Live reporting is off for this business unit.</div>}</div>
        {offersFood && <p className="food-offer"><strong>{peso(selected.food_drink_amount!)}</strong> per confirmed incident of {foodDrinkLabel.toLowerCase()}.</p>}
      </section>:<p className="hint">Choose a business unit to see its reward amounts.</p>}
      <div className="policy"><p><strong>We will check CCTV</strong> to verify what happened. If several people report the same incident, the first qualifying report we receive gets the reward. We use your original submission time, even if we ask you for more proof.</p>
      <p>Once verified and your reward approved, we will send it to <strong>any GCash recipient you choose</strong>. It can be you, a friend, or a sibling. After approval, open <strong>Check My Claim</strong> to enter the recipient’s number.</p></div>
      {offersFood && <fieldset className="timing incident-type"><legend>What kind of incident are you reporting?</legend>
        {(['theft','food_drink'] as const).map(kind => <label key={kind}><input required type="radio" name="incident-type" value={kind}
          checked={category===kind} onChange={()=>setCategory(kind)} />{incidentLabel(kind)}</label>)}
        <p className="hint">{foodDrinkDescription}</p>
      </fieldset>}
      <fieldset className="timing"><legend>When did it happen?</legend>
        {[...(selected?.live_enabled?[['live','Happening Now']]:[]),['earlier','Earlier Incident']].map(([v,label])=><label key={v}><input required type="radio" name="timing" value={v} checked={timing===v} onChange={()=>setTiming(v)}/>{label}</label>)}
      </fieldset>
      {timing==='earlier'&&<label>Approximate date and time (Manila)<input value={when} maxLength={160} required onChange={e=>setWhen(e.target.value)} placeholder="For example, Saturday around closing"/></label>}
      {offeredAmount != null && <p className="reward-total" aria-live="polite">Reward for this report if verified and approved <strong>{peso(offeredAmount)}</strong></p>}
      <label>Where exactly?<input required value={where} maxLength={160} onChange={e=>setWhere(e.target.value)} placeholder="Station, room, or disposal point"/></label>
      <label>What did you see?<textarea required value={what} rows={4} maxLength={3000} onChange={e=>setWhat(e.target.value)}/></label>
      <FilePicker files={files} change={setFiles}/>
      <p className="hint">Your safety comes first. You can report immediately without attachments or confronting anyone. Files upload after we receive your report.</p>
      <button className="submit" disabled={busy||!loaded||!selected||offeredAmount==null||!timing||!where.trim()||!what.trim()||(timing==='earlier'&&!when.trim())}>{busy?'Sending…':timing==='live'?'Send live alert':'Send private report'}</button>
    </fieldset>{error&&<p role="alert">{error}</p>}</form></section>
    {selected&&<UnitQr key={selected.id} unit={selected}/>}
    <p className="no-print"><a href={'/operations?view=Theft%20reward%20settings'+(selected?'&unit='+encodeURIComponent(selected.id):'')} referrerPolicy="no-referrer">BOD reward settings (sign in)</a></p></>;
}
function Portal() {
  const [claim,setClaim]=useState(location.hash==='#claim'),[initialCode,setInitialCode]=useState('');
  const receipt=useRef(''),[formVersion,setFormVersion]=useState(0);
  function newForm(){receipt.current='';setFormVersion(v=>v+1);}
  useEffect(()=>{const change=()=>{if(receipt.current)newForm();setInitialCode('');setClaim(location.hash==='#claim');};window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change);},[]);
  function navigate(open:boolean,code='') {
    if(open!==claim)history.pushState(null,'',location.pathname+location.search+(open?'#claim':''));
    setInitialCode(open?(code||receipt.current):'');if(open&&receipt.current)newForm();setClaim(open);
  }
  return <><nav className="portal-nav no-print" aria-label="Report and claim">
    <a href={location.pathname+location.search} aria-current={!claim?'page':undefined} onClick={e=>{e.preventDefault();navigate(false);}}>Report theft</a>
    <a href="#claim" aria-current={claim?'page':undefined} onClick={e=>{e.preventDefault();if(!claim)navigate(true);}}>Check My Claim</a>
  </nav><div hidden={claim}><Report key={formVersion} onClaim={code=>navigate(true,code)} onReceipt={code=>{receipt.current=code;}} onNew={newForm}/></div>{claim&&<Claim initialCode={initialCode}/>}</>;
}
createRoot(document.getElementById('root')!).render(<Portal/>);
