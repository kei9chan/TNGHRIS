import type { IncidentReport, NTE, PipelineStage, Resolution } from '../../types'

// These codes are already used by incident processing, approvals and existing links.
// The labels describe a case. They never authorize a workflow transition.
export const pipeline = [
  ['ir-review', 'Incident Report'],
  ['nte-for-approval', 'NTE for Approval'],
  ['nte-sent', 'NTE Served'],
  ['hr-review-response', 'HR Review (Response)'],
  ['scheduled-hearing', 'Scheduled Hearing'],
  ['bod-gm-approval', 'BOD/GM Approval'],
  ['nod-drafted-on-hold', 'NOD Drafted (On Hold)'],
  ['pending-resolution', 'Pending Resolution'],
  ['resolution', 'Resolution Acknowledgement'],
  ['closed', 'Closed'],
] as const
export type Lane = typeof pipeline[number][0]
export type Bucket = Lane | 'awaiting-service'
export const names = Object.fromEntries([...pipeline, ['awaiting-service','Awaiting service']]) as Record<Bucket,string>
export const boardStages: PipelineStage[] = pipeline.map(([code,name],i)=>({code,name,id:code,isLocked:true,sort_order:i+1}))
export const terminalIR = (s:string) => ['Closed','NoAction','Converted','Rejected'].includes(s)

export interface NoticeState {
  status:string
  stage?:string
  served?:unknown
  receipt_recorded_at?:unknown
  reply?:unknown
  window_closed?:unknown
  ready?:unknown
  prepared?:unknown
  nod_status?:string
  decision_sent?:unknown
  delivered?:unknown
  personal?:boolean
  limited?:boolean
  hr?:string
  owner?:string
}

// A separate count under the service column keeps an issued but unserved notice
// visible without counting it as successful service.
export function bucketFor(n:NoticeState):Bucket {
  const d=n.nod_status
  if(n.status==='Closed'||n.status==='Rejected'||n.stage==='closed'||d==='Closed')return 'closed'
  if(n.limited)return 'awaiting-service'
  if(d==='Pending Approval')return 'bod-gm-approval'
  if(n.delivered||d==='Acknowledged'||n.stage==='implementation')return 'pending-resolution'
  if(n.decision_sent||d==='Pending Acknowledgement'||d==='Issued')return 'resolution'
  if(d==='Approved')return 'pending-resolution'
  if(d==='Rejected')return 'hr-review-response'
  if(d==='On Hold'||d==='Draft'&&n.prepared)return 'nod-drafted-on-hold'
  if(n.status==='Hearing Scheduled')return 'scheduled-hearing'
  if(n.stage==='evidence')return 'hr-review-response'
  if(d==='Draft'||n.window_closed||n.ready||n.stage==='decision')return 'pending-resolution'
  if(n.status==='Draft'||n.status==='PendingApproval')return 'nte-for-approval'
  if(n.personal)return 'awaiting-service'
  if(n.reply||n.status==='Response Submitted'||n.status==='Waiver')return 'hr-review-response'
  if(n.served||n.receipt_recorded_at)return 'nte-sent'
  return 'awaiting-service'
}

export function stageNote(n:NoticeState):string {
  switch(bucketFor(n)){
    case 'nte-for-approval':return n.status==='Draft'?'Draft or revision':'Approval requested'
    case 'awaiting-service':return n.personal?'Serve in person':n.status==='Approved'?'Approved · issue notice':'Awaiting proof of service'
    case 'nte-sent':return 'Awaiting employee response'
    case 'hr-review-response':return n.nod_status==='Rejected'?'Decision returned':n.stage==='evidence'?'Check evidence':'Review response'
    case 'scheduled-hearing':return 'Review hearing details'
    case 'bod-gm-approval':return 'Decision for approval'
    case 'nod-drafted-on-hold':return 'Draft saved · awaiting submission'
    case 'pending-resolution':return n.delivered||n.nod_status==='Acknowledged'?'Implementation or closure':n.nod_status==='Approved'?'Approved · issue decision':'Prepare decision'
    case 'resolution':return 'Awaiting acknowledgement'
    case 'closed':return n.status==='Rejected'?'Rejected':'Closed'
    default:return 'Review incident'
  }
}

