import React,{useRef,useState} from 'react';
import Modal from '../../components/ui/Modal';
import type {OpsContent,OpsWorkspace} from './types';
import {readChecklistFile,exportChecklistSample,parseCsv,parseChecklistRows,importKey} from './checklistImport.ts';
import {operationsRpc,getOperationsWorkspace} from './service';
import {buttonClass,primaryClass,inputClass} from './ui';

type Props={
 unit:string;workspace:OpsWorkspace;onChoose:(id:string)=>void;onClose:()=>void;
 onSaved:(count:number,published:boolean)=>Promise<void>;
};
export default function ChecklistImport({unit,workspace,onChoose,onClose,onSaved}:Props){
 const [master,setMaster]=useState(false);
 const [checklists,setChecklists]=useState<OpsContent[]>([]),[fileName,setFileName]=useState('');
 const [publish,setPublish]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [rows,setRows]=useState(''),[source,setSource]=useState(''),[skip,setSkip]=useState<number[]>([]);
 const saving=useRef(false);
 const targets=workspace.units.filter(u=>u.edit);
 const current=targets.find(u=>u.id===unit);
 const destination=current?.name||(!unit&&master&&workspace.masterAdmin?'TNG Master Library':'');
 if(!destination)return <Modal isOpen title="Import checklists" onClose={onClose}>
  <p className="mb-3">Choose the business unit for these checklists.</p>
  <div className="grid gap-2">
   {targets.map(u=><button key={u.id} className={buttonClass} onClick={()=>onChoose(u.id)}>{u.name}</button>)}
   {!unit&&workspace.masterAdmin&&<button className={buttonClass} onClick={()=>setMaster(true)}>TNG Master Library</button>}
   {!targets.length&&!workspace.masterAdmin&&<p role="alert">You need checklist creation access for this business unit.</p>}
  </div>
 </Modal>;
 const titles=(data:OpsWorkspace)=>new Set(data.templates
  .filter(t=>t.kind==='checklist'&&(t.business_unit_id||'')===unit&&t.status!=='Archived')
  .flatMap(t=>[t.draft.title,...t.versions.filter(v=>v.version===t.latest_version).map(v=>v.content.title)]).map(importKey));
 const existing=titles(workspace);
 const selected=checklists.filter((c,i)=>!skip.includes(i)&&!existing.has(importKey(c.title)));
 function clear(){setChecklists([]);setFileName('');setPublish(false);setSkip([]);setError('');}
 async function read(file?:File){
  clear();setBusy(true);
  try{
   if(!file&&rows.length>5*1024*1024)throw Error('Paste up to 5 MB at a time.');
   const name=file?.name||source.trim()||'Pasted rows';
   const data=file?await readChecklistFile(file,workspace.departments):
    parseChecklistRows([{name,rows:parseCsv(rows,rows.includes('\t')?'\t':',')}],workspace.departments);
   if(new Set(data.map(c=>importKey(c.title))).size!==data.length)throw Error('Two checklists have the same title. Give each location a distinct title before importing.');
   setChecklists(data);setFileName(name);
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 async function save(){
  if(saving.current||!selected.length||!destination)return;
  saving.current=true;setBusy(true);setError('');
  try{
   const latest=await getOperationsWorkspace(unit);
   if(latest.actor!==workspace.actor||!(unit?latest.units.some(u=>u.id===unit&&u.edit):latest.masterAdmin))
    throw Error('Access changed. Reopen the correct business unit.');
   const taken=titles(latest);
   if(selected.some(c=>taken.has(importKey(c.title))))throw Error('A matching checklist was just added. Refresh the library before trying again.');
   const ids=await operationsRpc<string[]>('ops_import_checklists',{p_unit:unit||null,p_checklists:selected,p_publish:publish,p_source:fileName.slice(0,180)});
   if(!Array.isArray(ids)||ids.length!==selected.length)throw Error('Import could not be confirmed. Check the library before retrying.');
   await onSaved(ids.length,publish);onClose();
  }catch(e){setError((e as Error).message);}finally{saving.current=false;setBusy(false);}
 }
 return <Modal isOpen title="Import checklists" onClose={()=>{if(!busy)onClose();}} size="3xl" viewportFit>
  <div className="space-y-4">
   <p>Import into <strong>{destination}</strong>. Existing checklists and assignments stay unchanged.</p>
   <p className="text-sm">Upload an XLSX or CSV up to 5 MB. Daily and weekly department forms with opening and closing tasks, YES / NO forms and the sample layout are supported. For multiple areas, use one workbook tab per location.</p>
   <button className={buttonClass} onClick={exportChecklistSample}>Export sample to fill up</button>
   <input aria-label="Checklist import file" type="file" accept=".csv,.xlsx" className={inputClass} disabled={busy}
    onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void read(file);}}/>
   <details className="space-y-2">
    <summary className="min-h-11 cursor-pointer font-semibold">Paste from Google Sheets</summary>
    <p className="text-sm">Copy one tab with its headings or paste CSV rows. Use the tab name for the location. Leave out personal details and sign-off rows.</p>
    <input aria-label="Source or tab name" placeholder="Source or tab name" className={inputClass} maxLength={180} disabled={busy} value={source} onChange={e=>{clear();setSource(e.target.value);}}/>
    <textarea aria-label="Checklist rows" className={inputClass} rows={5} disabled={busy} value={rows} onChange={e=>{clear();setRows(e.target.value);}}/>
    <button className={buttonClass} disabled={!rows.trim()||busy} onClick={()=>void read()}>Preview pasted rows</button>
   </details>
   {!!checklists.length&&<>
    <p className="font-semibold">Preview: {selected.length} checklists · {selected.reduce((n,c)=>n+(c.items?.length||0),0)} tasks</p>
    <p className="text-sm">Matching titles in this library are skipped. Review times, instructions and department before saving.</p>
    <div className="max-h-80 space-y-2 overflow-auto">{checklists.map((c,i)=>{
     const duplicate=existing.has(importKey(c.title));
     return <div key={i} className="rounded-xl border p-3">
      <label className="flex min-h-10 items-center gap-2"><input type="checkbox" disabled={busy||duplicate} checked={!duplicate&&!skip.includes(i)}
       onChange={e=>setSkip(e.target.checked?skip.filter(n=>n!==i):[...skip,i])}/>
       {c.title} · {c.items?.length} tasks {duplicate?'· Already in library':''}</label>
      <details><summary className="cursor-pointer text-sm">{workspace.departments.find(d=>d.id===c.department_id)?.name||'All departments'} · View tasks</summary>
       <p>{c.description}</p>
       <ol className="mt-2 list-inside list-decimal text-sm">{c.items?.map((x,j)=><li key={j}>{x.snapshot?.title}{x.required?'':' (optional)'}{x.snapshot?.instructions&&<p className="ml-4">{x.snapshot.instructions}</p>}</li>)}</ol>
      </details>
     </div>;
    })}</div>
    <label className="flex gap-3"><input type="checkbox" checked={publish} disabled={busy||!selected.length} onChange={e=>setPublish(e.target.checked)}/>Publish after import (ready for assignment)</label>
   </>}
   {error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
   <div className="flex flex-wrap justify-end gap-3"><button className={buttonClass} disabled={busy} onClick={onClose}>Cancel</button>
    <button className={primaryClass} disabled={busy||!selected.length} onClick={()=>void save()}>{busy?'Processing…':publish?'Import and publish':'Import as drafts'}</button></div>
  </div>
 </Modal>;
}
