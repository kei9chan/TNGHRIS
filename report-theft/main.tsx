import {LanguageContext,useText} from './language';
import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { createRoot } from 'react-dom/client';
import Claim from './Claim';
import {FilePicker,FileUploads} from './Files';
import {endpoint,privacy} from './service';
import {peso,manilaTime,theftReportPath} from '../utils/theftClaim';
import './style.css';

type Unit = {id:string;name:string;standard_amount:number;live_amount:number;live_enabled:boolean};
const unitParams = new URLSearchParams(location.search).getAll('unit');
const linkUnit = unitParams.length === 1 ? unitParams[0].toLowerCase() : '';
const reportEndpoint = endpoint+'?'+new URLSearchParams({unit:linkUnit});
function hex(bytes: Uint8Array) { return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''); }
function makeClaimCode() { return hex(crypto.getRandomValues(new Uint8Array(16))).toUpperCase().match(/.{4}/g)!.join('-'); }
function UnitQr({unit}:{key?:React.Key;unit:Unit}) {
  const t=useText();
  const [open,setOpen] = useState(location.hash==='#qr');
  const [qr,setQr] = useState('');
  const [error,setError] = useState('');
  const language=React.useContext(LanguageContext);
  const url = new URL(theftReportPath(unit.id),location.origin);
  if(language==='fil')url.searchParams.set('lang','fil');
  useEffect(()=>{
    if (!open) return;
    let current=true;
    QRCode.toDataURL(url.href,{width:768,margin:4,errorCorrectionLevel:'M'})
      .then(src=>{if(current)setQr(src);}).catch(()=>{if(current)setError('Could not create the QR code. Reopen the QR to retry.');});
    return ()=>{current=false;};
  },[open,url.href]);
  return <section className="qr" id="qr">
    <button className="text-button no-print" type="button" aria-expanded={open} onClick={()=>{setOpen(!open);setError('');}}>{t(open?'Hide QR code':'Get this BU’s QR code')}</button>
    {open && <div className="poster"><h2>{t("Report Theft & Get a Reward")}</h2><p>{unit.name}</p>
      {qr && <><img width="218" height="218" src={qr} alt={'Anonymous reporting QR for '+unit.name}/><p>{t("Even BOD cannot see your name or HRIS account through the form. We will check CCTV.")}</p><p><strong>{peso(unit.standard_amount)}</strong> {t('for a verified past incident')}{unit.live_enabled&&<> · <strong>{peso(unit.live_amount)}</strong> {t('if our team catches the person in the act after your alert')}</>}.</p><p>{t("The first qualifying report received gets the reward. After approval, choose any GCash recipient, including a friend or sibling.")}</p><p>{t("Scan for current rates or to check a claim.")}</p>
      <div className="actions no-print"><a href={qr} download={'Report-Theft-'+unit.name.replace(/[^A-Za-z0-9]+/g,'-')+'.png'}>{t("Download QR")}</a><button type="button" onClick={()=>window.print()}>{t("Print poster")}</button></div></>}
      {error && <p role="alert">{t(error)}</p>}
    </div>}
  </section>;
}

