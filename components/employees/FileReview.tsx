import Evidence from '../../modules/documents/Evidence';
import React,{useEffect,useState} from 'react';
import {supabase} from '../../services/supabaseClient';

type Person={nda:string;emp:string;name:string;number:string;position:string;hire:string;department:string;unit:string;kind:string;flags:string[];docs:number;offers:number;envelopes:number;onboarding:number;done:number;verified:number;gaps:number};
type Entry={rev:number;state:string;note:string;path:string|null;actor:string;at:string};
type Item={code:string;title:string;hint:string;history:Entry[]};
const bucket='hr-file-review';
const control='max-w-full rounded-lg border border-slate-400/60 bg-white p-2 text-slate-900 text-sm';
const btn='min-h-10 rounded-lg bg-indigo-700 text-white px-3 py-2 text-sm font-semibold disabled:opacity-50';
const states=['Unchecked','Located','Verified','Missing','Incomplete','Not applicable'];
function Row({person,item,refresh}:{person:Person;item:Item;refresh:()=>void}){
 const last=item.history[0], [state,choose]=useState(last?.state||'Unchecked'),[note,write]=useState(''),[file,attach]=useState<File>(),[busy,setBusy]=useState(false),[message,tell]=useState('');
 const has=item.history.some(h=>h.path);
 async function download(path:string){
  tell('');
  try{
   const {data,error}=await supabase.storage.from(bucket).download(path);
   if(error||!data)throw Error();
   const url=URL.createObjectURL(data),a=document.createElement('a');a.href=url;a.download=item.code+'.'+path.split('.').pop();a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch{tell('Download unavailable. Check access and retry.')}
 }
 async function save(){
  if(busy)return;
  tell('');setBusy(true);
  try{
   let path=null;
   if(file){
    const ext=({'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png'} as Record<string,string>)[file.type];
    if(!ext||!file.size||file.size>10485760){tell('Choose a PDF, JPG or PNG up to 10 MB.');return}
    const bytes=new Uint8Array(await file.slice(0,5).arrayBuffer());
    if(!(ext==='pdf'?String.fromCharCode(...bytes)==='%PDF-':ext==='jpg'?bytes[0]===255&&bytes[1]===216:bytes[0]===137&&bytes[1]===80)){tell('The file does not match its format.');return}
    path=person.emp+'/'+item.code+'/'+crypto.randomUUID()+'.'+ext;
    const {error}=await supabase.storage.from(bucket).upload(path,file,{upsert:false,cacheControl:'0'});
    if(error){tell('Upload failed. No status change was saved.');return}
   }
   const {error}=await supabase.rpc('file_review_save',{p_emp:person.emp,p_code:item.code,p_state:state,p_note:note.trim(),p_path:path,p_rev:last?.rev||0});
   if(error){tell('Save not confirmed. Refresh and check the history before retrying.');return}
   refresh();
  }catch{tell('Save not confirmed. Check your connection and refresh.')}finally{setBusy(false)}
 }
 return <details className="rounded-lg border border-slate-400/40 p-3">
 <summary className="cursor-pointer font-semibold">{item.title} · {last?.state||'Unchecked'} {has?' · Scan attached':''}</summary>
 <p className="my-2">{item.hint}</p>
 <fieldset disabled={busy} className="grid min-w-0 gap-2">
 <label>Physical file status <select className={control} value={state} onChange={e=>choose(e.target.value)}>{states.map(s=><option key={s}>{s}</option>)}</select></label>
 <label>Verification note or reason
 <textarea className={control+' block w-full'} placeholder="File location, version and signature date, missing pages or reason for N/A. No ID or bank numbers." maxLength={500} value={note} onChange={e=>write(e.target.value)}/></label>
 <label>Attach evidence for {person.name} · PDF, JPG or PNG up to 10 MB
 <input className="block w-full my-2" type="file" accept="application/pdf,image/jpeg,image/png" onChange={e=>attach(e.target.files?.[0])}/></label>
 {state==='Verified'&&!file&&!has&&<p>Verification requires an attached scan.</p>}
 <button type="button" className={btn} disabled={note.trim().length<3||(state==='Verified'&&!file&&!has)} onClick={save}>{busy?'Saving…':'Save review'}</button>
 </fieldset>
 {message&&<p role="alert">{message}</p>}
 {item.history.map(h=><div key={h.rev} className="my-2 break-words border-t pt-2">
 <b>{h.state}</b> · {h.actor} · {new Date(h.at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})} PH
 <p>{h.note}</p>{h.path&&<button type="button" className="underline" onClick={()=>download(h.path!)}>Download scan</button>}</div>)}
 </details>
}
export default function FileReview(){
 const [open,toggle]=useState(false),[people,set]=useState<Person[]>([]),[total,count]=useState(0),[viewer,who]=useState(''),[selected,pick]=useState(''),[items,list]=useState<Item[]>([]),[query,search]=useState(''),[unit,branch]=useState(''),[filter,show]=useState(''),[revision,bump]=useState(0),[status,report]=useState(''),[loading,wait]=useState(false);
 useEffect(()=>{
  if(!open)return;
  let live=true;wait(true);report('');
  async function load(){
   try{
    const {data,error}=await supabase.rpc('file_review_read',{p_emp:null});
    if(error||!data?.people)throw Error();
    if(!live)return;
    set(data.people);count(data.total);who(data.viewer);
    if(selected&&selected!==data.viewer){
     const detail=await supabase.rpc('file_review_read',{p_emp:selected});
     if(detail.error||!Array.isArray(detail.data))throw Error();
     if(live)list(detail.data);
    }
   }catch{if(live){set([]);list([]);report('Review unavailable. Global HR or board document management access is required.')}}
   finally{if(live)wait(false)}
  }
  void load();return()=>{live=false}
 },[open,selected,revision]);
 const person=people.find(p=>p.emp===selected);
 const results=people.filter(p=>(!unit||unit===p.unit)&&[p.name,p.number,p.position,p.kind].join(' ').toLowerCase().includes(query.trim().toLowerCase())&&
 (!filter||(filter==='NDA outstanding'?!['Verified','Not applicable'].includes(p.nda):filter==='Flags'?p.flags.length:filter==='Gaps'?p.gaps:filter==='Incomplete'?p.done<total:filter==='Probationary'?p.kind==='Probationary':p.done===total)));
 function change(id:string){list([]);pick(id)}
 return <section className="space-y-3 text-sm">
 <button type="button" aria-expanded={open} className={btn} onClick={()=>toggle(!open)}>201 file audit</button>
 {open&&<div className="rounded-xl border border-slate-400/40 p-4 space-y-3">
 <button type="button" className="underline" onClick={()=>bump(n=>n+1)}>Refresh audit</button>
 {selected&&<button type="button" className="ml-4 underline" onClick={()=>change('')}>Back to roster</button>}
 {loading?<p role="status">Loading audit…</p>:status?<p role="alert">{status}</p>:person?<div className="space-y-3">
 <h2 className="text-lg font-bold">{person.name} · {person.number||'No number'} · {person.unit}</h2>
 <p>{person.position||'Position unknown'} · {person.department||'Department unknown'} · {person.kind||'Unclassified'} · Hired {person.hire||'unknown'}</p>
 <p>Confirm the legal employer from signed records. Business unit alone is insufficient.</p>
 <p>Review flags · {person.flags.join(', ')||'None detected'}</p>
 <p>Baseline leads · {person.docs} documents · {person.envelopes} envelopes · {person.offers} signed offers matched by email · {person.onboarding} onboarding lists. Check identity and contents before relying on a match.</p>
 <p>{person.verified} verified · {person.done-person.verified} N/A · {total-person.done} unresolved. Located means paper found. Verify only complete, checked copies. Each save retains prior scans and notes.</p>
 {viewer!==person.emp&&<Evidence person={person.emp} key={'correspondence-'+person.emp+'-'+revision}/>}
 {viewer===person.emp?<p>Another authorized reviewer must check your file.</p>:items.map(i=><Row key={person.emp+i.code+revision} person={person} item={i} refresh={()=>bump(n=>n+1)}/>)}
 </div>:<>
 <h2 className="text-lg font-bold">29 Dec 2026 · {people.length} accounts · {people.filter(p=>p.done===total).length} reviewed</h2>
 <p>One checklist per account. Unchecked means physical records have yet to be reconciled. Confirm nonemployee accounts before marking items N/A.</p>
 <div className="flex flex-wrap gap-2">
 <input className={control} aria-label="Find employee" placeholder="Name, number, position or type" value={query} onChange={e=>search(e.target.value)}/>
 <select className={control} aria-label="Business unit" value={unit} onChange={e=>branch(e.target.value)}><option value="">All business units</option>{[...new Set(people.map(p=>p.unit))].sort().map(u=><option key={u}>{u}</option>)}</select>
 <select className={control} aria-label="Review filter" value={filter} onChange={e=>show(e.target.value)}><option value="">All accounts</option>{['NDA outstanding','Flags','Probationary','Gaps','Incomplete','Reviewed'].map(f=><option key={f}>{f}</option>)}</select></div>
 <p>{results.length} matches · Gaps include missing or incomplete documents.</p>
 <div className="grid gap-2 max-h-[60vh] overflow-auto sm:grid-cols-2">{results.map(p=><button type="button" className="text-left rounded-lg border border-slate-400/40 p-3" key={p.emp} onClick={()=>change(p.emp)}>
 <b>{p.name} · {p.number||'No number'}</b><br/>{p.unit} · {p.kind||'Unclassified'}<br/>{p.done}/{total} reviewed · {p.gaps} gaps · NDA {p.nda}
 {!!p.flags.length&&<span className="block text-orange-700 dark:text-orange-300">{p.flags.join(' · ')}</span>}</button>)}</div></>}
 </div>}
 </section>
}
