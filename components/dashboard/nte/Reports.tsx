import React,{useState} from 'react'
import {bucketFor,pipeline,names} from '../../../modules/nte/casePipeline'
import {age,stageDays,Case,category,Data,days,Drill,fmt,isOpen,mean,median,mine,oldest,ph,rate,Show,times} from './model'
type Props={data:Data;drill:Drill;show:Show}
export function Workload({data,drill,show}:Props){
 const roster=new Map(data.staff.map(s=>[s.id,s.name]))
 data.cases.forEach(c=>{if(c.hr)roster.set(c.hr,c.owner||'HR')})
 const rows=Array.from(roster,([id,name])=>{
  const all=data.cases.filter(c=>c.hr===id),open=all.filter(isOpen),mineNow=open.filter(mine)
  return {id,name,all,open,mineNow}
 }).sort((a,b)=>b.open.length-a.open.length)
 return <>
 <div className="nw-row"><h4>HR Accountability and Workload</h4><button className="nw-btn" onClick={()=>show({action:'bump',items:data.cases.filter(c=>c.staff_late&&isOpen(c)),onlyLate:true})} disabled={!data.cases.some(c=>c.staff_late&&isOpen(c))}>Bump all overdue HR actions</button></div>
 <small>Employee, evidence provider and approver waits are separated from HR actions. Handling time covers the current assignment through closure.</small>
 <div className="nw-scroll"><table className="nw-grid"><thead><tr>{['Assigned HR / units','Open','HR action','Waiting on others','Overdue HR','Longest HR wait','Unanswered','Blockers','Missed','Closed this month','Avg handling','Completion rate','Last activity','Actions'].map(h=><th key={h}>{h}</th>)}</tr></thead>
 <tbody>{rows.map(({id,name,all,open,mineNow})=>{
  const count=(k:string)=>all.filter(c=>category(c,k,data.today)).length
  const closed=all.filter(c=>!isOpen(c)),late=open.filter(c=>c.staff_late)
  return <tr key={id}><th><button className="nw-link" onClick={()=>drill('all',{person:id})}>{name}</button><small>{Array.from(new Set(open.map(c=>c.unit))).join(' · ')||'No open assignments'}</small></th>
   {['open','mine','other','staffLate','longest','pending','blocked','missed','month'].map(k=><td key={k}>{k==='longest'?days(oldest(mineNow.map(c=>({...c,days:age(c.responsible_since,data.today)})))):<button className="nw-count" onClick={()=>drill(k,{person:id})}>{count(k)}</button>}</td>)}
   <td>{days(mean(times(closed,c=>age(c.assigned_at,c.closed))))}</td><td>{rate(closed.length,all.length)}</td>
   <td>{fmt(all.map(c=>c.last_activity).sort().at(-1))}</td>
   <td><button className="nw-link" disabled={!open.length} onClick={()=>show({action:'bump',items:open})}>Bump staff</button><button className="nw-link" disabled={!late.length} onClick={()=>show({action:'bump',items:late,onlyLate:true})}>Bump overdue</button><button className="nw-link" onClick={()=>drill('open',{person:id})}>Reassign cases →</button></td>
  </tr>
 })}</tbody></table></div>
 <button className="nw-link" onClick={()=>drill('unassigned')}>Unassigned cases · {data.cases.filter(c=>isOpen(c)&&!c.hr).length} →</button>
 <Reports data={data}/>
 </>
}
const total=(rows:Case[],k:'bumps'|'blocks'|'misses'|'met'|'replies'|'reply_hours'|'commitments')=>rows.reduce((s,c)=>s+Number(c[k]||0),0)
function Reports({data}:{data:Data}){
 const [month,setMonth]=useState(data.today.slice(0,7)),[period,periodSet]=useState('all')
 const [from,start]=useState(''),[to,end]=useState(''),[owner,choose]=useState(''),[unit,bu]=useState(''),[stage,step]=useState(''),[party,setParty]=useState('')
 const quarter=(s:string)=>s.slice(0,4)+' Q'+Math.ceil(Number(s.slice(5,7))/3)
 const rows=data.cases.filter(c=>{
  const d=ph(c.created)
  return (!owner||owner===c.hr)&&(!unit||unit===c.bu)&&(!stage||stage===bucketFor(c))&&(!party||party===c.waiting_for)&&
   (period==='all'||!!d&&(period==='month'?d.startsWith(month):period==='quarter'?quarter(d)===quarter(month):(!from||d>=from)&&(!to||d<=to)))
 })
 const open=rows.filter(isOpen),closed=rows.filter(c=>!isOpen(c))
 const serve=times(rows,c=>age(c.sent,c.served)),decision=times(rows,c=>age(c.ready,c.decision_sent))
 const stats:Record<string,number|string>={
  'Opened':rows.length,'Completed':closed.length,'Unresolved':open.length,'Avg to serve':days(mean(serve)),'Median to serve':days(median(serve)),
  'Avg to issue decision':days(mean(decision)),'Median to issue decision':days(median(decision)),
  'Avg resolution':days(mean(times(closed,c=>age(c.created,c.closed)))),
  'Completed within target':rate(closed.filter(c=>c.on_target===true).length,closed.filter(c=>c.on_target!=null).length),
  'Average reply':total(rows,'replies')?(total(rows,'reply_hours')/total(rows,'replies')).toFixed(1)+' h':'—',
  'Management bumps':total(rows,'bumps'),'Unanswered':open.filter(c=>c.unanswered).length,'Missed commitments':total(rows,'misses'),
  'Commitments met':rate(total(rows,'met'),total(rows,'met')+total(rows,'misses')),
  'Blockers reported':total(rows,'blocks'),'Longest open':days(oldest(open)),
  ...Object.fromEntries([7,15,30].map(n=>['In step > '+n+' days',open.filter(c=>(stageDays(c,data.today)??0)>n).length]))
 }
 const choices=Array.from(new Set(data.cases.map(c=>c.waiting_for)))
 return <details className="nw-line"><summary>Performance and turnaround reports</summary><small>These metrics start at NTE creation. Pre-notice incidents are shown under Case stages.</small>
  <div className="nw-form">
   <label>Business unit<select value={unit} onChange={e=>bu(e.target.value)}><option value="">All units</option>{data.units?.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
   <label>Assigned HR<select value={owner} onChange={e=>choose(e.target.value)}><option value="">All staff</option>{data.staff?.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
   <label>Responsible party<select value={party} onChange={e=>setParty(e.target.value)}><option value="">All parties</option>{choices.map(v=><option key={v}>{v}</option>)}</select></label>
   <label>Kanban stage<select value={stage} onChange={e=>step(e.target.value)}><option value="">All stages</option>{pipeline.filter(([k])=>k!=='ir-review').map(([k,v])=><option key={k} value={k}>{v}</option>)}<option value="awaiting-service">{names['awaiting-service']}</option></select></label>
   <label>Opened in<select value={period} onChange={e=>periodSet(e.target.value)}><option value="all">All dates</option><option value="month">Month</option><option value="quarter">Quarter</option><option value="custom">Custom dates</option></select></label>
   {period==='custom'?<><label>From<input type="date" value={from} onChange={e=>start(e.target.value)}/></label><label>To<input type="date" value={to} onChange={e=>end(e.target.value)}/></label></>:period!=='all'&&<label>{period==='quarter'?quarter(month):'Month'}<input type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label>}
  </div>
  <div className="nw-stats nw-section">{Object.entries(stats).map(([key,v])=><div key={key} className="nw-stat">{key}<strong>{v}</strong></div>)}</div>
  <h5 style={{marginTop:18}}>Current waiting time by responsible party</h5>
  <small>Current step only. Missing milestone dates are excluded from averages. Targets are internal and apply separately to each step. Commitment rates include documented completions and misses. Open promises and revisions before the due date are excluded.</small>
  <div className="nw-scroll"><table><thead><tr><th>Responsible party</th><th>Cases</th><th>Average wait</th><th>Longest wait</th></tr></thead><tbody>
   {choices.map(v=>{const group=open.filter(c=>c.waiting_for===v),values=times(group,c=>age(c.responsible_since,data.today));return group.length?<tr key={v}><td>{v}</td><td>{group.length}</td><td>{days(mean(values))}</td><td>{days(values.length?Math.max(...values):undefined)}</td></tr>:null})}
  </tbody></table></div>
 </details>
}
