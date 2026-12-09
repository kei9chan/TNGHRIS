import React,{useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {supabase} from '../../services/supabaseClient';
import {lifecycle} from '../../services/employeeLifecycle';
import {parseSupabaseStorageUrl,resolveRecruitmentResumeStorageLocation} from '../../services/offerApprovalDocuments';
import {HireChoice} from './ClassificationControls';

type Doc={kind:string;name:string;bucket:string|null;path:string|null;url:string|null;at:string|null;uploader:string|null;by_id:string|null;content:unknown};
type Packet={offer:string;offer_number:string;documents:Doc[];approvals:{revision:number;status:string;history:{at:string;approver:string;action:string;comments:string}[]}[]};
function webUrl(raw:string|null){try{const url=new URL(raw||'');return url.protocol==='https:'?url.href:null;}catch{return null;}}
async function documentUrl(d:Doc,download:boolean){
 const object=d.bucket&&d.path?{bucket:d.bucket,path:d.path}:resolveRecruitmentResumeStorageLocation(d.url||undefined)||parseSupabaseStorageUrl(d.url||undefined);
 if(object){const {data,error}=await supabase.storage.from(object.bucket).createSignedUrl(object.path,180,download?{download:d.name}:{});if(error)throw error;return data.signedUrl;}
 if(d.content){return URL.createObjectURL(new Blob([JSON.stringify(d.content,null,2)],{type:'application/json'}));}
 const url=webUrl(d.url);if(!url)throw new Error('The original file has no accessible address.');return url;
}
async function wordPreview(url:string) {
 const response=await fetch(url);
 if(!response.ok)throw new Error('Unable to preview the original Word file.');
 const {default:JSZip}=await import('jszip');
 const file=(await JSZip.loadAsync(await response.arrayBuffer())).file('word/document.xml');
 if(!file)throw new Error('This Word file could not be previewed. Download the original to open it.');
 const doc=new DOMParser().parseFromString(await file.async('string'),'application/xml');
 return Array.from(doc.getElementsByTagNameNS('*','p'),p=>Array.from(p.getElementsByTagNameNS('*','t'),t=>t.textContent).join('')).join('\n');
}
export default function RecruitmentRecords({employee}:{employee:string}){
 const [allowed,setAllowed]=useState(false),[edit,setEdit]=useState(false),[packets,setPackets]=useState<Packet[]>([]),[offer,setOffer]=useState(''),[revision,refresh]=useState(0),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [preview,setPreview]=useState<{url:string;name:string;inline:boolean;content:unknown;text?:string}|null>(null);
 useEffect(()=>()=>{if(preview?.url.startsWith('blob:'))URL.revokeObjectURL(preview.url);},[preview]);
 useEffect(()=>{let active=true;setAllowed(false);setEdit(false);setPackets([]);setPreview(null);setError('');
 (async()=>{const access=await lifecycle<{canRecruit:boolean;canHire:boolean}>('employee_classification_details',{p_id:employee});if(!active||!access?.canRecruit)return;setAllowed(true);setEdit(access.canHire);const rows=await lifecycle<Packet[]>('employee_recruitment_records',{p_id:employee});if(active)setPackets(rows);})().catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[employee,revision]);
 async function open(d:Doc,download:boolean){try{const url=await documentUrl(d,download);if(download){const a=document.createElement('a');a.href=url;a.download=d.name+(d.content?'.json':'');a.rel='noopener noreferrer';a.target='_blank';a.click();if(url.startsWith('blob:'))setTimeout(()=>URL.revokeObjectURL(url),60000);}else if(d.bucket&&d.path&&/\.docx$/i.test(d.name||d.path)){setPreview({url,name:d.name,inline:false,content:null,text:await wordPreview(url)});}else setPreview({url,name:d.name,inline:!!(d.bucket&&d.path)&&/\.(pdf|png|jpg|jpeg|webp)$/i.test(d.name||d.path),content:d.content});}catch(e){setError((e as Error).message);}}
 if(!allowed)return error?<p role="alert">{error}</p>:null;
 return <section className="rounded-lg border p-5 space-y-4"><h2 className="font-semibold text-lg">Recruitment Records</h2>{error&&<p role="alert">{error}</p>}{!packets.length&&<p>No hiring record linked.</p>}{packets.map(p=><div key={p.offer}><Link className="underline" to={'/recruitment/offers?offer='+p.offer}>Original recruitment record · {p.offer_number||'Job offer'}</Link><ul className="divide-y">{p.documents.map((d,i)=><li key={i} className="py-2"><strong>{d.name||d.kind}</strong><div>{d.kind} · {d.at?new Date(d.at).toLocaleDateString():'Date unavailable'} · {d.uploader||d.by_id||'Uploader unavailable'}</div><button className="underline mr-4" onClick={()=>open(d,false)}>Preview</button><button className="underline" onClick={()=>open(d,true)}>Download</button></li>)}</ul><details><summary>Job offer approval history</summary>{p.approvals.map((a,i)=><div key={i}><b>Revision {a.revision} · {a.status}</b>{a.history.map((h,j)=><p key={j}>{new Date(h.at).toLocaleString()} · {h.approver} · {h.action} {h.comments}</p>)}</div>)}</details></div>)}
 {preview&&<div className="rounded border p-3"><button className="float-right" onClick={()=>setPreview(null)}>Close preview</button><h3>{preview.name}</h3>{preview.text!==undefined?<pre className="whitespace-pre-wrap">{preview.text}</pre>:preview.content?<pre className="whitespace-pre-wrap">{JSON.stringify(preview.content,null,2)}</pre>:preview.inline?<iframe title={preview.name} sandbox="" className="w-full h-96" src={preview.url}/>:<a href={preview.url} rel="noopener noreferrer" target="_blank">Open original file</a>}</div>}
 {edit&&<details><summary>Link an existing hire</summary><HireChoice employee={employee} value={offer} onChange={setOffer}/><button disabled={!offer||busy} onClick={async()=>{setBusy(true);try{await lifecycle('link_employee_hire',{p_employee:employee,p_offer:offer});setOffer('');refresh(n=>n+1);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Link selected offer and records to this employee</button></details>}</section>;
}
