import {bucketFor,names,terminalIR,type Bucket} from '../../../modules/nte/casePipeline'
import {formatIRDisplayId} from '../../../utils/formatCaseId'
import { workflowRpc } from '../../../modules/nte/workflow'
export const stages={approval:'NTE approval',service:'NTE service',explanation:'Employee reply',evidence:'Evidence',decision:'Decision',review:'Decision approval',delivery:'Decision service',implementation:'Implementation',check:'Verify records',closed:'Closed'}
export type Stage=keyof typeof stages
export type Case={
 id:string;ref:string;employee?:string;unit:string;bu?:string;stage:Stage;days?:number;step:string;revision:number
 hr?:string;owner?:string;party:string;waiting_for:string;personal_day?:string;responsible?:string;assigned_at?:string;responsible_since?:string
 next_action:string;personal:boolean;limited:boolean;status:string;method?:string;can_record:boolean
 nod_status?:string;receipt_recorded_at?:string;created?:string;submitted?:string;approved?:string;sent?:string;served?:string;acknowledged?:string;reply?:string
 requested?:string;evidence_done?:string;ready?:string;investigated?:string;prepared?:string;reviewed?:string;returned?:string;decision_approved?:string
 decision_sent?:string;delivered?:string;closed?:string;decision_ack?:string;reply_due?:string;window_closed?:string
 started?:string;deadline?:string;original_due?:string;last_activity?:string;last_request?:string;requested_update?:string
 acknowledged_update?:string;seen?:string;responded?:string;response_due?:string;promised?:string;escalated_at?:string
 blocked_at?:string;resolved?:string;blocker?:Record<string,string>;update_body?:Record<string,string>
 unanswered:boolean;missed:boolean;overdue:boolean;stage_late:boolean;staff_late:boolean;inBatch:boolean
 on_target?:boolean;met:number;bumps:number;blocks:number;replies:number;reply_hours?:number;commitments:number;misses:number
}
export type Target={stage:string;remind:number;escalate:number}
export type Incident={id:string;number?:number;slot?:number;status:string;created?:string;deadline?:string;handler?:string;owner?:string;bu?:string;unit?:string}
export type Data={incidents?:Incident[];mode:'none'|'board'|'head'|'staff';today:string;who:string;cases:Case[];units:{id:string;name:string}[];staff:{id:string;name:string;eligible:string[]}[];targets:Target[]}
export type Entry={kind:string;stamp:string;name?:string;target?:string;body?:Record<string,string>;due?:string}
export type Task={action:string;items:Case[];onlyLate?:boolean}
export type Show=(task:Task)=>void
export const api=<T=unknown>(action:string,p:object={})=>workflowRpc<T>('nte_monitor',{p_action:action,p_data:p})
export const identity=({id,step,hr,revision}:Case)=>({id,step,hr,revision})
export const ph=(s?:string)=>s?s.length===10?s:new Date(Date.parse(s)+28800000).toISOString().slice(0,10):''
export const fmt=(s?:string,full=false)=>s?new Date(s).toLocaleString('en-GB',{timeZone:'Asia/Manila',day:'numeric',month:'short',...(full?{year:'numeric',hour:'2-digit',minute:'2-digit'}:{})}):'Date unavailable'
export const age=(a?:string,b?:string)=>a&&b&&ph(b)>=ph(a)?(Date.parse(ph(b))-Date.parse(ph(a)))/86400000:undefined
export const days=(d?:number)=>d==null?'Date unavailable':d===1?'1 day':d+' days'
export const oldest=(v:Case[])=>v.reduce<number|undefined>((max,c)=>c.days==null?max:Math.max(c.days,max??0),undefined)
export const isOpen=(c:Case)=>c.stage!=='closed'
export const mine=(c:Case)=>c.party==='Assigned HR'&&!c.blocker
export const due=(c:Case,staff=false)=>[c.unanswered&&c.response_due,c.promised,c.blocker?.review,(!staff||mine(c))&&c.deadline].filter((s):s is string=>!!s).sort((a,b)=>ph(a).localeCompare(ph(b)))[0]
export const late=(c:Case,staff:boolean)=>staff?c.staff_late:c.overdue
export function requestStatus(c:Case){
 if(!c.requested_update)return c.last_request?'Previous step or assignment':'No follow-up'
 if(!c.unanswered)return c.update_body?.status==='Completed'?'Completed':c.promised?'Awaiting completion':'Responded'
 if(c.response_due&&Date.parse(c.response_due)<Date.now())return 'Response overdue'
 if((c.acknowledged_update||'')>=c.requested_update)return 'Acknowledged'
 return (c.seen||'')>=c.requested_update?'Read':'Unread'
}
export function urgency(c:Case,today:string,staff=false){
 const d=due(c,staff)
 if(!isOpen(c))return ['muted','Closed']
 if(c.missed)return ['critical','Missed commitment']
 if(c.escalated_at)return ['critical','Escalated']
 if(c.unanswered&&c.response_due&&Date.parse(c.response_due)<Date.now())return ['red','Response overdue']
 if(c.unanswered)return ['violet','Update requested']
 if(c.blocker)return ['amber','Blocked']
 if(late(c,staff))return ['red','Overdue']
 if(d&&ph(d)===today)return ['amber','Due today']
 if(!mine(c))return ['blue','Waiting on '+c.party.toLowerCase()]
 if(!c.hr)return ['amber','Unassigned']
 if(c.days==null)return ['amber','Verify dates']
 return ['green','Within target']
}
export const ranges=['0–2 days','3–5 days','6–7 days','8–14 days','15–30 days','More than 30 days']
export function category(c:Case,k:string,today:string,staff=false):boolean{
 switch(k){
  case 'all': return true
  case 'closed':return !isOpen(c)
  case 'month':return !isOpen(c)&&ph(c.closed).slice(0,7)===today.slice(0,7)
  case 'batch':return c.inBatch
 }
 if(!isOpen(c))return false
 switch(k){
  case 'personal':return c.stage==='service'&&c.personal
  case 'pipelineOpen':case 'open':case '':return true
  case 'today':return ph(due(c,staff))===today
  case 'late':return late(c,staff)
  case 'attention':return late(c,staff)||ph(due(c,staff))===today||c.unanswered||c.missed||!!c.escalated_at
  case 'unassigned':return !c.hr
  case 'blocked':return !!c.blocker
  case 'pending':return c.unanswered
  case 'missed':return c.missed
  case 'escalated':return !!c.escalated_at
  case 'other':return !mine(c)
  case 'mine':return mine(c)
  case 'staffLate':return c.staff_late
  case 'missing':return c.days==null||!c.created
  default:return c.stage===k
 }
}
export const categories={pipelineOpen:'Open cases including incidents',open:'Open NTEs',today:'Due today',late:'Overdue',pending:'Unanswered follow-ups',missed:'Missed commitments',escalated:'Escalated',blocked:'Reported blockers',mine:'HR action',other:'Waiting on others',personal:'To serve in person',missing:'Verify dates',month:'Closed this month',closed:'All closed',attention:'Due or missed',batch:'Notification cases',all:'All cases'}
export const blank={lane:'',q:'',unit:'',person:'',stage:'',party:'',category:'open',from:'',to:'',wait:''}
export type Filters=typeof blank
export type Drill=(category:string,filters?:Partial<Filters>)=>void
export function filtered(records:Case[],f:Filters,today:string,staff:boolean){
 const search=f.q.trim().toLowerCase()
 const priority=(c:Case)=>staff?c.unanswered?0:c.missed?1:c.escalated_at?2:c.staff_late?3:ph(due(c,true))===today?4:5:
 c.overdue?0:c.missed?1:c.unanswered?2:c.escalated_at?3:4
 return records.filter(c=>category(c,f.category,today,staff)&&(!f.unit||f.unit===(c.bu||'unknown'))&&(!f.person||f.person===c.hr)
  &&(!f.lane||f.lane===bucketFor(c))&&(!f.stage||f.stage===c.stage)&&(!f.party||f.party===(c.responsible||c.party))&&(!f.from||ph(c.created)>=f.from)&&(!f.to||!!c.created&&ph(c.created)<=f.to)
  &&(!f.wait||ranges[[2,5,7,14,30,Infinity].findIndex(limit=>(stageDays(c,today)??NaN)<=limit)]===f.wait)
  &&(!search||[c.ref,c.unit,c.employee,c.owner,c.party,c.responsible].join(' ').toLowerCase().includes(search)))
  .sort((a,b)=>priority(a)-priority(b)||(staff&&priority(a)===5?(ph(due(a,true))||'z').localeCompare(ph(due(b,true))||'z'):0)||(b.days??-1)-(a.days??-1)||a.ref.localeCompare(b.ref))
}
export const mean=(v:number[])=>v.length?+(v.reduce((a,b)=>a+b,0)/v.length).toFixed(1):undefined
export const median=(v:number[])=>{const sorted=[...v].sort((a,b)=>a-b);return mean(sorted.slice(Math.floor((v.length-1)/2),Math.floor(v.length/2)+1))}
export const times=(rows:Case[],fn:(c:Case)=>number|undefined)=>rows.map(fn).filter((n):n is number=>n!=null)
export const rate=(a:number,b:number)=>b?Math.round(100*a/b)+'%':'—'

