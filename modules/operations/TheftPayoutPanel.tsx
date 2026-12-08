import React,{useEffect,useRef,useState} from 'react';
import {payoutLabels,peso} from '../../utils/theftClaim';
import {operationsRpc} from './service';
import {formatDue} from './presentation';
import {buttonClass,inputClass,primaryClass} from './ui';
import type {BoardClaim} from './TheftReviewPanel';

type Action='approve'|'start'|'release'|'takeover'|'paid'|'withdraw';
const eventLabels:Record<Action|'recipient',string>={approve:'Reward approved',recipient:'Recipient saved',start:'Transfer started',
  release:'Unsent transfer released',takeover:'Transfer reassigned',paid:'Payment recorded',withdraw:'Approval returned to review'};
export type PayoutAdmin={handler:string|null;mine:boolean;can_takeover:boolean;related_report:string|null;
  history:{action:keyof typeof eventLabels;time:string;by:string|null}[]};

export default function TheftPayoutPanel({report,onUpdate}:{report:BoardClaim;onUpdate:(d:BoardClaim)=>void}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[wallet,setWallet]=useState(''),[reference,setReference]=useState('');
  const [pending,setPending]=useState<Action|null>(null),[copied,setCopied]=useState(false);
  const retry=useRef({key:'',id:crypto.randomUUID()});
  const payout=report.payout,admin=report.payout_admin;
  useEffect(()=>{setWallet('');setReference('');setPending(null);setError('');setCopied(false);},[report.id,report.revision]);
  if(!admin||(!payout&&!admin.history.length))return null;
  const state=payout?.state,amount=peso(payout?.amount??report.amount);
  async function act(action:Action) {
    if(busy)return;setBusy(true);setError('');
    const ref=action==='paid'?reference.trim():null;
    const key=JSON.stringify([report.id,report.revision,action,ref]);
    if(retry.current.key!==key)retry.current={key,id:crypto.randomUUID()};
    try{
      const updated=await operationsRpc<BoardClaim>('theft_manage_payout',{p_report:report.id,p_action:action,p_version:report.revision,p_request:retry.current.id,p_reference:ref});
      onUpdate(updated);setWallet('');setReference('');setPending(null);setCopied(false);
    }catch(cause){setError((cause as Error).message);}finally{setBusy(false);}
  }
  async function reveal(){
    if(wallet){setWallet('');setCopied(false);return;}setBusy(true);setError('');
    try{setWallet(await operationsRpc<string>('theft_payout_recipient',{p_report:report.id}));}catch(cause){setError((cause as Error).message);}finally{setBusy(false);}
  }
  async function refresh(){setBusy(true);setError('');setWallet('');try{onUpdate(await operationsRpc<BoardClaim>('theft_review_detail',{p_id:report.id,p_ack:false}));}
    catch(cause){setError((cause as Error).message);}finally{setBusy(false);}}
  return <section aria-label="Reward payment" className="space-y-3 rounded-xl border border-violet-200 bg-violet-50/60 p-4 dark:border-violet-800 dark:bg-slate-900">
    <h4 className="text-base font-semibold">Reward payment</h4>
    {state&&<p><strong>{payoutLabels[state]}</strong>{payout?.amount?' · '+amount:''}</p>}
    {state==='awaiting_approval'&&<><p>Check for other reports of this incident before approving the verified reward of <strong>{amount}</strong>.</p>
      <button className={primaryClass} disabled={busy} onClick={()=>act('approve')}>Approve {amount} reward</button></>}
    {state==='awaiting_recipient'&&<p>The reporter can now nominate any GCash recipient through Check My Claim.</p>}
    {state==='ready'&&<><p>GCash ending in <strong>{payout?.last_four}</strong>. Start the payout to reserve it and open the full number.</p>
      <button className={primaryClass} disabled={busy} onClick={()=>act('start')}>Start payout</button></>}
    {state==='processing'&&<><p>Assigned to <strong>{admin.handler}</strong> · GCash ending in <strong>{payout?.last_four}</strong>.</p>
      {admin.mine&&<><p>Check the recipient before sending <strong>{amount}</strong> in GCash. If you already sent it, enter the receipt reference below.</p>
        <button className={buttonClass} disabled={busy} onClick={reveal}>{wallet?'Hide GCash number':'Show GCash number'}</button>
        {wallet&&<div className="flex flex-wrap items-center gap-3"><output className="select-all font-mono text-lg">{wallet}</output>
          <button className={buttonClass} disabled={busy} onClick={async()=>{try{await navigator.clipboard.writeText(wallet);setCopied(true);}catch{setError('Select and copy the number shown.');}}}>{copied?'Copied':'Copy number'}</button></div>}
        <form className="space-y-2" onSubmit={e=>{e.preventDefault();void act('paid');}}><label className="block">GCash receipt reference<input
          className={inputClass} value={reference} autoComplete="off" spellCheck={false} maxLength={100} disabled={busy} required onChange={e=>setReference(e.target.value)}/></label>
          <button className={primaryClass} disabled={busy||!reference.trim()}>Record completed transfer</button></form>
        {pending!=='release'&&<button className={buttonClass} disabled={busy} onClick={()=>setPending('release')}>Release unsent transfer</button>}</>}
      {admin.can_takeover&&pending!=='takeover'&&<button className={buttonClass} disabled={busy} onClick={()=>setPending('takeover')}>Take over this payout</button>}</>}
    {state==='paid'&&<><p>Recorded {payout?.paid_at&&formatDue(payout.paid_at)} · Manila · GCash ending in {payout?.last_four}</p>
      <p className="break-all">GCash reference <strong>{payout?.reference}</strong></p></>}
    {state==='on_hold'&&<p>First-report eligibility changed. Review the linked reports before continuing this payout.</p>}
    {admin.related_report&&<a className="inline-block underline" href={'/operations?'+new URLSearchParams({view:'BOD Report Inbox',unit:report.unit_id,report:admin.related_report})}>Open the incident’s reward record</a>}
    {(state==='on_hold'||state==='awaiting_recipient'||state==='ready')&&pending!=='withdraw'&&<button className={buttonClass} disabled={busy} onClick={()=>setPending('withdraw')}>Return approval to review</button>}
    {pending&&<div className="space-y-2 rounded-lg border border-slate-300 p-3"><p>{pending==='withdraw'?'Return this unpaid reward to review? Any saved recipient number will be cleared.':
      pending==='takeover'?'The previous handler no longer has BOD access here. Check the GCash transaction history before sending any money.':'Check your GCash history. Release the transfer only if you verified that no money was sent.'}</p>
      <div className="flex flex-wrap gap-2"><button className={primaryClass} disabled={busy} onClick={()=>act(pending)}>
      {pending==='release'?'Verified unsent · Release':pending==='takeover'?'Take responsibility':'Return unpaid reward'}</button>
      <button className={buttonClass} disabled={busy} onClick={()=>setPending(null)}>Cancel</button></div></div>}
    {error&&<p role="alert">{error} <button className={buttonClass} disabled={busy} onClick={refresh}>Refresh payout</button></p>}
    {admin.history.length>0&&<details><summary className="cursor-pointer font-semibold">Payment history</summary>
      <ul className="space-y-1 pt-2 text-sm">{admin.history.map((e,i)=><li key={i}>{formatDue(e.time)} · {eventLabels[e.action]} · {e.by||'Claim code holder'}</li>)}</ul></details>}
  </section>;
}
