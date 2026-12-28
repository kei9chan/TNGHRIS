import React,{useEffect,useState} from 'react';
import {supabase} from '../../services/supabaseClient';

type Notice={id?:string;revision?:number;title:string;holiday_date:string;scope:string;category:string;source_note:string;units:string[];state:string};
type Branch={id:string;name:string};
const blank:Notice={title:'',holiday_date:'',scope:'National',category:'Regular',source_note:'',units:[],state:'Draft'};
const input='mt-1 block w-full rounded-lg border border-slate-400/50 bg-white p-2 dark:bg-slate-900';
const btn='min-h-10 rounded-lg border border-slate-400/50 px-3 font-semibold disabled:opacity-50';
export function StaffHolidays(){
 const [list,set]=useState<{branches:Branch[];events:Notice[]}>();
 const [form,edit]=useState<Notice>(blank),[busy,lock]=useState(false),[message,notify]=useState('');
 const [error,fail]=useState('');
 async function load(change:Notice|null=null){
  if(busy)return;
  lock(true);fail('');notify('');
  try{
   const {data,error}=await supabase.rpc('staff_calendar_admin',{p_edit:change});
   if(error?.code==='42501'){set(undefined);fail('');return;}
   if(error||!data)throw Error(error?.code==='23505'?'This holiday is already published.':error?.message||'Calendar unavailable.');
   set(data);edit(blank);
   if(change)notify(change.state==='Draft'?'Draft saved.':change.state==='Published'?'Published to employee dashboards.':'Withdrawn from employee dashboards.');
  }catch(e){fail((e as Error).message);}
  finally{lock(false);}
 }
 useEffect(()=>{void load()},[]);
 if(!list&&!error)return null;
 const audience=(n:Notice)=>n.units.length?list?.branches.filter(b=>n.units.includes(b.id)).map(b=>b.name).join(', '):'All branches';
 const valid=!!(form.title.trim()&&form.source_note.trim()&&form.holiday_date&&(form.scope!=='Local'||form.units.length));
 function publish(n:Notice){
  if(window.confirm('Publish '+n.title+' on '+n.holiday_date+' to '+audience(n)+'?'))void load({...n,state:'Published'});
 }
 return <section className="space-y-3 rounded-xl border border-violet-400/40 bg-white p-4 text-sm dark:bg-slate-800">
  <h2 className="text-lg font-bold">Employee holiday calendar</h2>
  <p>Only published notices appear on dashboards. This panel does not change shifts, pay or attendance.</p>
  {error&&<p role="alert">{error} <button className="underline" onClick={()=>void load()}>Reload</button></p>}
  {message&&<p role="status">{message}</p>}
  {list&&<fieldset disabled={busy} className="min-w-0 space-y-3">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
     <label>Holiday name<input className={input} value={form.title} maxLength={100} onChange={e=>edit({...form,title:e.target.value})}/></label>
     <label>Date<input className={input} type="date" value={form.holiday_date} onChange={e=>edit({...form,holiday_date:e.target.value})}/></label>
     <label>Scope<select className={input} value={form.scope} onChange={e=>edit({...form,scope:e.target.value,units:[],category:e.target.value==='Company'?'Company':'Regular'})}>{['National','Local','Company'].map(x=><option key={x}>{x}</option>)}</select></label>
     <label>Classification<select className={input} value={form.category} onChange={e=>edit({...form,category:e.target.value})}>{['Regular','Special non-working','Special working','Company'].map(x=><option key={x}>{x}</option>)}</select></label>
    </div>
    {form.scope!=='National'&&<div><strong>{form.scope==='Local'?'Select affected branches (required)':'Select branches or leave empty for all'}</strong>
     <div className="grid gap-2 py-2 sm:grid-cols-2">{list.branches.map(b=><label key={b.id}><input type="checkbox" checked={form.units.includes(b.id)} onChange={e=>edit({...form,units:e.target.checked?[...form.units,b.id]:form.units.filter(id=>id!==b.id)})}/> {b.name}</label>)}</div></div>}
    <label className="block">Official notice or internal reference (HR only)<input className={input} value={form.source_note} maxLength={300} onChange={e=>edit({...form,source_note:e.target.value})}/></label>
    <p>Audience · {form.scope==='Local'&&!form.units.length?'Choose a branch':audience(form)}</p>
    <div className="flex flex-wrap gap-2">
     <button className={btn} disabled={!valid} onClick={()=>void load({...form,state:'Draft'})}>Save draft</button>
     <button className={btn+' bg-violet-700 text-white'} disabled={!valid} onClick={()=>publish(form)}>Publish to dashboards</button>
     <button className={btn} onClick={()=>edit(blank)}>Clear</button>
    </div>
    <div className="max-h-72 overflow-auto">{list.events.map(n=><div key={n.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-3">
     <div><strong>{n.holiday_date} · {n.title} · {n.state}</strong><p>{n.scope} · {n.category} · {audience(n)}</p><p className="break-all text-xs">{n.source_note}</p></div>
     {n.state==='Published'?<button className={btn} onClick={()=>{if(window.confirm('Withdraw '+n.title+' from employee dashboards?'))void load({...n,state:'Withdrawn'});}}>Withdraw</button>:
     <button className={btn} onClick={()=>edit(n)}>Edit</button>}
    </div>)}</div>
  </fieldset>}
 </section>;
}
