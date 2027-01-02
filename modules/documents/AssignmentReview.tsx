import AssignmentPacket from './AssignmentPacket';
import React,{useEffect,useState} from 'react';
import {supabase} from '../../services/supabaseClient';

const kinds={
 investigate:'Investigate first',duties:'Additional duties',move:'Internal reassignment',
 support:'Temporary intercompany support',project:'Independent project',transfer:'Employer change'
};
const blank={kind:'investigate',host:'',scope:'',start:'',end:'',fee:'',control:'',evidence:''};
export type Draft=typeof blank;
export type Person={id:string;source:string;revision:number;name:string;position:string;unit:string;department:string;
 home:string;confirmed:string;mapped:string;state:string;manager:string;manager_unit:string;classification:string;
 links:string[];units:string[];shifts:number;payroll:string[];rejected:boolean;original:boolean;support:boolean;
 priority:boolean;signals:string[];evidence:string;draft:Draft|null;stale:boolean};
export type Data={people:Person[];companies:{id:string;name:string;officers:string[]}[];today:string};
const input='block w-full min-w-0 rounded-lg border border-slate-300 p-2 mt-1 bg-white text-sm text-slate-900';
const btn='rounded-lg bg-teal-800 text-white font-semibold px-4 py-2 disabled:opacity-50';
const join=(a:string[])=>a.join(', ')||'None found';
async function rpc(operation:string,payload:object={}){
 const {data,error}=await supabase.rpc('assignment_review',{operation,payload});
 if(error)throw Error('Review unavailable. Refresh and verify your access or draft version.');
 return data;
}
export function checks(p:Person,d:Draft,today:string){
 const a:string[]=[];
 if(p.stale)a.push('Source records changed since the last review. Recheck the evidence.');
 if(p.original===null)a.push('Account added since the January audit. Verify onboarding records.');
 if(p.state!=='Confirmed')a.push('Verify the employing corporation against the executed contract and actual employment records.');
 if(!p.mapped)a.push('Check whether this account belongs to an employee, officer or system user before assigning a company.');
 if(!p.payroll.length)a.push(p.rejected?'Reconcile rejected pay packages with actual payments and signed terms.':'Trace the paying account and reconcile it with payslips and signed terms.');
 if(p.payroll.length>1)a.push('Multiple payroll entities appear in package history. Compare effective dates, overlap and actual disbursements.');
 if(p.links.length||p.signals?.length)a.push('Trace who sets hours, directs work and evaluates performance. Match each link to written authority.');
 if(p.signals?.includes('NTE issuer')||p.links.some(x=>x.startsWith('NTE')))a.push('Verify the issuer’s delegated authority and who made the disciplinary decision.');
 if(p.classification==='Consultant'||d.kind==='project')a.push('Compare invoicing, actual supervision, schedules and independence with the project scope.'+(p.shifts?' Check the recorded shifts.':''));
 if((p.links.length||p.signals?.length||['project','support'].includes(d.kind))&&!d.evidence.trim())a.push('No supporting document reference recorded in this review. Locate the signed documents.');
 if(d.end&&d.end<today)a.push('Review period expired. Check for continuing duties and arrange a fresh review.');
 if(d.start&&d.end&&d.end<d.start)a.push('Correct the date range.');
 if(['project','support','transfer'].includes(d.kind)&&(!d.host||d.host===p.home))a.push('Identify a separate receiving corporation.');
 if(['project','support'].includes(d.kind)&&(!d.start||!d.end||!d.scope.trim()))a.push('Define scope and start and end dates.');
 if(d.control==='direct')a.push('Host controls day-to-day work. Pause for classification review.');
 if(!a.length)a.push('Check the current role and terms against the latest signed documents.');
 return a;
}
export function preview(p:Person,d:Draft,data:Data){
 const find=(id:string)=>data.companies.find(c=>c.id===id)?.name||'[verify corporation]';
 const home=find(p.home),host=find(d.host),scope=d.scope||'[describe duties or deliverables]',period=(d.start||'[start]')+' to '+(d.end||'[end]');
 const common='Review subject: '+p.name+'\nHome corporation for verification: '+home+'\n';
 switch(d.kind){
 case 'duties':return common+'Proposed duties addendum\nFrom '+(d.start||'[date]')+', the proposed additional duties are '+scope+'. Verify the original agreement and attach the updated job description. Review compensation separately through PAN.';
 case 'move':return common+'Internal assignment memorandum\nProposed assignment from '+(p.unit||'[unit]')+' to '+scope+' from '+(d.start||'[date]')+'. Confirm both units belong to the same employer and verify reporting, pay and continuity before issue.';
 case 'support':return common+'Intercompany services agreement • outline\n'+home+' would provide '+host+' with the following services during '+period+' — '+scope+'. Agree on cost allocation, safety, data access and escalation. Identify the person actually directing the work.\n\nEmployee assignment memo • outline\nDocument the assignment period, home supervisor, host contact, pay arrangements, reporting limits and return duties. Confirm actual practice before signing.';
 case 'project':return common+(d.control!=='independent'?'Classification hold • verify actual autonomy before preparing consultancy terms.':'Consultancy agreement • outline')+'\nProposed client: '+host+'\nDeliverables: '+scope+'\nPeriod: '+period+'\nFee and acceptance milestones: '+(d.fee||'[specify]')+'\nSeparate this work from employment duties. Review control of methods, tools, expenses, conflicts, invoicing, confidentiality, ownership and termination with counsel.';
 case 'transfer':return common+'Employer transition review • separate process\nReceiving company: '+host+'\nReview consent, service credit, accrued benefits, outstanding obligations, payroll cutoff and separate corporate approvals before any change. No PAN transfer.';
 default:return 'Select a scenario to inspect the proposed wording. An operational link alone does not establish a separate engagement.';
 }
}
export default function AssignmentReview({viewer}:{viewer:string}){
 const epoch=React.useRef(0);
 const [allowed,allow]=useState(false),[data,set]=useState<Data>(),[error,fail]=useState(''),[busy,wait]=useState(false);
 const [q,search]=useState(''),[group,filter]=useState('All'),[id,choose]=useState('');
 useEffect(()=>{
  let live=true;const close=()=>{epoch.current++;set(undefined);allow(false);choose('');search('');filter('All')};
  let generation=0;
  const verify=()=>{const token=++generation;rpc('access').then(ok=>{if(live&&token===generation)allow(ok===true)}).catch(()=>{})};
  const {data:listener}=supabase.auth.onAuthStateChange((event)=>{
   if(event==='SIGNED_OUT'||event==='USER_UPDATED'||event==='SIGNED_IN'){
    generation++;close();if(event!=='SIGNED_OUT')queueMicrotask(()=>{if(live)verify()});
   }
  });
  verify();
  return ()=>{live=false;listener.subscription.unsubscribe()};
 },[viewer]);
 if(!allowed)return null;
 async function open(){
  const token=epoch.current;wait(true);fail('');
  try{const r:Data=await rpc('list');if(epoch.current!==token)return;set(r);choose(r.people[0]?.id||'')}
  catch(e){fail((e as Error).message)}finally{wait(false)}
 }
 const people=data?.people||[];
 const filters:Record<string,(p:Person)=>boolean>={'All':()=>true,'Original exceptions':p=>p.original,'Corporate / support':p=>p.support,'Cross-company signals':p=>!!p.links.length,'Consultants':p=>p.classification==='Consultant','Saved':p=>!!p.draft,'Expired':p=>!!p.draft?.end&&p.draft.end<data!.today};
 const rows=people.filter(p=>filters[group](p)&&[p.name,p.position,p.unit,p.department].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
 const current=rows.find(p=>p.id===id)||rows[0];
 return <section className="rounded-2xl border border-teal-200 bg-slate-50 p-4 text-sm space-y-4 min-w-0 text-slate-900">
  <div className="flex flex-wrap gap-3 justify-between items-center"><div><p className="text-xs font-bold text-teal-800">OWNER ONLY</p><h3 className="text-xl font-bold">Cross-company review</h3></div>
  <button type="button" className={btn} disabled={busy} onClick={()=>data?(set(undefined),search(''),filter('All')):open()}>{data?'Close review':busy?'Loading…':'Open review'}</button></div>
  {error&&<p role="alert">{error}</p>}
  {data&&<>
  <p>Private working notes only. No signing, delivery, scheduling or personnel changes. Save before switching accounts. Groups overlap.</p>
  <div className="flex flex-wrap gap-2">{Object.keys(filters).map(k=><button type="button" key={k} aria-pressed={group===k} className={group===k?btn:'bg-white border rounded-lg px-3 py-2'} onClick={()=>filter(k)}>{k} · {people.filter(filters[k]).length}</button>)}</div>
  <div className="grid md:grid-cols-2 gap-3"><label>Find an account<input className={input} value={q} onChange={e=>search(e.target.value)} placeholder="Name, role or unit"/></label>
  <label>Review queue · {rows.length}<select className={input} value={current?.id||''} onChange={e=>choose(e.target.value)}>{rows.map(p=><option key={p.id} value={p.id}>{p.name} · {p.unit} · {p.id.slice(0,6)}</option>)}</select></label></div>
  {current?<Case key={current.id} p={current} data={data} saved={next=>set(old=>old&&({...old,people:old.people.map(x=>x.id===next.id?next:x)}))}/>:<p>No matching accounts.</p>}
  </>}
 </section>
}
function Case({p,data,saved}:{p:Person;data:Data;saved:(p:Person)=>void}){
 const [d,edit]=useState({...blank,...p.draft}),[busy,wait]=useState(false),[msg,say]=useState('');
 const company=(id:string)=>data.companies.find(c=>c.id===id);
 const bind=(key:keyof Draft)=>({className:input,value:d[key],onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>)=>{say('');edit({...d,[key]:e.target.value})}});
 const external=['support','project','transfer'].includes(d.kind);
 async function save(){
  wait(true);say('');
  try{const revision=await rpc('save',{id:p.id,revision:p.revision,source:p.source,draft:d});saved({...p,draft:d,revision,stale:false});say('Saved privately.')}
  catch(e){say((e as Error).message)}finally{wait(false)}
 }
 return <fieldset disabled={busy} className="min-w-0 space-y-4 break-words">
  <div className="rounded-lg bg-white p-4 space-y-2"><h4 className="font-bold text-lg">{p.name} · {p.position||'Role missing'}</h4>
  <p>{p.classification||'Classification missing'} · {p.unit||'Unit missing'} · {p.state}</p>
  <p>Confirmed employer · {p.state==='Confirmed'?company(p.confirmed)?.name:'Pending verification'}</p>
  <p>Unit mapping · {company(p.mapped)?.name||'Missing'}<br/>Approved payroll history · {join(p.payroll)}<br/>Org units · {join(p.units)}<br/>Profile manager · {p.manager||'Unresolved'} {p.manager_unit}<br/>Shifts in 90 days · {p.shifts}</p>
  <p>Other company or unmapped links · {join(p.links)}. Shifts cover 90 days and NTE issuers cover 365 days.</p>
  <p>January 1 audit · {join(p.signals||[])} {p.evidence}</p>
  <p>Current home mandates · {join(company(p.home)?.officers||[])}. Check scope before relying on any mandate.</p></div>
  <div className="bg-amber-50 rounded-lg p-4"><strong>What to verify</strong><ul className="list-disc pl-5">{checks(p,d,data.today).map(x=><li key={x}>{x}</li>)}</ul></div>
  <div className="grid gap-3 md:grid-cols-2"><label>Scenario<select {...bind('kind')}>{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
  {external&&<label>Receiving company<select {...bind('host')}><option value="">Choose company</option>{data.companies.filter(c=>c.id!==p.home).map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select>Current mandates · {join(company(d.host)?.officers||[])}</label>}
  <label>Start<input type="date" {...bind('start')}/></label><label>End<input type="date" {...bind('end')}/></label>
  <label>Who directs the work?<select {...bind('control')}><option value="">Unverified</option><option value="home">Home employer</option><option value="direct">Receiving company</option><option value="independent">Independent methods</option></select></label>
  {d.kind==='project'&&<label>Fees and milestones<input maxLength={400} {...bind('fee')}/></label>}
  <label>Scope, unit or deliverables<textarea maxLength={1200} {...bind('scope')}/></label><label>Evidence references and review notes<textarea maxLength={1200} {...bind('evidence')}/></label></div>
  <div className="border bg-white rounded-lg p-4"><strong>Planning preview only · unsigned</strong><p className="mt-2 whitespace-pre-line">{preview(p,d,data)}</p></div>
  <AssignmentPacket key={d.kind} p={p} d={d} data={data}/>
  <button type="button" disabled={busy||!!(d.start&&d.end&&d.start>d.end)} className={btn} onClick={save}>Save private review</button> <span role="status">{msg}</span>
 </fieldset>
}