function Report({onClaim,onReceipt,onNew}:{key?:React.Key;onClaim:(code:string)=>void;onReceipt:(code:string)=>void;onNew:()=>void}) {
  const t=useText();
  const [selected,setSelected]=useState<Unit|null>(null), [loaded,setLoaded]=useState(false), [retry,setRetry]=useState(0);
  const [timing,setTiming]=useState(''), [where,setWhere]=useState(''), [what,setWhat]=useState(''), [when,setWhen]=useState('');
  const [files,setFiles]=useState<File[]>([]), [busy,setBusy]=useState(false), [error,setError]=useState(''), [loadError,setLoadError]=useState('');
  const [code]=useState(makeClaimCode), [receipt,setReceipt]=useState(''), [copied,setCopied]=useState(false);
  useEffect(()=>{
    let current=true;
    if(!linkUnit)return;
    setLoadError('');setLoaded(false);setSelected(null);
    async function loadUnit(){
      try{
        const response=await fetch(reportEndpoint,privacy);
        if(response.status===400||response.status===404){if(current)setLoaded(true);return;}
        if(!response.ok)throw Error();
        const {unit}=await response.json();
        if(!unit || unit.id!==linkUnit || typeof unit.name!=='string')throw Error();
        if(current){setSelected(unit);setLoaded(true);}
      }catch{if(current)setLoadError('Could not load this venue.');}
    }
    void loadUnit();
    return ()=>{current=false;};
  },[retry]);
  const offeredAmount = selected && timing ? (timing === 'live' ? selected.live_amount : selected.standard_amount) : null;

  async function submit(e:React.FormEvent) {
    e.preventDefault(); if(busy||!loaded||!selected||offeredAmount==null||!timing||(timing==='live'&&!selected.live_enabled))return;
    setBusy(true);setError('');
    try {
      const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code.replaceAll('-','')));
      const response=await fetch(reportEndpoint,{method:'POST',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({timing,...(timing==='live'?{past_amount:selected.standard_amount}:{}),location:where.trim(),observation:what.trim(),
          when:timing==='earlier'?when.trim():null,offered_amount:offeredAmount,photo:null,claim_digest:hex(new Uint8Array(hash))})});
      const data=await response.json();
      if(response.status===412){setTiming('');setLoaded(false);setRetry(n=>n+1);throw Error(data.error);}
      if(response.status===409){setReceipt('previous');onReceipt(code);return;}
      if(!response.ok||!data.received_at)throw new Error(data.error||'Could not confirm receipt. Retry from this page.');
      setReceipt(data.received_at);onReceipt(code);
    } catch(cause){setError((cause as Error).message || 'Could not confirm receipt. Retry from this page.');}
    finally{setBusy(false);}
  }
  if(receipt)return <section className="card receipt"><p className="brand">The Nextperience Group</p><h1>{t("Report received")}</h1>
    {receipt!=='previous' && <p>{t('Received')} {manilaTime(receipt)} · Manila time</p>}
    <h2>{t("Your private claim code")}</h2><output>{code}</output>
    <p>{t("Save this code before closing the page. You’ll need it for follow-up and any approved reward. BOD cannot recover a lost code.")}</p>
    <div className="actions"><button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(code);setCopied(true);}catch{setError('Select and copy the code above.');}}}>{t(copied?'Copied':'Copy code')}</button>
    <a download="TNG-private-claim-code.txt" href={'data:text/plain;charset=utf-8,'+encodeURIComponent('TNG HRIS · '+t('Confidential claim code')+'\n'+code+'\n'+t('Keep this code private.')+'\n'+location.origin+'/report-theft/'+(document.documentElement.lang==='fil'?'?lang=fil':'')+'#claim')}>{t("Save code as file")}</a>
    <button type="button" onClick={()=>onClaim(code)}>{t("Check My Claim")}</button></div>
    <FileUploads code={code} initial={files}/>
    <button className="text-button" onClick={onNew}>{t("Start another report")}</button>
    {error&&<p role="status">{t(error)}</p>}</section>;
  if(!selected)return <section className="card"><h1>{t('Report Theft & Get a Reward')}</h1>
    {loadError?<p role="alert">{t(loadError)} <button type="button" onClick={()=>setRetry(n=>n+1)}>{t('Retry')}</button></p>
    :<p role="status">{t(!linkUnit?'To report theft, open your venue’s reporting link or scan its QR code.':loaded?'This venue link is unavailable. Ask for the current QR code at your venue.':'Loading venue…')}</p>}
    <a href="#claim" onClick={e=>{e.preventDefault();onClaim('');}}>{t('Check My Claim')}</a></section>;
  return <><section className="card no-print"><p className="brand">The Nextperience Group</p><h1>{t("Report Theft & Get a Reward")}</h1>
    <p><strong>{t("Even BOD cannot see your name or HRIS account through this form.")}</strong> {t('You can report without signing in. Leave out details that could identify you.')}</p>
    <form onSubmit={submit}><fieldset disabled={busy}>
      <section className="offer" aria-label="Business unit rewards">
        <h2>{t('Rewards for')} {selected.name}</h2><div className="offer-values"><div><strong>{peso(selected.standard_amount)}</strong><span>{t('Past incident · theft verified')}</span></div>
        {selected.live_enabled?<div><strong>{peso(selected.live_amount)}</strong><span>{t('Caught in the act after your alert · total')}</span></div>:<div>{t("Live reporting is off for this business unit.")}</div>}</div>
      </section>
      <div className="policy"><p>{t('We will check CCTV. The first qualifying report gets the reward, even if we ask for more proof later.')}</p>
      <p>{t('After approval, open Check My Claim and enter any GCash recipient’s number. You can choose yourself, a friend, or a sibling.')}</p></div>
      <fieldset className="timing"><legend>{t('When did it happen?')}</legend>
        {[...(selected.live_enabled?[['live','Happening now']]:[]),['earlier','Past incident']].map(([v,label])=><label key={v}><input required type="radio" name="timing" value={v} checked={timing===v} onChange={()=>setTiming(v)}/>{t(label)}</label>)}
      </fieldset>
      {selected.live_enabled&&<p className="hint">{t('Choose Happening now if the theft is still in progress. Alert our team right away. Choose Past incident if it has already happened.')}</p>}
      {timing==='earlier'&&<label>{t("Approximate date and time (Manila)")}<input value={when} maxLength={160} required onChange={e=>setWhen(e.target.value)} placeholder={t("For example, Saturday around closing")}/></label>}
      {offeredAmount != null && <p className="reward-total" aria-live="polite"><span>{t(timing==='live'?'If our team catches the person in the act':'If the theft is verified')}</span> <strong>{peso(offeredAmount)}</strong>{timing==='live'&&<span className="fallback">{t('If our team does not catch the person in the act but verifies the theft later, the past incident reward is')} <strong>{peso(selected.standard_amount)}</strong></span>}</p>}
      <label>{t("Where exactly?")}<input required value={where} maxLength={160} onChange={e=>setWhere(e.target.value)} placeholder={t("Station, room, or disposal point")}/></label>
      <label>{t("What did you see?")}<textarea required value={what} rows={4} maxLength={3000} onChange={e=>setWhat(e.target.value)}/></label>
      <FilePicker files={files} change={setFiles}/>
      <p className="hint">{t("Your safety comes first. You can report immediately without attachments or confronting anyone. Files upload after we receive your report.")}</p>
      <button className="submit" disabled={busy||!loaded||!selected||offeredAmount==null||!timing||!where.trim()||!what.trim()||(timing==='earlier'&&!when.trim())}>{t(busy?'Sending…':timing==='live'?'Send live alert':'Send private report')}</button>
    </fieldset>{error&&<p role="alert">{t(error)}</p>}</form></section>
    <UnitQr key={selected.id} unit={selected}/>
    <p className="no-print"><a href={'/operations?view=Theft%20reward%20settings&unit='+encodeURIComponent(selected.id)} referrerPolicy="no-referrer">{t("BOD reward settings (sign in)")}</a></p></>;
}
function Portal() {
  const [language,setLanguage]=useState<'en'|'fil'>(new URLSearchParams(location.search).get('lang')==='fil'?'fil':'en');
  useEffect(()=>{
    document.documentElement.lang=language;
    const url=new URL(location.href);
    if(language==='fil')url.searchParams.set('lang','fil');
    else url.searchParams.delete('lang');
    history.replaceState(history.state,'',url);
  },[language]);
  const [claim,setClaim]=useState(location.hash==='#claim'),[initialCode,setInitialCode]=useState('');
  const receipt=useRef(''),[formVersion,setFormVersion]=useState(0);
  function newForm(){receipt.current='';setFormVersion(v=>v+1);}
  useEffect(()=>{const change=()=>{if(location.hash==='#qr')return;if(receipt.current)newForm();setInitialCode('');setClaim(location.hash==='#claim');};window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change);},[]);
  function navigate(open:boolean,code='') {
    if(open!==claim)history.pushState(null,'',location.pathname+location.search+(open?'#claim':''));
    setInitialCode(open?(code||receipt.current):'');if(open&&receipt.current)newForm();setClaim(open);
  }
  return <LanguageContext.Provider value={language}><div className="language-switch no-print" role="group" aria-label="Language / Wika">
    <button type="button" lang="en" aria-pressed={language==='en'} onClick={()=>setLanguage('en')}>English</button>
    <button type="button" lang="fil" aria-pressed={language==='fil'} onClick={()=>setLanguage('fil')}>Filipino</button></div><nav className="portal-nav no-print" aria-label="Report and claim">
    <a href={location.pathname+location.search} aria-current={!claim?'page':undefined} onClick={e=>{e.preventDefault();navigate(false);}}>{language==='fil'?'I-report ang pagnanakaw':'Report theft'}</a>
    <a href="#claim" aria-current={claim?'page':undefined} onClick={e=>{e.preventDefault();if(!claim)navigate(true);}}>{language==='fil'?'Tingnan ang claim ko':'Check My Claim'}</a>
  </nav><div hidden={claim}><Report key={formVersion} onClaim={code=>navigate(true,code)} onReceipt={code=>{receipt.current=code;}} onNew={newForm}/></div>{claim&&<Claim initialCode={initialCode}/>}</LanguageContext.Provider>;
}
createRoot(document.getElementById('root')!).render(<Portal/>);
