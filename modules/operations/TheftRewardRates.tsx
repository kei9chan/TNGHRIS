import React,{useEffect,useState} from 'react';
import {operationsRpc} from './service';
import {buttonClass,inputClass,primaryClass} from './ui';
import {peso,foodDrinkLabel,foodDrinkDescription} from '../../utils/theftClaim';

type Rates={revision:number;standard_amount:number;live_amount:number;live_enabled:boolean;food_drink_amount:number|null};
export default function TheftRewardRates({unit,expanded=false}:{key?:React.Key;unit:string;expanded?:boolean}) {
  const [rates,setRates]=useState<Rates|null>(null),[standard,setStandard]=useState(''),[live,setLive]=useState('');
  const [food,setFood]=useState('');
  const [enabled,setEnabled]=useState(true);
  const [epoch,setEpoch]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState('');
  function populate(v:Rates){setRates(v);setEnabled(v.live_enabled);setStandard(String(v.standard_amount));setLive(String(v.live_amount));setFood(v.food_drink_amount==null?'':String(v.food_drink_amount));}
  useEffect(()=>{let active=true;setError('');setRates(null);setSaved('');
    if(unit)operationsRpc<Rates>('theft_bod_reward_settings',{p_unit:unit,p_version:null,p_standard:null,p_live:null,p_enabled:null,p_food_drink:null})
      .then(v=>{if(active)populate(v);}).catch(e=>{if(active)setError(e.message);});
    return()=>{active=false;};
  },[unit,epoch]);
  async function save(e:React.FormEvent){
    e.preventDefault();if(!rates||busy)return;setBusy(true);setError('');setSaved('');
    try{const next=await operationsRpc<Rates>('theft_bod_reward_settings',{p_unit:unit,p_version:rates.revision,p_standard:Number(standard),p_live:Number(live),p_enabled:enabled,p_food_drink:rates.food_drink_amount==null?null:Number(food)});
      populate(next);setSaved('Updated for new reports in this business unit.');}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  const changed=rates&&(Number(standard)!==rates.standard_amount||Number(live)!==rates.live_amount||enabled!==rates.live_enabled||(rates.food_drink_amount!=null&&Number(food)!==rates.food_drink_amount));
  return <details open={expanded||undefined} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
    <summary className="cursor-pointer font-semibold">Reward settings{rates?' · '+peso(rates.standard_amount)+' / '+peso(rates.live_amount):''}{rates?.food_drink_amount!=null?' · Food and drink '+peso(rates.food_drink_amount):''}</summary>
    {!unit?<p className="mt-3 text-sm">Select a business unit above to edit its rewards.</p>:<>
      {rates&&<form onSubmit={save} className="mt-3 space-y-3"><p className="text-sm">These amounts apply to new reports for the selected BU. Existing claims keep their original offer.</p>
      <div className="grid gap-3 sm:grid-cols-2"><label>Earlier theft incident (₱)<input className={inputClass} required type="number" min="1" max="2147483647" step="1" value={standard} onChange={e=>setStandard(e.target.value)}/></label>
      <label>Theft happening now, total (₱)<input className={inputClass} required type="number" min={Math.max(1,Number(standard)||1)} max="2147483647" step="1" value={live} onChange={e=>setLive(e.target.value)}/></label></div>
      {rates.food_drink_amount!=null && <label className="block">{foodDrinkLabel} (₱)
        <input className={inputClass} type="number" required step="1" min="1" max="2147483647" value={food} onChange={e=>setFood(e.target.value)} />
        <span className="mt-1 block text-sm font-normal">{foodDrinkDescription} One reward per verified incident, including live reports when enabled.</span>
      </label>}
      <label className="flex min-h-12 items-center gap-3 font-semibold"><input type="checkbox" role="switch" aria-label="Live reporting" className="h-5 w-5" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>Live reporting · {enabled?'On':'Off'}</label>
      <p className="text-sm">{enabled?'Happening Now reports send an urgent BOD alert.':'Only earlier incidents can be reported for this business unit.'}</p>
      <button className={primaryClass} disabled={busy||!changed}>{busy?'Saving…':'Save reward settings'}</button></form>}
      {!rates&&!error&&<p>Loading rates…</p>}{saved&&<p role="status">{saved}</p>}
      {error&&<p role="alert">{error} <button className={buttonClass} onClick={()=>setEpoch(v=>v+1)}>Reload rates</button></p>}</>}
  </details>;
}