export type BoardItem=IncidentReport & {
  caseBucket?:Bucket
  caseNote?:string
  notice?:NTE
  decision?:Resolution
}
export type BoardScope={mode:string;who?:string;cases?:Array<NoticeState & {id:string}>}

// Prefer the notice foreign key. A legacy employee match must never override
// another notice for the same person, or a sibling on a multi-employee report.
export function linkedDecision(n:NTE,items:Resolution[],single=true){
  return items.find(d=>d.nteId===n.id) || (single ? items.find(d=>!d.nteId&&d.incidentReportId===n.incidentReportId&&d.employeeId===n.employeeId):undefined)
}

export function projectCases(reports:IncidentReport[],ntes:NTE[],decisions:Resolution[],scope:BoardScope):BoardItem[] {
  const states=new Map(scope.cases?.map(n=>[n.id,n]))
  const byReport=new Map<string,NTE[]>()
  for(const n of ntes){
    const list=byReport.get(n.incidentReportId)||[]
    list.push(n)
    byReport.set(n.incidentReportId,list)
  }
  const rows:BoardItem[]=[]
  for(const report of reports){
    const linked=byReport.get(report.id)||[]
    const known=new Set(linked.map(n=>n.id))
    const missing=report.nteIds.some(id=>!known.has(id))
    const covered=new Set(linked.filter(n=>n.status!=='Rejected').map(n=>n.employeeId))
    const addIR=(idx?:number)=>{
      const closed=terminalIR(report.status)
      const bucket=closed?'closed':'ir-review'
      rows.push({...report,caseBucket:bucket,pipelineStage:bucket,
        caseNote:idx!==undefined&&linked.some(n=>n.employeeId===report.involvedEmployeeIds[idx]&&n.status==='Rejected')?'Revise rejected notice':
          report.status==='Converted'?'Converted to coaching':report.status==='NoAction'?'No further action':
          report.status==='Submitted'?'New report':report.status,nteIds:[],
        ...(idx===undefined?{}:{id:report.id+'_VIRTUAL_'+report.involvedEmployeeIds[idx],
          involvedEmployeeIds:[report.involvedEmployeeIds[idx]],involvedEmployeeNames:[report.involvedEmployeeNames[idx]||'Employee']})})
    }
    if(!linked.length){
      if(!missing && (scope.mode!=='staff'||scope.who===report.assignedToId))addIR()
      continue
    }
    const perPerson=new Map<string,number>()
    for(const n of linked)perPerson.set(n.employeeId,1+(perPerson.get(n.employeeId)||0))
    for(const n of linked){
      const idx=report.involvedEmployeeIds.indexOf(n.employeeId)
      const d=linkedDecision(n,decisions,perPerson.get(n.employeeId)===1)
      const snapshot=states.get(n.id)
      const scoped=snapshot?.limited||snapshot?.status===n.status&&(!d||d.status===snapshot.nod_status)?snapshot:undefined
      const state:NoticeState=scoped||{status:n.status,reply:n.responseDate,receipt_recorded_at:n.receiptRecordedAt,
        nod_status:d?.status,decision_sent:d?.sentToEmployeeAt,delivered:d?.employeeAcknowledgedAt,prepared:d?.hasSavedDraft}
      const bucket=bucketFor(state)
      rows.push({...report,id:report.id+'_VIRTUAL_'+n.id,notice:n,decision:d,nteIds:[n.id],
        involvedEmployeeIds:[n.employeeId],involvedEmployeeNames:[n.employeeName||report.involvedEmployeeNames[idx]||'Employee'],
        pipelineStage:bucket==='awaiting-service'?'nte-sent':bucket,caseBucket:bucket,caseNote:stageNote(state),
        ...(scoped?{assignedToId:scoped.hr,assignedToName:scoped.owner}:{})})
    }
    if(!missing&&scope.mode!=='staff'&&!terminalIR(report.status)&&!report.nteProcessingComplete){
      report.involvedEmployeeIds.forEach((id,i)=>{if(!covered.has(id))addIR(i)})
    }
  }
  return rows
}
