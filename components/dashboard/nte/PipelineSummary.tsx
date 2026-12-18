import React,{useMemo,useState} from 'react'
import {Link} from 'react-router-dom'
import {pipeline,names,type Bucket} from '../../../modules/nte/casePipeline'
import {age,category,days,fmt,irRef,pipelineRows,type Case,type Data,type Drill,type Incident,type PipelineRow,type Show} from './model'

type Props={data:Data;drill:Drill;show:Show}
const longest=(rows:PipelineRow[])=>rows.reduce<number|undefined>((n,row)=>row.days==null?n:Math.max(n??0,row.days),undefined)
const tone=(key:Bucket)=>key==='closed'?'green':key==='awaiting-service'||key==='nod-drafted-on-hold'?'amber':
 key==='pending-resolution'?'red':key==='nte-sent'?'blue':'violet'
const open=(row:PipelineRow)=>row.lane!=='closed'

export function PipelineSummary({data,drill,show}:Props){
 const rows=useMemo(()=>pipelineRows(data),[data])
 const [selected,setUnit]=useState('')
 const staff=data.mode==='staff'
 const pending=rows.filter(open)
 const waiting=rows.filter(c=>c.lane==='awaiting-service')
 const view=(lane:Bucket|''='',unit='')=>drill(lane==='closed'?'closed':'pipelineOpen',{lane,unit})
 const units=new Map(data.units?.map(u=>[u.id,u.name]))
 rows.forEach(r=>units.set(r.bu,r.unit))
 const grouped=Array.from(units,([id,name])=>{
   const all=rows.filter(r=>r.bu===id)
   return {id,name,all,active:all.filter(open)}
 }).sort((a,b)=>b.active.length-a.active.length||a.name.localeCompare(b.name))
 const current=grouped.find(u=>u.id===selected)
 const assigned:Case[]=current?.active.flatMap(row=>row.notice?[row.notice]:[])||[]
 const late=assigned.filter(c=>c.overdue)
 function cell(unit:string,id:string,items:PipelineRow[],code:Bucket){
   const list=items.filter(r=>r.lane===code)
   const oldest=longest(list)
   if(!list.length)return <span className="nw-dim">—</span>
   const highlight=code==='closed'||list.some(r=>r.late)
   return <button className={highlight?'nw-chip':''} style={highlight?{color:'var(--'+tone(code)+')'}:{}}
     aria-label={unit+' · '+names[code]+' · '+list.length} onClick={()=>view(code,id)}>
     {list.length}{code!=='closed'&&<span style={{fontWeight:450}}> · {oldest==null?'—':oldest+'d'}</span>}
   </button>
 }
 return <div className="nw-section">
   <div className="nw-row">
    <h4>{staff?'My case stages':'Case stages'}</h4>
    <div className="nw-links">
      <button className="nw-count" onClick={()=>view()}>{pending.length} open</button>
      <Link className="nw-link" to="/feedback/cases">Open Kanban →</Link>
    </div>
   </div>
   <div className="nw-pipeline">
     {pipeline.map(([code,name],i)=>{
       const list=rows.filter(row=>row.lane===code)
       const hi=longest(list)
       const overdue=list.filter(r=>r.late).length
       return <button type="button" key={code} className="nw-lane" aria-label={name+' · '+list.length}
           style={{'--lane':'var(--'+tone(code)+')'} as React.CSSProperties} onClick={()=>view(code)}>
         <span><b>{String(i+1).padStart(2,'0')}</b>{name}</span>
         <strong>{list.length}</strong>
         <small>{code==='closed'?'All closed':!list.length?'None pending':hi==null?'Date unavailable':'Oldest '+days(hi)}{overdue?' · '+overdue+' overdue':''}</small>
       </button>
     })}
   </div>
   <div className="nw-waiting">
     <button className="nw-count" onClick={()=>view('awaiting-service')}>Awaiting service · {waiting.length} →</button>
     <small>Included in open cases. Only confirmed service counts under NTE Served.</small>
   </div>
   {!staff&&<>
     <div className="nw-row nw-section"><h4>Pending by business unit</h4>
       <div className="nw-links">{(['late','unassigned','pending','missed','blocked'] as const).map(k=>
         <button className="nw-count" key={k} onClick={()=>drill(k)}>{data.cases.filter(c=>category(c,k,data.today)).length} {({late:'overdue NTEs',unassigned:'unassigned NTEs',pending:'unanswered',missed:'missed',blocked:'blocked'})[k]}</button>)}</div>
     </div>
     <small>Case count · Oldest recorded wait in this stage. Select a unit for staff and actions. Closed cases are excluded from open totals.</small>
     <div className="nw-scroll" role="region" aria-label="Pending by business unit" tabIndex={0}>
       <table className="nw-grid nw-bu"><thead><tr>
         <th>Business unit</th><th>Open</th>{pipeline.map(([k,l])=><th key={k}>{l}</th>)}
         <th>Overdue NTEs</th><th>Assigned HR</th><th>Actions</th>
       </tr></thead><tbody>
         {grouped.map(({id,name,all,active})=>{
           const notices=active.flatMap(row=>row.notice?[row.notice]:[])
           const owners=Array.from(new Set(notices.map(n=>n.owner||'Unassigned')))
           const awaiting=active.filter(r=>r.lane==='awaiting-service')
           return <tr key={id}>
            <th><button className="nw-link" onClick={()=>setUnit(id)}>{name}</button></th>
            <td><button className="nw-count" onClick={()=>view('',id)}>{active.length}</button></td>
            {pipeline.map(([code])=><td key={code}>{cell(name,id,all,code)}
              {code==='nte-sent'&&!!awaiting.length&&<div className="nw-await"><small>To serve</small>{cell(name,id,all,'awaiting-service')}</div>}
            </td>)}
            <td><button onClick={()=>drill('late',{unit:id})}>{notices.filter(c=>c.overdue).length}</button></td>
            <td className="wrap"><button onClick={()=>setUnit(id)}>{owners.join(' · ')||'—'}</button></td>
            <td><button className="nw-link" onClick={()=>setUnit(id)}>Actions →</button></td>
           </tr>
         })}
       </tbody></table>
     </div>
     {current&&<div className="nw-box">
      <div className="nw-row"><b>{current.name} · Assigned HR</b><button className="nw-link" onClick={()=>setUnit('')}>Close</button></div>
      <div className="nw-links">{Array.from(new Set(assigned.map(c=>c.hr))).map(id=>
       <button key={id||'none'} className="nw-link" onClick={()=>drill(id?'open':'unassigned',{unit:selected,person:id||''})}>
         {assigned.find(c=>c.hr===id)?.owner||'Unassigned'} · {assigned.filter(c=>c.hr===id).length}
       </button>)}</div>
      <div className="nw-links"><button className="nw-btn" onClick={()=>view('',selected)}>View cases</button>
       <button className="nw-btn" onClick={()=>drill('blocked',{unit:selected})}>View blockers</button>
       <button className="nw-btn" disabled={!late.length} onClick={()=>show({action:'bump',items:late,onlyLate:true})}>Bump overdue in this unit</button>
      </div>
     </div>}
     <div className="nw-row nw-line"><button className="nw-link" onClick={()=>drill('today')}>{data.cases.filter(c=>category(c,'today',data.today)).length} NTEs due today</button>
       <button className="nw-link" onClick={()=>drill('open')}>Review follow-ups →</button></div>
   </>}
 </div>
}

export function IncidentLinks({rows,data}:{rows:Incident[];data:Data}){
 const [expanded,expand]=useState(false)
 if(!rows.length)return null
 return <div className="nw-box">
   <h5>Incident reports · {rows.length}</h5>
   <small>Open the original report to review or assign it. NTE reminders begin once a notice exists.</small>
   {(expanded?rows:rows.slice(0,10)).map(r=><div key={r.id+':'+r.slot} className="nw-row nw-line">
     <Link className="nw-link" to={'/feedback/cases?action=open_ir&caseId='+r.id+(r.slot?'&slot='+r.slot:'')}>{irRef(r)} →</Link>
     <div>{r.unit||data.units?.find(u=>u.id===r.bu)?.name||'Unspecified business unit'}<small>{r.owner||'Unassigned'} · {r.status}</small></div>
     <span>{fmt(r.created)}{!['Closed','Rejected','NoAction','Converted'].includes(r.status)&&<small>{days(age(r.created,data.today))}</small>}</span>
   </div>)}
   {rows.length>10&&<button className="nw-link" onClick={()=>expand(!expanded)}>{expanded?'Show fewer':'Show all '+rows.length}</button>}
 </div>
}
