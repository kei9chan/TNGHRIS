import React, { useEffect, useState } from 'react';
import { operationsRpc } from './service';
import { formatDue } from './presentation';
import { buttonClass, primaryClass } from './ui';

import TheftRewardRates from './TheftRewardRates';
import TheftReviewPanel, {type BoardClaim} from './TheftReviewPanel';
import {rewardTimingLabel,reviewStatusLabel,incidentLabel,payoutLabels,type TheftIncidentType,type PayoutState,type ReviewStatus} from '../../utils/theftClaim';

type Summary = {incident_type:TheftIncidentType;caught_in_act?:boolean|null;id:string;unit_name:string;timing:'live'|'earlier';location:string;received_at:string;acknowledged_at:string|null;escalated_at:string|null;last_activity_at:string;latest:string|null;payout_state?:PayoutState;status:ReviewStatus};
type Detail = BoardClaim & Summary & {observation:string;observed_when:string|null;acknowledged_by:string|null;photo:string|null};
const panel='space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800';

export default function TheftInbox({unit,reportId,refresh}:{key?:React.Key;unit:string;reportId:string|null;refresh?:number}) {
  const [rows,setRows]=useState<Summary[]>([]),[more,setMore]=useState(false),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0);
  const [selected,setSelected]=useState(reportId),[detail,setDetail]=useState<Detail|null>(null);
  const [error,setError]=useState(''),[detailError,setDetailError]=useState(''),[busy,setBusy]=useState(false);
  const generation=React.useRef(0);
  const page=(cursor?:Summary)=>operationsRpc<Summary[]>('theft_review_inbox',{p_unit:unit||null,p_before:cursor?.last_activity_at||null,p_before_id:cursor?.id||null});

  useEffect(()=>{
    const epoch=++generation.current;
    setLoading(true);setError('');
    page().then(result=>{if(generation.current===epoch){setRows(result);setMore(result.length===40);}})
      .catch(e=>{if(generation.current===epoch){setError(e.message);setRows([]);setMore(false);}})
      .finally(()=>{if(generation.current===epoch)setLoading(false);});
    return ()=>{generation.current++;};
  },[unit,revision,refresh]);
  useEffect(()=>{
    let current=true;setDetail(null);setDetailError('');
    if(selected)operationsRpc<Detail>('theft_review_detail',{p_id:selected,p_ack:false})
      .then(data=>{if(current)setDetail(data);}).catch(e=>{if(current)setDetailError(e.message);});
    return ()=>{current=false;};
  },[selected,refresh]);
  async function nextPage(){
    if(busy)return;
    setBusy(true);setError('');const epoch=generation.current;
    try{const result=await page(rows.at(-1));if(epoch===generation.current){setRows(r=>[...r,...result]);setMore(result.length===40);}}
    catch(e){if(epoch===generation.current)setError((e as Error).message);}
    finally{setBusy(false);}
  }
  async function acknowledge(){
    if(!selected||busy)return;
    setBusy(true);setDetailError('');
    try{const d=await operationsRpc<Detail>('theft_review_detail',{p_id:selected,p_ack:true});setDetail(d);setRevision(v=>v+1);}
    catch(e){setDetailError((e as Error).message);}finally{setBusy(false);}
  }
  return <section className="space-y-4">
    <TheftRewardRates key={unit} unit={unit}/>
    <p className="text-sm">Private reports for your authorized business units. Acknowledging a live report stops the backup alert.</p>
    {selected && <section className={panel} aria-label="Selected report">
      <button className={buttonClass} disabled={busy} onClick={()=>setSelected(null)}>Close report</button>
      {detailError&&<p role="alert">{detailError}</p>}
      {!detail&&!detailError&&<p role="status">Opening report…</p>}
      {detail&&<><h3 className="text-lg font-semibold">{detail.unit_name} · {incidentLabel(detail.incident_type)} · {rewardTimingLabel(detail.timing,detail.caught_in_act)}</h3>
        <p>Received {formatDue(detail.received_at)} · Manila</p><p><strong>Location</strong> · {detail.location}</p>
        {detail.observed_when&&<p><strong>Reported time of incident</strong> · {detail.observed_when}</p>}
        <p className="whitespace-pre-wrap break-words">{detail.observation}</p>
        {detail.photo&&<img className="max-h-80 max-w-full rounded-lg" alt="Photo submitted with this report" src={'data:image/jpeg;base64,'+detail.photo}/>}
        {detail.escalated_at&&<p>Backup routing activated {formatDue(detail.escalated_at)}</p>}
        {detail.acknowledged_at?<p>Acknowledged by {detail.acknowledged_by} · {formatDue(detail.acknowledged_at)}</p>:
          <button disabled={busy} className={primaryClass} onClick={()=>void acknowledge()}>Acknowledge report</button>}
        <TheftReviewPanel key={detail.id} report={detail} onUpdate={updated=>{setDetail(d=>d?.id===updated.id?{...d,...updated}:d);setRevision(v=>v+1);}}/>
      </>}
    </section>}
    {error&&<p role="alert">{error} <button className={buttonClass} onClick={()=>setRevision(v=>v+1)}>Retry</button></p>}
    {loading&&<p role="status">Loading inbox…</p>}
    {!loading&&!error&&!rows.length&&<p>No reports received for this selection.</p>}
    <div className="grid gap-2">{rows.map(row=><button disabled={busy} type="button" key={row.id} className={panel+' text-left'} onClick={()=>setSelected(row.id)}>
      <strong>{rewardTimingLabel(row.timing,row.caught_in_act)} · {row.unit_name}</strong>
      <span className="block">{incidentLabel(row.incident_type)}</span>
      <span className="block break-words">{row.location}</span><span className="block text-sm">{formatDue(row.last_activity_at)} · {reviewStatusLabel(row.status,row.incident_type)}{row.payout_state?' · '+payoutLabels[row.payout_state]:''}{row.latest==='reply'?' · Reporter sent proof':''}</span>
    </button>)}</div>
    {more&&<button disabled={busy||loading} className={buttonClass} onClick={()=>void nextPage()}>Load older reports</button>}
  </section>;
}
