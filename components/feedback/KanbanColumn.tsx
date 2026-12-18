import React,{useState} from 'react'
import type {PipelineStage} from '../../types'
import type {BoardItem} from '../../modules/nte/casePipeline'
import KanbanCard from './KanbanCard'

type Rows={reports:BoardItem[]; onCardClick:(report:BoardItem)=>void}
function Cards({reports,onCardClick}:Rows){
  const [expanded,expand]=useState(false)
  return <div className="space-y-3">
    {(expanded?reports:reports.slice(0,5)).map(report=><KanbanCard key={report.id} report={report} onCardClick={onCardClick}/>)}
    {reports.length>5&&<button onClick={()=>expand(!expanded)} aria-expanded={expanded}
      className="w-full rounded-lg p-2 font-medium text-sm text-violet-700 dark:text-violet-200 hover:underline">
      {expanded?'Show fewer':'Show '+(reports.length-5)+' more'}
    </button>}
  </div>
}
export default function KanbanColumn({stage,reports,onCardClick}:Rows&{stage:PipelineStage}){
  const waiting=reports.filter(r=>r.caseBucket==='awaiting-service')
  const placed=reports.filter(r=>r.caseBucket!=='awaiting-service')
  return <section tabIndex={-1} aria-label={stage.name} className="w-72 max-w-[92%] flex-none snap-start rounded-2xl bg-slate-100 dark:bg-slate-800/70 p-3 min-h-[16rem] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500">
    <div className="flex min-h-[3rem] items-center gap-2 mb-3">
      <h3 className="flex-1 text-base font-bold leading-tight text-slate-800 dark:text-slate-100">{stage.name}</h3>
      <span className="bg-violet-100 dark:bg-violet-900 text-violet-800 dark:text-violet-100 tabular-nums rounded-full px-2.5 py-1 text-sm font-bold">{placed.length}</span>
    </div>
    <Cards reports={placed} onCardClick={onCardClick}/>
    {!placed.length&&<p className="text-center text-slate-500 dark:text-slate-400 text-sm py-5">{waiting.length?'No confirmed service':'No cases'}</p>}
    {waiting.length>0&&<div className="border-t border-amber-400/60 mt-3 pt-3">
      <h4 className="text-sm font-bold text-amber-800 dark:text-amber-300">Awaiting service · {waiting.length}</h4>
      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 mb-3">Excluded from the served count until confirmed.</p>
      <Cards reports={waiting} onCardClick={onCardClick}/>
    </div>}
  </section>
}
