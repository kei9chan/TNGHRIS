import React,{useEffect,useState} from 'react';
import {supabase} from '../../services/supabaseClient';
import {inputClass} from '../operations/ui';

type Match = {id:string; name:string; code:string; home_unit:string|null};
export default function UploaderSearch({unit,onChange}:{unit:string;onChange:(id:string)=>void}) {
  const [query,setQuery] = useState('');
  const [matches,setMatches] = useState<Match[]>([]);
  const [status,setStatus] = useState('');
  useEffect(()=>{
    let current = true;
    const term = query.trim();
    if (term.length < 2) return;
    const timer = window.setTimeout(async()=>{
      const {data,error} = await supabase.rpc('inventory_uploader_search',{p_unit:unit,p_search:term});
      if (!current) return;
      setMatches(error?[]:data as Match[]);
      setStatus(error?.message || (data?.length?'':'No active employees found.'));
    },250);
    return ()=>{current=false;window.clearTimeout(timer);};
  },[query,unit]);
  return <div className="mt-3 space-y-2">
    <label className="block text-sm">Search employees across TNG
      <input className={inputClass} value={query} type="search" placeholder="Enter at least 2 letters or employee code characters"
        onChange={e=>{setQuery(e.target.value);setMatches([]);setStatus(e.target.value.trim().length>=2?'Searching…':'');onChange('');}}/>
    </label>
    {status&&<p role="status">{status}</p>}
    {matches.length>0&&<label className="block text-sm">Matching employees
      <select className={inputClass} defaultValue="" onChange={e=>onChange(e.target.value)}>
        <option value="">Choose an employee</option>
        {matches.map(person=><option key={person.id} value={person.id}>{person.name} · {person.code} · {person.home_unit||'No home unit'}</option>)}
      </select></label>}
  </div>;
}
