import {useText} from './language';
import React,{useEffect,useRef,useState} from 'react';
import {compressEvidencePhoto} from '../utils/compressEvidencePhoto';
import {claimRequest} from './service';

const LIMIT=500_000_000, PART=3_000_000;
const types:Record<string,string>={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm',pdf:'application/pdf'};
const accept=Object.keys(types).map(ext=>'.'+ext).join(',');
const fileType=(f:File)=>types[f.name.split('.').pop()?.toLowerCase()||'']||'';
const mb=(n:number)=>new Intl.NumberFormat('en',{maximumFractionDigits:2}).format(n/1_000_000)+' MB';
export function FilePicker({files,change}:{files:File[];change:(files:File[])=>void}) {
  const t=useText();
  const [error,setError]=useState('');
  return <div><label>{t("Evidence files (optional)")}<input type="file" multiple accept={accept} onChange={e=>{
    const added=Array.from((e.currentTarget as HTMLInputElement).files||[]);e.target.value='';
    if(added.some(f=>!fileType(f)||!f.size)){setError('Choose a nonempty JPG, PNG, WebP, MP4, MOV, WebM, or PDF file.');return;}
    const next=[...files,...added.filter(f=>!files.some(old=>old.name===f.name&&old.size===f.size&&old.lastModified===f.lastModified))];
    if(next.reduce((sum,f)=>sum+f.size,0)>LIMIT){setError('These files exceed 500 MB combined. Choose fewer or smaller files.');return;}
    setError('');change(next);
  }}/></label>
  <p className="hint">{t("Choose multiple photos (JPG, PNG, WebP), videos (MP4, MOV, WebM), or PDFs. Up to 500 MB total per report. Check videos and PDFs for names, voices, locations, and document properties that could identify you.")}</p>
  {files.length>0&&<ul className="file-list">{files.map((f,i)=><li key={i}><span>{f.name} · {mb(f.size)}</span> <button type="button" onClick={()=>{setError('');change(files.filter((_,n)=>n!==i));}}>{t("Remove")}</button></li>)}</ul>}
  {error&&<p role="alert">{t(error)}</p>}</div>;
}
type StoredFile={id:string;mime:string;bytes:number;state:'pending'|'ready'};
const digest=async(blob:Blob)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
function base64(blob:Blob){return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('Could not read the selected file.'));reader.readAsDataURL(blob);});}
async function upload(code:string,source:File,progress:(message:string)=>void,t:(message:string)=>string) {
  let mime=fileType(source);
  progress(t('Preparing')+' '+source.name+'…');
  const file=mime.startsWith('image/')?await compressEvidencePhoto(new File([source],source.name,{type:mime}),LIMIT):source;
  if(mime.startsWith('image/'))mime='image/jpeg';
  const hashes:string[]=[];
  for(let start=0;start<file.size;start+=PART)hashes.push(await digest(file.slice(start,start+PART)));
  const plan=await claimRequest<{id:string;ready:boolean;missing:number[]}>(code,{action:'files-reserve',mime,bytes:file.size,hashes});
  if(plan.ready)return;
  for(const [index,part] of plan.missing.entries()){
    progress(source.name+' · '+t('uploading part')+' '+(hashes.length-plan.missing.length+index+1)+' '+t('of')+' '+hashes.length);
    const content=await base64(file.slice(part*PART,(part+1)*PART));
    await claimRequest(code,{action:'files-part',id:plan.id,part,content});
  }
  await claimRequest(code,{action:'files-finish',id:plan.id});
}
export function FileUploads({code,initial=[],closed=false}:{key?:React.Key;code:string;initial?:File[];closed?:boolean}) {
  const t=useText();
  const [files,setFiles]=useState<File[]>(initial),[stored,setStored]=useState<StoredFile[]>([]);
  const [busy,setBusy]=useState(false),[status,setStatus]=useState(''),[error,setError]=useState('');
  const running=useRef(false), started=useRef(false);
  async function refresh(){setStored(await claimRequest<StoredFile[]>(code,{action:'files-list'}));}
  async function send(selected:File[]){
    if(running.current||!selected.length)return;
    running.current=true;setBusy(true);setError('');
    let remaining=[...selected];
    try{
      for(const f of selected){await upload(code,f,setStatus,t);remaining=remaining.slice(1);setFiles(remaining);}
      setStatus('All selected files were received.');
    }catch(e){setStatus('');setError(t((e as Error).message)+' '+t('You can retry here or select the same file in Check My Claim.'));}
    finally{try{await refresh();}catch{setError('Could not refresh the file list. Open Check My Claim to check what arrived.');}running.current=false;setBusy(false);}
  }
  useEffect(()=>{if(started.current)return;started.current=true;
    if(initial.length)void send(initial);else void refresh().catch(()=>setError('Could not load evidence files. Refresh the file list to retry.'));
  },[]);
  useEffect(()=>{if(!busy)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[busy]);
  async function discard(id:string){setBusy(true);setError('');try{await claimRequest(code,{action:'files-discard',id});await refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <section aria-label="Evidence uploads"><h2>{t("Evidence files")}</h2>
    {stored.length>0&&<ul className="file-list">{stored.map((f,i)=><li key={f.id}>File {i+1} · {f.mime.split('/')[1]} · {mb(f.bytes)} · {t(f.state==='ready'?'Received':'Unfinished')} {f.state==='pending'&&<button type="button" disabled={busy} onClick={()=>discard(f.id)}>{t("Discard unfinished upload")}</button>}</li>)}</ul>}
    {(!closed||stored.some(f=>f.state==='pending'))&&<fieldset disabled={busy}><FilePicker files={files} change={setFiles}/>
    {files.length>0&&<button type="button" onClick={()=>send(files)}>{t("Upload selected files")}</button>}</fieldset>}
    {busy&&<p>{t("Keep this page open while files upload. Your report time is already recorded.")}</p>}
    {status&&<p role="status">{t(status)}</p>}{error&&<p role="alert">{t(error)} <button type="button" disabled={busy} onClick={()=>refresh().then(()=>setError('')).catch(()=>setError('Could not refresh the file list.'))}>{t("Refresh files")}</button></p>}</section>;
}
