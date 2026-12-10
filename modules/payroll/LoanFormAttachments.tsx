import React,{useState} from 'react';
import {addDebtDocumentLink,openDebtDocument,uploadDebtDocument} from './debts';
import {buttonClass,inputClass} from '../operations/ui';

export type LoanFormDocument={name:string;storage_path:string|null;secure_url:string|null;added_at:string|null};

export default function LoanFormAttachments({loanId,documents,canAttach,respondedAt,onAdded}:{
  loanId:string;documents:LoanFormDocument[];canAttach:boolean;respondedAt:string|null;onAdded:()=>void;
}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [title,setTitle]=useState('');
  const [url,setUrl]=useState('');
  async function attach(save:()=>Promise<unknown>){
    setError('');setBusy(true);
    try{await save();setTitle('');setUrl('');onAdded();}
    catch(e){setError((e as Error).message||'Unable to attach the document.');}
    finally{setBusy(false);}
  }
  async function open(path:string){
    setError('');
    try{await openDebtDocument(path);}catch(e){setError((e as Error).message||'Unable to open the file.');}
  }
  const linkClass='font-semibold text-violet-700 underline dark:text-violet-300';
  return <section aria-label="Supporting attachments" className="space-y-3 rounded-xl border p-4 dark:border-slate-700">
    <h2 className="font-bold">Supporting attachments</h2>
    {documents.length===0?<p>No supporting documents have been attached to this loan.</p>:<ul className="space-y-2">{documents.map((doc,i)=>
      <li key={i}>{doc.storage_path
        ? <button type="button" className={linkClass} onClick={()=>void open(doc.storage_path!)}>{doc.name}</button>
        : <a className={linkClass} href={doc.secure_url!} target="_blank" rel="noopener noreferrer">{doc.name}</a>}
        {doc.added_at&&<span className="ml-2 text-sm">Added {new Date(doc.added_at).toLocaleDateString('en-PH',{timeZone:'Asia/Manila'})}
          {respondedAt&&Date.parse(doc.added_at)>Date.parse(respondedAt)?' · After employee response':''}</span>}
        {!doc.added_at&&respondedAt&&<span className="ml-2 text-sm">Upload date unavailable</span>}
      </li>)}</ul>}
    {canAttach&&<details><summary className="cursor-pointer font-semibold">Add supporting document</summary>
      <div className="mt-3 space-y-3">
        <label className="block">Upload PDF, PNG or JPEG (up to 10 MB)<input className={inputClass} type="file" accept="application/pdf,image/png,image/jpeg" disabled={busy} onChange={e=>{
          const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void attach(()=>uploadDebtDocument(loanId,file));
        }}/></label>
        <form className="space-y-2" onSubmit={e=>{e.preventDefault();if(!busy)void attach(()=>addDebtDocumentLink(loanId,title.trim(),url.trim(),'Other approved secure storage',null,false));}}>
          <label className="block">Document title<input className={inputClass} value={title} onChange={e=>setTitle(e.target.value)} required minLength={2}/></label>
          <label className="block">Secure document link<input className={inputClass} type="url" value={url} placeholder="https://" onChange={e=>setUrl(e.target.value)} required/></label>
          <button className={buttonClass} disabled={busy||title.trim().length<2||!/^https:\/\//i.test(url.trim())}>Add link</button>
        </form>
      </div></details>}
    {busy&&<p role="status">Saving attachment…</p>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
