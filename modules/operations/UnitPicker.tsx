import {useInactiveBusinessUnits} from '../../hooks/useInactiveBusinessUnits';
import React from 'react';
type Props={units:{id:string;name:string}[];value:string;onChange:(id:string)=>void};
export default function UnitPicker({units,value,onChange}:Props){
  const {inactive,error} = useInactiveBusinessUnits();
  const [history,setHistory] = React.useState(false);
  const visible = units.filter(u=>inactive && (history || u.id===value || !inactive.includes(u.id)));
  return <fieldset className="min-w-0 flex-1">
    <legend className="mb-2 text-xs font-semibold uppercase tracking-widest text-slate-500 dark:text-slate-400">Business unit</legend>
    <select aria-label="Business unit" value={value} onChange={e=>onChange(e.target.value)} className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100 md:hidden">
      {[{id:'',name:'All workspaces'},...visible].map(u=><option key={u.id} value={u.id}>{u.name}{inactive?.includes(u.id)?' (inactive)':''}</option>)}
    </select>
    <div className="hidden grid-cols-2 gap-2 md:grid xl:grid-cols-4">{[{id:'',name:'All workspaces'},...visible].map(u=>{
      const selected=u.id===value;
      return <button key={u.id} type="button" aria-pressed={selected} onClick={()=>onChange(u.id)}
        className={'min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold focus-visible:outline-violet-500 '+(selected?'border-violet-700 bg-violet-700 text-white':'border-slate-200 bg-white hover:border-violet-400 dark:border-slate-600 dark:bg-slate-800')}>
        {selected&&<span aria-hidden="true">✓ </span>}{u.name}{inactive?.includes(u.id)?' (inactive)':''}
      </button>;
    })}</div>
    {units.some(u=>inactive?.includes(u.id))&&<button type="button" className="mt-2 text-xs underline" aria-expanded={history} onClick={()=>setHistory(!history)}>{history?'Hide inactive units':'Show inactive units'}</button>}
    {error&&<p role="alert">{error}</p>}
  </fieldset>;
}