export type PipelineRow={lane:Bucket;unit:string;bu:string;days?:number;late:boolean;notice?:Case;ir?:Incident}
export const laneName=(c:Case)=>names[bucketFor(c)]
export const irRef=(ir:Incident)=>(formatIRDisplayId(ir.number)||ir.id)+(ir.slot?' · Employee '+ir.slot:'')
// The reminder clock is action-specific. A hearing or a saved draft must
// not inherit the number of days spent waiting for an earlier response.
export function stageStart(c:Case){
 switch(bucketFor(c)){
  case 'scheduled-hearing':return undefined
  case 'nod-drafted-on-hold':return c.prepared
  case 'hr-review-response':return c.stage==='evidence'?c.started:c.nod_status==='Rejected'?c.returned:c.reply
  case 'nte-sent':return c.served||c.receipt_recorded_at
  case 'pending-resolution':return c.delivered||c.decision_ack||c.decision_approved||c.ready||c.window_closed
  case 'resolution':return c.decision_sent
  default:return c.started
 }
}
export const stageDays=(c:Case,today:string)=>stageStart(c)===c.started?c.days:age(stageStart(c),today)
export function pipelineRows(data:Data):PipelineRow[]{
 const units=new Map(data.units?.map(u=>[u.id,u.name]))
 return [
   ...data.cases.map(notice=>({
     unit:notice.unit,bu:notice.bu||'unknown',lane:bucketFor(notice),days:stageDays(notice,data.today),
     late:late(notice,data.mode==='staff'),notice
   })),
   ...(data.incidents||[]).map((ir):PipelineRow=>({
     unit:units.get(ir.bu||'')||ir.unit||'Unspecified business unit',bu:ir.bu||'unknown',
     lane:terminalIR(ir.status)?'closed':'ir-review',days:age(ir.created,data.today),ir,
     late:!terminalIR(ir.status)&&!!ir.deadline&&Date.parse(ir.deadline)<Date.now()
   }))
 ]
}
export function matchIncidents(data:Data,f:Filters){
 if(!['pipelineOpen','all','closed'].includes(f.category)||f.stage||f.party)return []
 return (data.incidents||[]).filter(ir=>{
   const closed=terminalIR(ir.status)
   const d=age(ir.created,data.today)
   return (!f.lane||f.lane===(closed?'closed':'ir-review'))&&
     (f.category==='all'||closed===(f.category==='closed'))&&(!f.unit||f.unit===(ir.bu||'unknown'))&&
     (!f.person||f.person===ir.handler)&&(!f.from||ph(ir.created)>=f.from)&&(!f.to||!!ir.created&&ph(ir.created)<=f.to)&&
     (!f.wait||d!=null&&ranges[[2,5,7,14,30,Infinity].findIndex(limit=>d<=limit)]===f.wait)&&
     [irRef(ir),ir.owner,ir.status,ir.unit].join(' ').toLowerCase().includes(f.q.trim().toLowerCase())
 })
}
