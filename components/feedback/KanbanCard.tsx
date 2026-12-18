import React from 'react'
import type {BoardItem} from '../../modules/nte/casePipeline'
import {formatIRDisplayId,formatNTEDisplayId} from '../../utils/formatCaseId'

type Props={report:BoardItem;onCardClick:(item:BoardItem)=>void}
export default function KanbanCard({report:r,onCardClick}:Props){
  const ir=formatIRDisplayId(r.caseNumber)||r.id.split('_VIRTUAL_')[0]
  const ref=r.notice?(formatNTEDisplayId(r.notice.nteNumber)||r.notice.id):ir
  const tone=r.caseBucket==='awaiting-service'||r.caseBucket==='nod-drafted-on-hold'
    ?'bg-amber-50 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200'
    :r.caseBucket==='closed'?'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200'
    :'bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-200'
  const date=r.notice?.hearingDetails?.date
  return <button type="button" onClick={()=>onCardClick(r)} className="w-full text-left break-words bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 p-4 hover:border-violet-400 focus-visible:ring-2 focus-visible:ring-violet-500">
    <span className="block font-mono text-xs text-slate-500 dark:text-slate-400">{ref}</span>
    <span className="mt-2 block text-sm font-bold text-slate-900 dark:text-slate-100">{r.involvedEmployeeNames.join(', ')||r.category}</span>
    <span className="block text-xs text-slate-600 dark:text-slate-300 mt-1">{[r.businessUnitName,r.category].filter(Boolean).join(' · ')}</span>
    <span className={'mt-3 inline-block text-xs leading-5 font-semibold px-2 py-0.5 rounded-lg '+tone}>{r.caseNote}</span>
    {date&&r.caseBucket==='scheduled-hearing'&&<span className="block text-sm mt-2 text-amber-700 dark:text-amber-300">{new Date(date).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</span>}
    <span className="block border-t border-slate-200 dark:border-slate-700 pt-2 mt-3 text-xs text-slate-600 dark:text-slate-300">
      {r.assignedToName||'Unassigned'} · {new Date(r.dateTime).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Manila'})}
    </span>
  </button>
}
