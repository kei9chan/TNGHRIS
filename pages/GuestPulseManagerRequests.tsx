import React,{useEffect,useState} from 'react';
import {supabase} from '../services/supabaseClient';
const time=(value:string|null)=>value?new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date(value)):'—';
const closed=(r:any)=>Boolean(r.closed_at);
async function call(name:string,args:object){const {data,error}=await supabase.rpc('guest_pulse_manager_'+name,args);if(error)throw Error(error.message);return data;}
export default function GuestPulseManagerRequests({unit}:{unit:string}){
 const [focus,setFocus]=useState(()=>{const id=new URLSearchParams(location.search).get('managerRequest');return id&&/^[0-9a-f-]{36}$/.test(id)?id:null;});
 const [filter,setFilter]=useState('Open'),[offset,setOffset]=useState(0),[data,setData]=useState<any>(),[error,setError]=useState(''),[revision,reload]=useState(0),[busy,setBusy]=useState('');
 const [drafts,setDrafts]=useState<Record<string,any>>({});
 useEffect(()=>{setOffset(0);},[unit,filter,focus]);
 useEffect(()=>{let active=true;setError('');call('requests',{p_unit:unit||null,p_filter:filter,p_request:focus,p_offset:offset}).then(d=>{if(active){setData(d);setDrafts({});}}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[unit,filter,focus,offset,revision]);
 function draft(r:any){return drafts[r.review_id]||{concern:r.concern||'',cause:r.cause||'',action_taken:r.action_taken||'',result:r.result||'',outcome:r.outcome||''};}
 function change(r:any,key:string,value:string){setDrafts(d=>({...d,[r.review_id]:{...draft(r),[key]:value}}));}
 async function update(r:any,action:string){setBusy(r.review_id);setError('');try{await call('update',{p_request:r.review_id,p_action:action,p_version:r.version,p_details:action==='resolve'?draft(r):{}});reload(n=>n+1);}catch(e){setError((e as Error).message);}finally{setBusy('');}}
 return <section className="gp-manager-requests"><div><h2>Manager Request feedback and resolution</h2><p>Acknowledge each guest request, then record what happened, what you did and the result. Sending an alert does not acknowledge a request.</p></div>
 <div className="metrics">{[['new','Awaiting acknowledgment'],['in_progress','In progress'],['resolved','Resolved'],['closed_other','Closed without resolution']].map(([key,label])=><section key={key}><b>{data?.summary?.[key]??'—'}</b>{label}</section>)}</div>
 <div className="chips"><label>Requests <select value={filter} onChange={e=>{setFilter(e.target.value);setFocus(null);}}>{['Open','Closed','All'].map(x=><option key={x}>{x}</option>)}</select></label><button onClick={()=>reload(n=>n+1)}>Refresh requests</button>{focus&&<button onClick={()=>setFocus(null)}>Show all requests</button>}</div>
 {error&&<p role="alert">{error}</p>}{!data?<p>Loading manager requests…</p>:!data.rows.length?<p>No matching manager requests.</p>:data.rows.map((r:any)=>{
 const d=draft(r);return <article key={r.review_id} className={'gp-manager-card '+(closed(r)?'closed':'open')}>
 <div className="chips"><strong className={'gp-request-status '+(r.status==='New'?'urgent':r.status==='Resolved'?'resolved':'review')}>{r.status==='New'?'Needs acknowledgment':r.status}</strong>{r.legacy&&<span>Previous request · outcome not yet verified</span>}</div>
 <h3>{r.title} · {r.table_label}</h3><p>{r.unit_name} · Received {time(r.created_at)} · Visit {r.visit}<br/>Reference {r.review_id.slice(0,8).toUpperCase()}</p>
 <p><strong>Responsible manager{r.managers.length===1?'':'s'}:</strong> {r.managers.length?r.managers.map((m:any)=>m.name).join(', '):'No active business unit manager assigned — update the role assignment.'}</p>
 {r.managers.some((m:any)=>!m.connected)&&<p className="gp-manager-warning">Telegram not connected: {r.managers.filter((m:any)=>!m.connected).map((m:any)=>m.name).join(', ')}. Connect from My Profile to receive urgent alerts.</p>}
 {r.telegram.length>0&&<details><summary>Telegram delivery status</summary>{r.telegram.map((t:any,i:number)=><p key={i}>{t.name}: {t.state}{t.sent_at?' · '+time(t.sent_at):''}</p>)}</details>}
 <details><summary>Guest feedback and contact details</summary>{r.answers.map((a:any,i:number)=><p key={i}><strong>{a.label}:</strong> {[a.value,...(a.tags||[]),a.note].filter(Boolean).join(' · ')||'Skipped'}</p>)}<p><strong>Contact:</strong> {r.contact||'Not provided. Record any attempt to reach the guest.'}</p></details>
 {r.acknowledged_at&&<p><strong>Acknowledged:</strong> {r.acknowledged_name} · {time(r.acknowledged_at)}</p>}
 {r.can_handle&&r.status==='New'&&<button className="primary" disabled={!!busy} onClick={()=>void update(r,'acknowledge')}>{busy===r.review_id?'Saving…':'Acknowledge guest request'}</button>}
 {r.can_handle&&r.acknowledged_at&&!closed(r)?<form onSubmit={e=>{e.preventDefault();void update(r,'resolve');}}>
 {([['concern','Guest concern / feedback','What concern did the guest raise?'],['cause','Reason / cause','What caused the concern? If unknown, explain what you checked.'],['action_taken','Action taken / resolution','What did you do to address the concern?'],['result','Result / guest response','What happened after your action? Record the guest response or contact attempt.']] as const).map(([key,label,placeholder])=><label key={key}>{label} <span aria-label="required">*</span><textarea required minLength={5} maxLength={3000} value={d[key]} onChange={e=>change(r,key,e.target.value)} placeholder={placeholder}/></label>)}
 <label>Outcome <span aria-label="required">*</span><select required value={d.outcome} onChange={e=>change(r,'outcome',e.target.value)}><option value="">Select outcome</option>{['Resolved','Follow-up required','Unable to contact guest','Guest declined assistance'].map(x=><option key={x}>{x}</option>)}</select></label>
 <p>“Follow-up required” keeps the request open. Unable to contact or declined assistance closes it without counting it as resolved.</p>
 <button className="primary" disabled={!!busy}>{busy===r.review_id?'Saving…':d.outcome==='Follow-up required'?'Save follow-up progress':'Save result and close request'}</button>
 </form>:r.concern?<div className="gp-resolution"><h3>Manager feedback and result</h3>{[['Guest concern',r.concern],['Reason / cause',r.cause],['Action taken',r.action_taken],['Result / guest response',r.result],['Outcome',r.outcome]].map(([label,value])=><p key={label}><strong>{label}</strong><br/>{value}</p>)}<p>Recorded by {r.updated_name} · {time(r.updated_at)}</p></div>:!r.can_handle&&<p>The responsible business unit manager must acknowledge and complete this request.</p>}
 <details><summary>Activity history</summary>{r.history.map((e:any,i:number)=><div key={i}><p><strong>{e.event}</strong> · {time(e.at)}{e.actor?' · '+e.actor:''}</p>{e.details?.result&&<p>Result: {e.details.result} · {e.details.outcome}</p>}</div>)}</details>
 </article>;
 })}
 {data&&data.total>25&&<div className="chips"><button disabled={!offset} onClick={()=>setOffset(n=>Math.max(0,n-25))}>Previous</button><span>{offset+1}–{Math.min(offset+25,data.total)} of {data.total}</span><button disabled={offset+25>=data.total} onClick={()=>setOffset(n=>n+25)}>Next</button></div>}
 <small>All times Philippine time. Only the responsible business unit manager can acknowledge or record a resolution.</small>
 </section>;
}
