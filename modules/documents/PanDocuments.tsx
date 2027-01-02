import React, { useEffect, useState } from 'react';
import type { PAN } from '../../types';
import { supabase } from '../../services/supabaseClient';

type Result = {
  kind?: string; title?: string; employer?: string; response?: string; body?: string;
  hold?: string; digest?: string; id?: string; reviewers?: {id:string; name:string}[];
};
type Item = {id:string; title:string; employer:string; owner:boolean; reviewed:string|null; created:string};
const input='block w-full rounded-lg border border-slate-300 bg-white p-2.5 mt-1 min-w-0 font-normal';
const button='rounded-lg bg-teal-800 text-white font-semibold px-4 py-2 disabled:opacity-50';
const panel='rounded-2xl border bg-white p-4 sm:p-6 space-y-4 text-sm text-slate-900';
async function call<T>(action:string,args:object={}):Promise<T>{
  const {data,error}=await supabase.rpc('pan_document_review',{action,args});
  if(error)throw Error(error.code==='P0001'?error.message:'Unable to verify this record. Check your access and refresh.');
  return data as T;
}
function Document({value}:{value:Result}){
  if(value.hold)return <p className="rounded-lg bg-amber-50 p-4 text-amber-950" role="status">{value.hold}</p>;
  return <div className="min-w-0 rounded-xl border p-4 space-y-3">
    <p className="text-teal-800 font-bold">PRIVATE DRAFT / {value.response}</p>
    <article className="whitespace-pre-wrap break-words" style={{overflowWrap:'anywhere'}}>{value.body}</article>
    <p className="text-xs text-slate-500">Any signature wording is proposed only. No one has signed this draft.</p>
  </div>;
}
export function PanDocuments({records,viewer}:{records:PAN[];viewer:string}){
 const drafts=records.filter(p=>p.status==='Draft'&&p.createdByUserId===viewer);
 const [id,select]=useState('');
 const draft=drafts.find(p=>p.id===id);
 return <section className={panel}>
   <h2 className="text-xl font-bold">PAN documents</h2>
   <p>Save a PAN as a draft first. Choose it here to generate an employer-specific document before submitting anything for approval.</p>
   <label className="block font-semibold">Your saved drafts
     <select className={input} value={id} onChange={e=>select(e.target.value)}>
       <option value="">{drafts.length?'Choose a draft':'No eligible drafts'}</option>
       {drafts.map(p=><option key={p.id} value={p.id}>{p.employeeName} / {new Date(p.effectiveDate).toLocaleDateString('en-PH')} / {p.id.slice(0,8)}</option>)}
     </select>
   </label>
   {draft&&<Composer key={JSON.stringify([draft.id,draft.particulars,draft.effectiveDate,draft.actionTaken])} pan={id}/>}
 </section>;
}
function Composer({pan}:{pan:string}){
 const [risk,setRisk]=useState(''),[material,setMaterial]=useState(false),[form,setForm]=useState('notice');
 const [reference,setReference]=useState(''),[duties,setDuties]=useState(''),[reviewer,setReviewer]=useState('');
 const [result,setResult]=useState<Result>(),[error,setError]=useState(''),[checked,setChecked]=useState(false);
 const [busy,setBusy]=useState(false),[saved,setSaved]=useState(false);
 const payload=JSON.stringify({pan,options:{risk,material,form,reference,duties}});
 useEffect(()=>{
   let live=true;
   setResult(undefined);setChecked(false);setReviewer('');setError('');
   const timer=setTimeout(()=>{void call<Result>('preview',JSON.parse(payload)).then(r=>{if(live)setResult(r)})
     .catch(e=>{if(live)setError(e.message)})},250);
   return ()=>{live=false;clearTimeout(timer)};
 },[payload]);
 if(saved)return <p role="status">Held for independent review in Documents &amp; Signatures. Nothing sent or scheduled.</p>;
 async function hold(){
   if(!result?.digest||!reviewer||!checked||busy)return;
   setBusy(true);setError('');
   try{
    const r=await call<Result>('hold',{...JSON.parse(payload),digest:result.digest,reviewer,checked});
    if(!r.id)throw Error(r.hold||'Refresh and check the draft again.');
    setSaved(true);
   }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 return <fieldset className="min-w-0 space-y-4" disabled={busy}>
  <label className="block font-semibold">Nature of change
   <select className={input} value={risk} onChange={e=>setRisk(e.target.value)}>
    <option value="">Select after checking the PAN</option>
    <option value="ordinary">Ordinary change with no adverse terms</option>
    <option value="statutory">Mandatory wage increase only</option>
    <option value="review">Demotion, reduced benefits or uncertain terms</option>
   </select>
  </label>
  <label className="block"><input type="checkbox" checked={material} onChange={e=>setMaterial(e.target.checked)}/> Material change in responsibilities</label>
  {risk==='ordinary'&&<label className="block font-semibold">For a basic pay increase alone
   <select className={input} value={form} onChange={e=>setForm(e.target.value)}>
    <option value="notice">Salary notice with receipt acknowledgment</option>
    <option value="agreement">Salary addendum with express agreement</option>
   </select>
  </label>}
  <label className="block font-semibold">Original contract reference for addenda
   <input className={input} maxLength={140} placeholder="Reference and date of signed agreement" value={reference} onChange={e=>setReference(e.target.value)}/>
  </label>
  <label className="block font-semibold">Annex A for position or responsibility changes
   <textarea rows={4} className={input} maxLength={4000} value={duties} onChange={e=>setDuties(e.target.value)} placeholder="Enter the full updated job description. Exclude internal notes."/>
  </label>
  {result?<Document value={result}/>:!error&&<p role="status">Checking the PAN and employer…</p>}
  {error&&<p role="alert" className="text-red-800">{error}</p>}
  {result?.digest&&<>
   <label className="block font-semibold">Independent document reviewer
    <select className={input} value={reviewer} onChange={e=>{setReviewer(e.target.value);setChecked(false)}}>
      <option value="">Select a reviewer</option>
      {result.reviewers?.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
    </select>
   </label>
   <p>{risk==='statutory'?'This notice does not block the mandatory increase.':'While held, the source PAN cannot be edited or submitted. Withdraw this version before revising it.'}</p>
   <label className="block"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> I verified the source agreement, employer, effective date, pay period, duties and amounts.</label>
   <button type="button" className={button} disabled={!reviewer||!checked||busy} onClick={hold}>Save private draft</button>
  </>}
 </fieldset>;
}
export function PanReviewQueue(){
 const [items,setItems]=useState<Item[]>(),[view,setView]=useState<Result>(),[open,setOpen]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[checked,setChecked]=useState(false);
 async function run(action:string,id=''){
  if(busy)return;
  setBusy(true);setError('');setView(undefined);setOpen('');setChecked(false);
  try{
   if(action==='open'){setView(await call<Result>('open',{id}));setOpen(id)}
   else {
    if(action!=='queue')await call(action,{id,digest:view?.digest,checked});
    setItems(await call<Item[]>('queue'));
   }
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 return <fieldset className={panel} disabled={busy}>
  <h3 className="font-bold">Private PAN documents</h3>
  <p>Review creates a private copy in Documents &amp; Signatures. Approval, delivery and payroll remain on hold.</p>
  <button type="button" className={button} onClick={()=>run('queue')}>{items?'Refresh drafts':'View held drafts'}</button>
  {error&&<p role="alert">{error}</p>}
  {items?.length===0&&<p>No held drafts.</p>}
  {items?.map(x=><section key={x.id} className="space-y-3 border-t pt-3">
   <b>{x.title} / {x.employer}</b>
   <p>{new Date(x.created).toLocaleString('en-PH',{timeZone:'Asia/Manila'})} Manila — {x.reviewed?'Reviewed and held':'Awaiting review'}</p>
   <button type="button" className={button} onClick={()=>run('open',x.id)}>Open copy</button>
   {x.owner&&<button type="button" className="p-2 text-red-800" onClick={()=>{if(confirm('Withdraw this private draft and retain its history?'))void run('withdraw',x.id)}}>Withdraw draft</button>}
   {view&&open===x.id&&<><Document value={view}/>
   {!x.owner&&!x.reviewed&&<>
    <label className="block"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> I verified this document against the underlying records.</label>
    <button type="button" disabled={!checked} className={button} onClick={()=>run('review',x.id)}>Mark reviewed and keep on hold</button>
   </>}</>}
  </section>)}
 </fieldset>;
}
