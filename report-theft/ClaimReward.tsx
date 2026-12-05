import React,{useEffect,useRef,useState} from 'react';
import {ClaimData,manilaTime,normalizeGcash,payoutLabels,peso} from '../utils/theftClaim';
import {claimRequest} from './service';

export default function ClaimReward({claim,code,busy,onBusy,onUpdate}:{claim:ClaimData;code:string;busy:boolean;onBusy:(busy:boolean)=>void;onUpdate:(claim:ClaimData)=>void}) {
  const payout=claim.payout;
  const [number,setNumber]=useState(''),[editing,setEditing]=useState(false),[confirm,setConfirm]=useState(false),[error,setError]=useState('');
  const request=useRef(crypto.randomUUID());
  useEffect(()=>{setNumber('');setEditing(false);setConfirm(false);setError('');request.current=crypto.randomUUID();},[payout?.state,payout?.version]);
  if(!payout)return null;
  const state=payout.state,amount=payout.amount??claim.amount;
  const eligible=state==='awaiting_recipient'||state==='ready';
  const normalized=normalizeGcash(number);
  async function submit(e:React.FormEvent) {
    e.preventDefault();if(busy||!eligible)return;setError('');
    if(!normalized){setError('Enter an 11-digit Philippine mobile number, or use +63.');return;}
    if(!confirm){setConfirm(true);return;}
    onBusy(true);
    try{
      const next=await claimRequest<ClaimData>(code,{action:'recipient',entry:request.current,version:payout!.version,number:normalized});
      onUpdate(next);setNumber('');setEditing(false);setConfirm(false);
    }catch(cause){setError((cause as Error).message);}finally{onBusy(false);}
  }
  return <section className="reward-payment" aria-label="Reward payment"><h2>Reward payment</h2>
    <p className="payment-stage"><strong>{payoutLabels[state]}</strong></p>
    {state==='awaiting_approval'&&<p>BOD verified this as the first qualifying report. The reward offered was <strong>{peso(amount)}</strong>.</p>}
    {state==='awaiting_recipient'&&<p>BOD approved <strong>{peso(amount)}</strong>. Choose any GCash recipient, including yourself, a friend, or a sibling. All we need is their number.</p>}
    {state==='ready'&&<p>Your <strong>{peso(amount)}</strong> reward is waiting for transfer to the GCash number ending in <strong>{payout.last_four}</strong>. You can change it until BOD starts the transfer.</p>}
    {state==='processing'&&<p>BOD is handling your <strong>{peso(amount)}</strong> transfer to the number ending in <strong>{payout.last_four}</strong>. Check back here for the receipt reference.</p>}
    {state==='paid'&&<><p>BOD recorded a completed transfer of <strong>{peso(amount)}</strong> to GCash ending in <strong>{payout.last_four}</strong>.</p>
      {payout.paid_at&&<p>Recorded {manilaTime(payout.paid_at)} · Manila</p>}<p>GCash reference <strong className="receipt-ref">{payout.reference}</strong></p></>}
    {(state==='on_hold'||state==='in_review')&&<p>BOD is checking which report qualifies for this incident. Your original submission time is saved.</p>}
    {state==='incident_reserved'&&<p>BOD has assigned the single reward for this incident to another report.</p>}
    {state==='awarded_elsewhere'&&<p>The reward for this incident has already been paid.</p>}
    {state==='ready'&&!editing&&<button type="button" disabled={busy} onClick={()=>setEditing(true)}>Change GCash recipient</button>}
    {eligible&&(state==='awaiting_recipient'||editing)&&<form onSubmit={submit}><fieldset disabled={busy}>
      {confirm?<><p>Send the reward to <strong className="receipt-ref">{normalized}</strong>. Check every digit before saving.</p>
        <div className="actions"><button className="save-recipient">{busy?'Saving…':'Save GCash recipient'}</button><button type="button" onClick={()=>setConfirm(false)}>Edit number</button></div></>:
        <><label>Recipient’s GCash mobile number<input type="tel" inputMode="tel" autoComplete="off" maxLength={32} value={number}
          placeholder="09XX XXX XXXX" required onChange={e=>{setNumber(e.target.value);setError('');request.current=crypto.randomUUID();}}/></label>
        <p className="hint">Only the BOD member handling the transfer can open the full number. You can track payment here using your claim code.</p>
        <button className="save-recipient" disabled={!number.trim()}>Review number</button></>}
    </fieldset></form>}{error&&<p role="alert">{error}</p>}
  </section>;
}
