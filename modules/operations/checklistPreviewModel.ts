import type {OpsAssignment,OpsContent,OpsItem,OpsTemplate,OpsVersion} from './types';
import {assignmentTitle, formatDue} from './presentation';

export interface EmployeePreview {
  content: OpsContent;
  items: OpsItem[];
  source: string;
  context?: string;
  maintenance?: boolean;
}

export function assignedPreview(a:OpsAssignment):EmployeePreview {
  const base=a.content.instructions?.trim()||'', extra=a.instructions?.trim()||'';
  return {
    content:{...a.content,title:assignmentTitle(a),instructions:extra.includes(base)?extra:base.includes(extra)?base:[base,extra].filter(Boolean).join('\n')},
    items:(a.execution?.items??a.items).map(({id,ordinal,snapshot,required,response_type})=>({id,ordinal,snapshot,required,response_type})),
    source:`Assigned version ${a.version}`, context:[a.unit_name,a.members?.length?a.members.map(m=>m.name).join(', '):a.assignee_name,a.content.flexible_timing?'Flexible timing':`Due ${formatDue(a.due_at)}`].filter(Boolean).join(' · '),
    maintenance:!!a.maintenance
  };
}
export const publishedPreview=(v:OpsVersion):EmployeePreview=>({content:v.content,items:v.items,source:`Published version ${v.version}`});
export function draftPreview(content:OpsContent,templates:OpsTemplate[]):EmployeePreview {
  const versions=new Map(templates.flatMap(t=>t.versions.map(v=>[v.id,v.content] as const)));
  return {content,source:'Draft',items:(content.items||[]).map((item,i)=>({
    ...item,id:'draft-'+i,ordinal:i,
    snapshot:{...(item.snapshot||(item.task_version_id&&versions.get(item.task_version_id))||{title:'Linked task unavailable'}),...item.rules}
  }))};
}
