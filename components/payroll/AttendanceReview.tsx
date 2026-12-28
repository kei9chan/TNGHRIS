import React,{useEffect,useState} from 'react';
import {supabase} from '../../services/supabaseClient';

type Day={date:string;planned:number;reported:number;excused:number;slots:number;commitment:number|null;verified:number;spend:number|null;period:'past'|'today'|'future'};
const money=(v:number|null)=>v===null?'Unknown':v.toLocaleString('en-PH',{style:'currency',currency:'PHP'});
const gap=(d:Day)=>d.period==='past'?Math.max(0,d.planned-d.reported-d.excused):0;
const issue=(d:Day)=>d.period==='past'&&(gap(d)>0||d.slots!==d.verified||d.commitment===null||d.verified>0&&(d.spend===null||d.spend!==d.commitment));
export default function AttendanceReview({from,to,unit,dept}:{from:string;to:string;unit:string;dept:string}){
 const [rows,set]=useState<Day[]|null>(null),[failed,fail]=useState(false),[only,filter]=useState(false),[attempt,retry]=useState(0);
 const valid=!!from&&!!to&&from<=to&&Date.parse(to)-Date.parse(from)<=92*86400000;
 useEffect(()=>{
  if(!unit||!valid)return;
  let live=true;
  set(null);fail(false);
  async function read(){
   try{
    const {data,error}=await supabase.rpc('manpower_attendance_review',{p_from:from,p_to:to,p_unit:unit,p_dept:dept||null});
    if(error||!Array.isArray(data))throw Error();
    if(live)set(data);
   }catch{if(live)fail(true)}
  }
  void read();return ()=>{live=false};
 },[attempt,from,to,unit,dept,valid]);
 const past=(rows||[]).filter(d=>d.period==='past');
 const sum=(key:'slots'|'verified'|'planned'|'reported')=>past.reduce((n,d)=>n+d[key],0);
 const total=(key:'commitment'|'spend')=>past.some(d=>d[key]===null&&(key==='commitment'||d.verified>0))?null:past.reduce((n,d)=>n+(d[key]??0),0);
 const visible=(rows||[]).filter(d=>only?issue(d):d.planned||d.slots||d.verified);
 return <section className="rounded-xl border border-slate-400/40 p-4 text-sm space-y-4">
 <div className="flex flex-wrap justify-between gap-2"><h2 className="font-bold text-lg">Published shifts vs attendance</h2>
 <button type="button" className="rounded-lg border px-3 py-2" disabled={!unit||!valid} onClick={()=>retry(a=>a+1)}>Refresh review</button></div>
 <p>Uses dates, business unit and department only. Counts one clock-in per scheduled person per Manila date. A missing clock-in needs review and does not establish absence.</p>
 {!unit?<p>Select a business unit above.</p>:!valid?<p>Choose up to 93 consecutive days.</p>:failed?<p role="alert">Review unavailable. Check access or refresh.</p>:!rows?<p role="status">Checking attendance…</p>:!rows.length?<p>No accessible records for this selection.</p>:<>
 {!!past.length&&<><h3 className="font-semibold">Completed dates · {past.filter(issue).length} days to review</h3>
 <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{[
 ['Clocked in / published',sum('reported')+' / '+sum('planned')],
 ['Missing clock-ins to review',past.reduce((n,d)=>n+gap(d),0)],
 ['Approved on-call slots',sum('slots')+' · '+money(total('commitment'))],
 ['Verified replacements',sum('verified')?sum('verified')+' · '+money(total('spend')):'No verification']
 ].map(([label,value])=><div className="rounded-lg bg-indigo-50 p-3 text-indigo-950 dark:bg-indigo-950 dark:text-indigo-100" key={label}><div>{label}</div><strong className="text-lg">{value}</strong></div>)}</div></>}
 <p>Approved slots are plans. Verified replacement costs cover linked records only and may be partial. Department views exclude ambiguous replacement matches. These figures do not determine pay.</p>
 <label className="flex gap-2"><input type="checkbox" checked={only} onChange={e=>filter(e.target.checked)}/>Show only completed dates needing review</label>
 {!visible.length&&<p>{only?'No flagged dates.':'No published shifts or on-call activity in view.'}</p>}
 <div className="grid gap-3 lg:grid-cols-2">{visible.map(d=><article key={d.date} className="rounded-xl border border-slate-400/40 p-3 space-y-1">
 <div className="flex flex-wrap justify-between gap-1"><b>{d.date}</b><span>{d.period==='future'?'Upcoming':d.period==='today'?'In progress':issue(d)?'Review':'Completed'}</span></div>
 <p>{d.planned} published shifts{d.period!=='future'&&' · '+d.reported+' clocked in · '+d.excused+' on leave or off duty without a clock-in'}</p>
 {gap(d)>0&&<p className="rounded bg-amber-100 p-1 text-amber-950">{gap(d)} missing clock-ins to review</p>}
 {!!(d.slots||d.verified)&&<><p>Approved on-call · {d.slots} slots · {money(d.commitment)}</p>
 {d.period!=='future'&&<p>Verified replacements · {d.verified?d.verified+' · '+money(d.spend):'Unverified'}</p>}
 {d.period==='past'&&d.slots!==d.verified&&<p>Check the difference between approved slots and verified replacements.</p>}
 {d.period==='past'&&d.slots===d.verified&&d.verified>0&&d.spend!==null&&d.commitment!==null&&<p>Verified cost minus approved cost · {money(d.spend-d.commitment)}</p>}</>}
 </article>)}</div></>}
 </section>
}