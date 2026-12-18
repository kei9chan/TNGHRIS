import React, {useRef} from 'react'
import type {PipelineStage} from '../../types'
import type {BoardItem} from '../../modules/nte/casePipeline'
import KanbanColumn from './KanbanColumn'

interface Props {
  reports: BoardItem[]
  stages: PipelineStage[]
  onCardClick: (report:BoardItem)=>void
  filter?:string
}

// Case moves require the actual workflow action. Local drag-and-drop used to
// change the parent report in memory and lose the change on refresh.
export default function KanbanBoard({reports,stages,onCardClick,filter}:Props){
  const scroller=useRef<HTMLDivElement>(null)
  const columns=filter?stages.filter(s=>s.code===(filter==='awaiting-service'?'nte-sent':filter)):stages
  const jump=(index:number)=>{
    const el=scroller.current?.children[index] as HTMLElement|undefined
    el?.scrollIntoView({inline:'start',block:'nearest'})
    el?.focus({preventScroll:true})
  }
  return <section aria-label="Case stages" className="min-w-0 max-w-full">
    {!filter&&<nav aria-label="Jump to stage" className="mb-4 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2">
      {columns.map((stage,i)=><button key={stage.id} onClick={()=>jump(i)} className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-violet-400 focus-visible:ring-2 focus-visible:ring-violet-500">
        <span className="font-bold tabular-nums text-violet-700 dark:text-violet-300">{String(i+1).padStart(2,'0')}</span>
        <span>{stage.name}</span>
      </button>)}
    </nav>}
    <div ref={scroller} className="flex gap-4 items-start overflow-x-auto overscroll-x-contain pb-6 snap-x snap-proximity">
      {columns.map(stage=><KanbanColumn key={stage.id} stage={stage} onCardClick={onCardClick}
        reports={reports.filter(r=>r.pipelineStage===stage.code)} />)}
    </div>
  </section>
}
