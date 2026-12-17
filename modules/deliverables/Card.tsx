import React, {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {request} from './model';

type Home = {manager:boolean; open:number; late:number; escalations:number};
export default function DeliverablesCard(_props:{key?:string}) {
  const [home,setHome]=useState<Home|null>(null);
  useEffect(()=>{
    let cancelled=false;
    const refresh=()=>{if (!document.hidden) request<Home>('home').then(x=>{if (!cancelled) setHome(x);}).catch(()=>{});};
    refresh();
    const timer=window.setInterval(refresh,90000);
    window.addEventListener('focus',refresh);
    return ()=>{cancelled=true;window.clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[]);
  if (!home || !(home.manager || home.open || home.escalations)) return null;
  return <section className="my-3 flex flex-wrap items-center gap-3 rounded-xl border border-violet-200 bg-white p-4 text-sm dark:bg-slate-800 dark:text-white dark:border-slate-700">
    <strong>Deliverables</strong>
    {(home.open>0 || home.escalations>0) && <Link className="font-medium underline" to="/deliverables?view=mine">
      {home.open} updates due{home.late>0 && ' · '+home.late+' overdue'}{home.escalations>0 && ' · '+home.escalations+' escalated'}
    </Link>}
    {home.manager && <Link to="/deliverables" className="ml-auto font-semibold text-violet-700 dark:text-violet-300">Monitor team →</Link>}
  </section>;
}
