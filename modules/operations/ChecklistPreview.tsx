import React,{useState} from 'react';
import Modal from '../../components/ui/Modal';
import ChecklistResponseFields from './ChecklistResponseFields';
import type {OpsItem, OpsRunItem} from './types';

import type {EmployeePreview} from './checklistPreviewModel';
import {safeUrl} from './presentation';
import {buttonClass} from './ui';

function ExampleItem({item,onAnswered,maintenance}:{item:OpsItem;maintenance?:boolean;onAnswered:(answered:boolean)=>void}){
  const [value,change]=useState<OpsRunItem['response']['value']>(null);
  const [remarks,setRemarks]=useState('');
  const [issue,setIssue]=useState(false);
  return <section className="space-y-3 rounded-2xl border p-4">
    <div className="flex justify-between gap-2"><h4 className="font-semibold">{item.ordinal+1}. {item.snapshot.title}</h4><span className="text-xs">{item.required?'Required':'Optional'}</span></div>
    <p className="whitespace-pre-wrap text-sm">{item.snapshot.instructions||item.snapshot.description}</p>
    {item.snapshot.safety_critical&&<p className="text-sm font-semibold">Safety critical</p>}
    {safeUrl(item.snapshot.sop_url)&&<a className="underline" href={safeUrl(item.snapshot.sop_url)} target="_blank" rel="noopener noreferrer">Open item SOP</a>}
    <ChecklistResponseFields maintenance={maintenance} snapshot={item.snapshot} type={item.response_type} value={value} checklist change={v=>{change(v);onAnswered(v!==null);}} remarks={remarks} setRemarks={setRemarks} issue={issue} setIssue={setIssue}/>
    <details open={item.response_type==='photo'||!!item.snapshot.photo_required||undefined}><summary>Photos · {item.response_type==='photo'||item.snapshot.photo_required?'required':'optional'}</summary><input type="file" accept="image/*" aria-label="Preview photo field" disabled/></details>
  </section>;
}

export default function ChecklistPreview({model,onClose,action,closeLabel='Close preview'}:{closeLabel?:string;model:EmployeePreview;onClose:()=>void;action?:{label:string;run:()=>void}}){
  const [answers,setAnswers]=useState<Record<string,boolean>>({});
  const answered=Object.values(answers).filter(Boolean).length;
  return <Modal isOpen onClose={onClose} title={model.content.title||'Untitled checklist'} footer={<div className="flex flex-wrap justify-end gap-2"><button type="button" className={buttonClass} onClick={onClose}>{closeLabel}</button>{action&&<button type="button" className={buttonClass} onClick={action.run}>{action.label}</button>}</div>} size="3xl" viewportFit><div className="space-y-4">
    <p role="note" className="rounded-xl bg-violet-50 p-3 text-sm text-violet-900">Employee view · {model.source}. Try the fields below. Your answers are not saved or sent to employees.</p>
    {model.context&&<p className="text-sm">{model.context}</p>}
    <p className="whitespace-pre-wrap">{model.content.flexible_timing?'Check each item and note any issues.':model.content.instructions||model.content.description}</p>
    {safeUrl(model.content.sop_url)&&<a className="underline" href={safeUrl(model.content.sop_url)} target="_blank" rel="noopener noreferrer">Open checklist SOP</a>}
    <p className="text-sm font-semibold">{answered} of {model.items.length} answered · {Math.round(answered*100/(model.items.length||1))}%</p><progress className="w-full accent-violet-700" aria-label="Preview progress" value={answered} max={model.items.length||1}/>
    {!model.items.length&&<p>No checklist items yet.</p>}
    {model.items.map(item=><ExampleItem key={item.id} item={item} maintenance={model.maintenance} onAnswered={v=>setAnswers(old=>({...old,[item.id]:v}))}/>)}
  </div></Modal>;
}
