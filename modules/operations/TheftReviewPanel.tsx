import React,{useEffect,useRef,useState} from 'react';
import {ClaimData,peso,priorityText,reviewStatusLabel,reviewStatuses,ReviewStatus} from '../../utils/theftClaim';
import {operationsRpc} from './service';
import {formatDue,manilaDay} from './presentation';
import {buttonClass,inputClass,primaryClass} from './ui';

import TheftEvidenceFiles from './TheftEvidenceFiles';
import TheftPayoutPanel,{type PayoutAdmin} from './TheftPayoutPanel';

export type BoardClaim=ClaimData & {payout_admin?:PayoutAdmin;id:string;unit_id:string;revision:number;group_count:number;
  audit:{caught_in_act?:boolean|null;kind:string;time:string;note:string|null;check:string|null;check_day:string|null;related:string|null;reviewer:string}[]};
type Options={reports:{id:string;location:string;received_at:string;status:ReviewStatus;linked:boolean}[];
  checks:{id:string;time:string;station:string;found:boolean}[]};
type ReviewAction='question'|'confirm'|'unconfirmed'|'link'|'unlink';

function Photo({report,entry}:{report:string;entry:string}) {
  const [src,setSrc]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function open(){setBusy(true);setError('');try{setSrc(await operationsRpc<string>('theft_review_photo',{p_report:report,p_event:entry}));}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <>{src?<img alt="Evidence sent by the reporter" className="max-h-72 max-w-full rounded-lg" src={'data:image/jpeg;base64,'+src}/>:
    <button type="button" className={buttonClass} disabled={busy} onClick={open}>{busy?'Opening…':'View evidence photo'}</button>}{error&&<p role="alert">{error}</p>}</>;
}
export default function TheftReviewPanel({report,onUpdate}:{key?:React.Key;report:BoardClaim;onUpdate:(d:BoardClaim)=>void}) {
  const [chosenMode,setMode]=useState<ReviewAction>('question'),[body,setBody]=useState(''),[note,setNote]=useState(''),[reviewed,setReviewed]=useState(false);
  const [outcome,setOutcome]=useState('');
  const needsOutcome=report.live_offer!=null;
  const [day,setDay]=useState(manilaDay(report.received_at)),[search,setSearch]=useState(''),[related,setRelated]=useState(''),[check,setCheck]=useState('');
  const [options,setOptions]=useState<Options>({reports:[],checks:[]}),[optionsError,setOptionsError]=useState(''),[reload,setReload]=useState(0);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState('');
  const retry=useRef({key:'',id:crypto.randomUUID()});
  const paying=report.payout?.state==='processing',paid=report.payout?.state==='paid';
  const mode:ReviewAction=paid?'link':chosenMode;
  const decision=mode==='confirm'||mode==='unconfirmed';
  useEffect(()=>{let active=true;
    setOptionsError('');setCheck('');setRelated('');setOptions({reports:[],checks:[]});
    if(paying||mode==='question')return;
    const timer=window.setTimeout(()=>{operationsRpc<Options>('theft_review_options',{p_id:report.id,p_search:search,p_day:day||null})
      .then(v=>{if(active)setOptions(v);}).catch(e=>{if(active)setOptionsError(e.message);});},180);
    return()=>{active=false;clearTimeout(timer);};
  },[report.id,report.revision,day,search,mode,reload,paying]);
  async function act(action:ReviewAction){
    if(busy)return;setBusy(true);setError('');setSaved('');
    const payload=action==='link'?{related}:action==='unlink'?{}:decision?{body:body.trim(),internal_note:note.trim(),cctv_reviewed:reviewed,...(action==='confirm'&&needsOutcome?{caught_in_act:outcome==='caught'}:{}),disposal_id:check||null}:{body:body.trim()};
    const key=JSON.stringify([report.id,report.revision,action,payload]);
    if(retry.current.key!==key)retry.current={key,id:crypto.randomUUID()};
    try{const updated=await operationsRpc<BoardClaim>('theft_review_action',{p_report:report.id,p_action:action,p_payload:payload,p_revision:report.revision,p_request:retry.current.id});
      onUpdate(updated);setBody('');setNote('');setReviewed(false);setOutcome('');setSaved(action==='link'?'Reports linked. Reward priority recalculated.':action==='unlink'?'Report separated. Reward priority recalculated.':'Saved. The reporter can see your message in Check My Claim.');}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function refresh(){setBusy(true);try{onUpdate(await operationsRpc<BoardClaim>('theft_review_detail',{p_id:report.id,p_ack:false}));setError('');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  return <div className="space-y-4 border-t border-slate-200 pt-4 dark:border-slate-700">
    <p><strong>{reviewStatusLabel(report.status,report.incident_type)}</strong> · {peso(report.amount)} {report.live_offer!=null&&report.caught_in_act==null?'if caught in the act':'reward'}</p>
    {!report.payout&&priorityText[report.priority]&&<p>{priorityText[report.priority]}</p>}
    <TheftPayoutPanel report={report} onUpdate={onUpdate}/>
    <TheftEvidenceFiles key={report.id} report={report.id} revision={report.revision}/>
    <h4 className="font-semibold">Reporter correspondence</h4>
    {report.messages.length===0?<p className="text-sm">No follow-up messages yet.</p>:<ol className="space-y-2">{report.messages.map(m=>
      <li key={m.id} className="rounded-lg border border-slate-200 p-3 dark:border-slate-600"><strong>{m.kind==='reply'?'Anonymous reporter':'BOD'}</strong> · {formatDue(m.time)}
      {m.body&&<p className="whitespace-pre-wrap break-words">{m.body}</p>}{m.has_photo&&<Photo report={report.id} entry={m.id}/>}</li>)}</ol>}
    {!paying&&<>{paid?<h4 className="font-semibold">Match reports for the same incident</h4>:<label className="block">Review action<select className={inputClass} disabled={busy} value={mode} onChange={e=>{setMode(e.target.value as ReviewAction);setSaved('');setError('');}}>
      <option value="question">Request more proof</option><option value="confirm">Confirm incident</option><option value="unconfirmed">Unable to confirm</option><option value="link">Match reports for the same incident</option></select></label>}
    {mode==='link'?<div className="space-y-2"><p>{report.group_count} {report.group_count===1?'report':'reports'} in this incident. Link reports of the same incident so the earliest qualifying submission gets the reward.</p>
      <label className="block">Find another report in this BU<input className={inputClass} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Filter by location or report ID"/></label>
      <label className="block">Matching report<select className={inputClass} value={related} onChange={e=>setRelated(e.target.value)}><option value="">Select a report</option>
        {options.reports.map(r=><option key={r.id} value={r.id} disabled={r.linked}>{formatDue(r.received_at)} · {r.location} · {r.status==='confirmed'?'Confirmed':reviewStatuses[r.status]}{r.linked?' · already linked':''}</option>)}</select></label>
      <button className={primaryClass} disabled={busy||!related} onClick={()=>act('link')}>Link same incident</button>
      {report.group_count>1&&<button className={buttonClass} disabled={busy} onClick={()=>act('unlink')}>Separate this report</button>}</div>:
    <form onSubmit={e=>{e.preventDefault();void act(mode);}}><fieldset className="space-y-3" disabled={busy}>
      <label className="block">{mode==='question'?'Question for the reporter':'Decision message for the reporter'}<textarea className={inputClass} required rows={3} maxLength={3000} value={body} onChange={e=>setBody(e.target.value)}/></label>
      {mode==='confirm'&&needsOutcome&&<label className="block">What did the team verify?<select required className={inputClass} value={outcome} onChange={e=>setOutcome(e.target.value)}>
        <option value="">Choose the outcome</option><option value="caught">Caught in the act after this alert · {peso(report.live_offer!)}</option>
        <option value="past">Theft verified later · past incident · {peso(report.past_offer!)}</option></select></label>}
      {decision&&<><label className="block">Private CCTV review notes (BOD only)<textarea className={inputClass} required rows={3} maxLength={2000} value={note} onChange={e=>setNote(e.target.value)} placeholder="Camera, Manila date and time, and what the footage shows. If unavailable, record why."/></label>
        <label className="block">Disposal Check date (Manila)<input className={inputClass} type="date" value={day} onChange={e=>setDay(e.target.value)}/></label>
        <label className="block">Related Disposal Check (optional)<select className={inputClass} value={check} onChange={e=>setCheck(e.target.value)}><option value="">No check selected</option>
        {options.checks.map(c=><option key={c.id} value={c.id}>{formatDue(c.time)} · {c.station}{c.found?' · item found':''}</option>)}</select></label>
        {mode==='confirm'&&<label className="flex items-center gap-2"><input type="checkbox" required checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I reviewed the CCTV footage and verified {report.incident_type==='food_drink'?'the unauthorized eating or drinking':'the theft'}.</label>}</>}
      <button className={primaryClass} disabled={busy||!body.trim()||(decision&&!note.trim())||(mode==='confirm'&&(!reviewed||(needsOutcome&&!outcome)))}>
        {mode==='question'?'Send proof request':mode==='confirm'?'Record confirmed incident':'Record unable to confirm'}</button>
    </fieldset></form>}
    {optionsError&&<p role="alert">{optionsError} <button className={buttonClass} onClick={()=>setReload(n=>n+1)}>Reload matches</button></p>}</>}
    {saved&&<p role="status">{saved}</p>}{error&&<p role="alert">{error} <button className={buttonClass} onClick={refresh} disabled={busy}>Refresh report</button></p>}
    {report.audit.length>0&&<details><summary className="cursor-pointer font-semibold">Private BOD review history</summary>
      <ul className="mt-2 space-y-2">{report.audit.map((a,i)=><li key={i} className="text-sm"><strong>{a.reviewer}</strong> · {formatDue(a.time)} · {({confirm:'Confirmed',unconfirmed:'Unable to confirm',link:'Reports linked',unlink:'Report separated'} as Record<string,string>)[a.kind]||a.kind}
      {a.caught_in_act!=null&&<p>{a.caught_in_act?'Caught in the act':'Verified later · past incident'}</p>}{a.note&&<p className="whitespace-pre-wrap">{a.note}</p>}{a.check&&<p><a className="underline" href={'/operations?'+new URLSearchParams({view:'Disposal Check',unit:report.unit_id,check:a.check,day:a.check_day||''})}>Open linked Disposal Check</a></p>}{a.related&&<p>Related report · {a.related}</p>}</li>)}</ul></details>}
  </div>;
}
