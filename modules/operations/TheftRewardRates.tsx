import React,{useEffect,useState} from 'react';
import {operationsRpc} from './service';
import {buttonClass,inputClass,primaryClass} from './ui';
import {peso} from '../../utils/theftClaim';

type Rates={revision:number;standard_amount:number;live_amount:number};
export default function TheftRewardRates({unit}:{key?:React.Key;unit:string}) {
  const [rates,setRates]=useState<Rates|null>(null),[standard,setStandard]=useState(''),[live,setLive]=useState('');
  const [epoch,setEpoch]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState('');
  function populate(v:Rates){setRates(v);setStandard(String(v.standard_amount));setLive(String(v.live_amount));}
  useEffect(()=>{let active=true;setError('');setRates(null);setSaved('');
    if(unit)operationsRpc<Rates>('theft_bod_rates',{p_unit:unit,p_version:null,p_standard:null,p_live:null})
      .then(v=>{if(active)populate(v);}).catch(e=>{if(active)setError(e.message);});
    return()=>{active=false;};
  },[unit,epoch]);
  async function save(e:React.FormEvent){
    e.preventDefault();if(!rates||busy)return;setBusy(true);setError('');setSaved('');
    try{const next=await operationsRpc<Rates>('theft_bod_rates',{p_unit:unit,p_version:rates.revision,p_standard:Number(standard),p_live:Number(live)});
      populate(next);setSaved('Updated for new reports in this business unit.');}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  const changed=rates&&(Number(standard)!==rates.standard_amount||Number(live)!==rates.live_amount);
  return <details className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
    <summary className="cursor-pointer font-semibold">Reward settings{rates?' · '+peso(rates.standard_amount)+' / '+peso(rates.live_amount):''}</summary>
    {!unit?<p className="mt-3 text-sm">Select a business unit above to edit its rewards.</p>:<>
      {rates&&<form onSubmit={save} className="mt-3 space-y-3"><p className="text-sm">These amounts apply to new reports for the selected BU. Existing claims keep their original offer.</p>
      <div className="grid gap-3 sm:grid-cols-2"><label>Earlier incident (₱)<input className={inputClass} required type="number" min="1" max="2147483647" step="1" value={standard} onChange={e=>setStandard(e.target.value)}/></label>
      <label>Happening now, total (₱)<input className={inputClass} required type="number" min={Math.max(1,Number(standard)||1)} max="2147483647" step="1" value={live} onChange={e=>setLive(e.target.value)}/></label></div>
      <button className={primaryClass} disabled={busy||!changed}>{busy?'Saving…':'Save BU rewards'}</button></form>}
      {!rates&&!error&&<p>Loading rates…</p>}{saved&&<p role="status">{saved}</p>}
      {error&&<p role="alert">{error} <button className={buttonClass} onClick={()=>setEpoch(v=>v+1)}>Reload rates</button></p>}</>}
  </details>;
}
