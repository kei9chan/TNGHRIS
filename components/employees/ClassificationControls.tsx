import React, {useEffect,useState} from 'react';
import {classifications,lifecycle,manilaToday} from '../../services/employeeLifecycle';

export function ClassSelect({value,onChange,label='Employee classification'}:{value:string;onChange:(value:string)=>void;label?:string}) {
 return <label className="block text-sm font-medium">{label}<select className="block w-full border rounded p-2 dark:bg-gray-700" value={value} onChange={e=>onChange(e.target.value)}><option value="">Select classification</option>{classifications.map(c=><option key={c}>{c}</option>)}</select></label>;
}
export function ClassEditor({ids,onSaved}:{ids:string[];onSaved:()=>void}) {
 const [value,setValue]=useState(''),[date,setDate]=useState(manilaToday),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 async function save(){
  setBusy(true);setMessage('');
  try{await lifecycle('assign_employee_classification',{p_ids:ids,p_class:value,p_date:date});onSaved();setMessage('Classification saved.');}
  catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
 }
 return <div className="flex flex-wrap items-end gap-3"><ClassSelect value={value} onChange={setValue}/><label>Effective date<input className="block border rounded p-2 dark:bg-gray-700" type="date" max={manilaToday()} value={date} onChange={e=>setDate(e.target.value)}/></label><button className="rounded bg-indigo-700 px-3 py-2 text-white disabled:opacity-50" disabled={!ids.length||!value||!date||busy} onClick={save}>Apply to {ids.length} selected</button><span role="status">{message}</span></div>;
}
type Details={classification:string;location:string;canEdit:boolean;canRecruit:boolean;history:{id:number;previous:string;classification:string;effective:string;actor_name:string}[]};
export function ProfileClassification({employee}:{employee:string}) {
 const [record,setRecord]=useState<Details|null>(null),[revision,refresh]=useState(0),[location,setLocation]=useState(''),[error,setError]=useState('');
 useEffect(()=>{let active=true;setRecord(null);setError('');lifecycle<Details>('employee_classification_details',{p_id:employee}).then(r=>{if(active&&r){setRecord(r);setLocation(r.location||'');}}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[employee,revision]);
 return <section className="rounded-lg border p-4 space-y-3"><h3 className="font-semibold">Employee classification</h3>{error&&<p role="alert">{error}</p>}{record&&<><p>{record.classification||'Unclassified'}</p>{record.canEdit?<><ClassEditor ids={[employee]} onSaved={()=>refresh(n=>n+1)}/><label>Branch / Location<input className="ml-2 border p-1 dark:bg-gray-700" maxLength={200} value={location} onChange={e=>setLocation(e.target.value)}/></label> <button disabled={location===(record.location||'')} onClick={async()=>{try{await lifecycle('employee_branch_location',{p_id:employee,p_location:location});refresh(n=>n+1);}catch(e){setError((e as Error).message);}}}>Save location</button></>:<p>Branch / Location · {record.location||'Unspecified'}</p>}{!!record.history?.length&&<details><summary>Classification history</summary>{record.history.map(h=><p key={h.id}>{h.effective} · {h.previous||'Unclassified'} → {h.classification} · {h.actor_name}</p>)}</details>}</>}</section>;
}

export function HireChoice({employee,value,onChange}:{employee:string;value:string;onChange:(s:string)=>void}){
 const [options,setOptions]=useState<{id:string;label:string}[]>([]),[error,setError]=useState('');
 useEffect(()=>{let active=true;lifecycle<typeof options>('employee_hire_choices',{p_id:employee}).then(r=>{if(active)setOptions(r);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[employee]);
 return <label className="block">Recruitment offer<select className="block w-full rounded border p-2 dark:bg-gray-700" value={value} onChange={e=>onChange(e.target.value)}><option value="">No linked offer selected</option>{options.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select>{error&&<span role="alert">{error}</span>}</label>;
}
