import {presentation,privateNotice,type Entity} from '../modules/rsvp/format.js';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { pushClient, signPush } from './phonePush.js';
export const telegramConfigured = () => Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.PHONE_PUSH_SIGNING_SECRET);
export const webhookSecret = () => createHmac('sha256', process.env.TELEGRAM_BOT_TOKEN || '').update('tng-hris-telegram-webhook-v1').digest('hex');
export function validWebhook(secret: unknown) {
  return telegramConfigured() && typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret) && timingSafeEqual(Buffer.from(secret), Buffer.from(webhookSecret()));
}
export function validDispatch(body: any, payload = '{}') {
  if (!telegramConfigured() || !Number.isSafeInteger(body?.timestamp) || Math.abs(Date.now()/1000-body.timestamp)>120 || !/^[a-f0-9-]{36}$/.test(body?.nonce || '') || !/^[a-f0-9]{64}$/.test(body?.signature || '')) return false;
  return timingSafeEqual(Buffer.from(body.signature), Buffer.from(signPush(body.timestamp,body.nonce,'telegram:dispatch',payload)));
}
export async function telegramRpc(action: string, args: any) {
  const timestamp=Math.floor(Date.now()/1000), nonce=randomUUID(), payload=JSON.stringify(args);
  const {data,error}=await pushClient().rpc('telegram_worker',{p_timestamp:timestamp,p_nonce:nonce,p_action:action,p_payload:payload,p_signature:signPush(timestamp,nonce,`telegram:${action}`,payload)});
  if(error) throw new Error('Telegram operation unavailable');
  return data;
}
export function telegramUrl(path: unknown) {
  if(typeof path==='string' && /^\/my-documents\?(?:sample|copy)=[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(path))
    return 'https://hris.thenextperience.com'+path;
  if (typeof path === 'string' && /^\/loan-acknowledgments\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:#supplement)?$/i.test(path) && !/[\r\n]/.test(path)) {
    return 'https://hris.thenextperience.com' + path;
  }
  if (typeof path !== 'string' || !/^\/(?:dashboard|deliverables|my-profile|notifications|approvals|operations|feedback|employees|evaluation|helpdesk|payroll)(?:[/?#]|$)/.test(path) || /[\\\r\n]/.test(path)) return 'https://hris.thenextperience.com/notifications';
  const url = new URL(path, 'https://hris.thenextperience.com');
  return url.origin === 'https://hris.thenextperience.com' ? url.href : 'https://hris.thenextperience.com/notifications';
}
const dashboardApprovalsPath = '/dashboard?section=pending-approvals';
const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : 0;
const deadline = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) return '';
  return new Intl.DateTimeFormat('en-PH', {timeZone:'Asia/Manila',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(value)) + ' Philippine time';
};
const escapeText=(input:unknown,max:number)=>String(input||'').replace(/[\x00-\x1f]/g,' ').slice(0,max)
 .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('@','＠');
function deliverableMessage(p:any){
 const names=(Array.isArray(p.people)?p.people:[]).slice(0,50).map((person:any)=>{
   const name=escapeText(person.name,28)||'Team member';
   return /^[1-9]\d{0,15}$/.test(person.id||'')?`<a href="tg://user?id=${person.id}">${name}</a>`:name;
 });
 const countLine=p.approval?(Number.isSafeInteger(p.pending)&&p.pending>=0?
   `Pending approvals for this group of assignees · ${p.pending}`:'Open HRIS to check pending approvals.'):'';
 return [`<b>${p.follow?'Overdue update':'Update due'} · ${escapeText(p.name,100)}</b>`,
    deadline(p.deadline),names.join(', '),countLine,
    'Please send your own update or confirm “No pending items”. Keep details private.'].filter(Boolean).join('\n\n');
}
function rsvpMessage(job:any){
  if(job.category!=='rsvp'||!job.payload)return null;
  if(job.kind==='notification'||(job.kind==='test'&&job.payload.selfTest===true&&/^[1-9]\d+$/.test(job.chat_id)))return presentation(job.payload);
  return null;
}
export function telegramMessage(job: any): string {
  const notice=rsvpMessage(job);
  if(notice)return notice.text;
  if(job.kind==='group'&&job.category==='deliverable')return deliverableMessage(job.payload||{});
  if (job.kind === 'group' && job.category === 'stock86') return typeof job.payload?.text==='string'?job.payload.text.slice(0,3500):'Open HRIS to review the 86 report.';
  if (job.category === 'theft_earlier' || job.category === 'theft_live') {
    const label = job.payload?.incident_type === 'food_drink' ? 'Food or drink report' : 'Theft report';
    const timing = job.category === 'theft_live' ? 'Urgent · Live incident' :
      job.payload?.reminder ? 'Reminder · Earlier incident' : 'Earlier incident';
    return `HR Notices — ${label}\n${timing}\n\nOpen the private BOD inbox to review and acknowledge this report.`;
  }
  if (job.kind === 'test') return 'HR Notices: Your Telegram connection is working.';
  if (job.category === 'loan_ack') {
    if (job.payload?.supplement === true) return 'HRIS — New signature needed\n\nPlease review and sign the approved loan supplement. Your original acknowledgment stays on file. Report any discrepancy to Finance before signing.';
    if (job.payload?.again === true) return 'HRIS — New signature needed\n\nPlease review and sign the revised loan acknowledgment. Your earlier signed copy stays on file. Report any discrepancy to Finance before signing.';
    return 'HRIS — Loan acknowledgment ready to sign\n\nPlease review your loan details and sign the acknowledgment. If anything is incorrect, report it to Finance before signing.';
  }
  const p = job.payload || {}, due = deadline(p.deadline);
  if (job.category === 'checklist_missed') {
    const label = typeof p.label === 'string' ? p.label.replace(/[\x00-\x1f]/g, ' ').slice(0,100) : '';
    return ['Checklist deadline missed', label, due && 'Due ' + due,
      'Open HRIS to review the assigned team and submission status.'].filter(Boolean).join('\n');
  }
  if(job.category==='guest_manager_request'){
    const clean=(value:unknown,max:number)=>typeof value==='string'?value.replace(/[\r\n\u0000-\u001f]/g,' ').slice(0,max):'';
    return ['🚨 URGENT — Guest requests a manager',clean(p.unit,100),clean(p.form,100),p.table?`Location: ${clean(p.table,80)}`:'',p.submitted_at?`Received: ${deadline(p.submitted_at)}`:'',p.reference?`Reference: ${clean(p.reference,8)}`:'','Please acknowledge in HRIS, assist the guest, and record the concern, action taken and outcome.'].filter(Boolean).join('\n');
  }
  if (job.category === 'oncall') {
    const clean=(value:unknown,max:number)=>typeof value==='string'?value.replace(/[\r\n\u0000-\u001f]/g,' ').slice(0,max):'';
    const start=/^\d{4}-\d{2}-\d{2}$/.test(p.start||'')?p.start:'';
    const end=/^\d{4}-\d{2}-\d{2}$/.test(p.end||'')?p.end:'';
    return ['HR Notices — On-call approval needed',clean(p.unit,100),start?`Coverage: ${start}${end&&end!==start?` to ${end}`:''}`:'',p.reference?`Request: ${clean(p.reference,8)}`:'','This request is awaiting your approval.'].filter(Boolean).join('\n');
  }
  if (job.category === 'approval_digest') {
    const labels:Record<string,string>={leave:'Leave',wfh:'Work from home',overtime:'Overtime',manpower:'On-call requests',nte:'HR notices',nod:'HR decisions',pan:'Personnel actions',requisition:'Job requisitions',offer:'Job offers',asset:'Equipment requests',award:'Awards',benefit:'Benefits',pay_package:'Pay packages',account_deletion:'Account requests'};
    let total=0;
    const lines=Object.entries(p).filter(([,n])=>count(n)>0).map(([key,n])=>{total+=count(n);return `• ${labels[key]||'Other approvals'}: ${count(n)}`;});
    const heading=job.path==='/approvals?digest=evening'?'6 PM approvals update':'Morning approvals';
    return `HR Notices — ${heading}\n\n${total} request${total===1?'':'s'} awaiting your approval:\n${lines.join('\n')}\n\nOpen Pending Approvals on your dashboard:\n${telegramUrl(dashboardApprovalsPath)}`;
  }
  if (['task_assigned','task_due','task_overdue','task_escalation'].includes(job.category)) {
    const clean=(value:unknown,max:number)=>typeof value==='string'?value.replace(/[\r\n\u0000-\u001f]/g,' ').slice(0,max):'';
    const heading:Record<string,string>={task_assigned:'📋 Task assigned',task_due:'🟠 Task due soon',task_overdue:'🔴 Task overdue',task_escalation:'🚩 Overdue task escalated for your follow-up'};
    const escalateAt=deadline(p.escalation_at);
    const warning=job.category==='task_escalation'
      ? 'Please follow up with the assigned employee and review the task in HRIS.'
      : p.escalated===true
        ? '🚩 This task has been escalated to your business unit manager for follow-up.'
        : `⚠️ If this task remains incomplete one hour after its deadline, it will automatically escalate to your business unit manager for follow-up.${escalateAt?` Escalation time: ${escalateAt}.`:''}`;
    return [`HR Notices — ${heading[job.category]}`,clean(p.title,100)||'Assigned task or checklist',p.reference?`Ref: ${clean(p.reference,8)}`:'',job.category==='task_escalation'&&p.assignee?`Assigned to: ${clean(p.assignee,80)}`:'',due?`Due: ${due}`:'','',warning,'','Complete and submit your work in HRIS. Opening this message does not mark the task complete.'].filter(x=>x!=='').join('\n');
  }
  const templates: Record<string,string> = {
    hr_service_assigned:'You have HR notices to serve in person. Open your dashboard to see your assignments.',
    hr_service_reminder:'HR is following up on notices assigned to you for personal service. Review the outstanding list in HRIS.',
    nte_service_link:'You have a confidential HR notice. Open HRIS to view it.',
    approval:'A request is awaiting your approval. Review your pending actions in HRIS.',
    request_update:'Your request has an update. Open HRIS to view its status and decision.',
    task_assigned:'A task or checklist has been assigned to you.',
    task_due:'Your assigned task or checklist is due soon.',
    task_overdue:'Your assigned task or checklist is overdue. Please update its status in HRIS.',
    task_escalation:'An assigned team task or checklist is overdue and needs your follow-up.',
    operations_review:'An operations item needs your review or follow-up. Open HRIS for details.',
    schedule:'Your published work schedule has changed. Review your schedule in HRIS.',
    attendance_missing:'Your attendance record may be missing a time-in or time-out. Review it in HRIS.',
    attendance_update:'An attendance request has an update. Open HRIS to review its status.',
    payslip:'Your latest payslip is ready in HRIS.',
    document:'You have an HR document to review. Open HRIS to see any required acknowledgment or action.',
    onboarding:`You have ${count(p.count) || 'pending'} onboarding requirement${count(p.count) === 1 ? '' : 's'} to complete.`,
    clearance:`You have ${count(p.count) || 'pending'} clearance or equipment-return requirement${count(p.count) === 1 ? '' : 's'}.`,
    evaluation_assigned:'You have been assigned an employee evaluation. Open HRIS to complete it.',
    evaluation_due:'An employee evaluation assigned to you is due soon.',
    ticket:'Your helpdesk ticket or an issue assigned to you has an update.',
    asset:'An equipment assignment or request has an update. Review any required action in HRIS.',
    announcement:'You have a company announcement to read in HRIS. Check whether acknowledgment is required.',
    nte_approval:'An HR document requires your approval. Review it in HRIS.',
    nte_revision:'Your HR document draft requires revisions. Review the feedback in HRIS.',
    nte_issued:'You have a confidential HR notice. Open HRIS to view it.',
    nte_due:'A response to your confidential HR notice is due soon.',
    nte_response:'A response has been submitted for a case you handle. Review it in HRIS.',
    nte_overdue:'A case response deadline has passed. Please review its status in HRIS.',
    nte_decision_approval:'An HR decision requires your review. Open HRIS.',
    nte_decision:'A confidential HR document is available for your review in HRIS.',
  };
  if (job.category === 'digest') {
    const labels: Record<string,string> = {approvals:'pending approvals',operations_updates:'unread operations updates',tasks:'tasks due today',upcoming_tasks:'upcoming tasks',overdue_tasks:'overdue tasks',escalations:'overdue team items for follow-up',evaluations:'pending evaluations',overdue_evaluations:'overdue evaluations',requirements:'onboarding or clearance requirements'};
    const lines = Object.entries(labels).filter(([key]) => count(p[key]) > 0).map(([key,label]) => `• ${count(p[key])} ${label}`);
    const clean=(value:unknown,max:number)=>typeof value==='string'?value.replace(/[\r\n\u0000-\u001f]/g,' ').slice(0,max):'';
    const tasks=Array.isArray(p.task_list)?p.task_list.slice(0,10).filter((t:any)=>t&&typeof t==='object'):[];
    const taskLines=tasks.map((t:any)=>`${t.overdue?'🔴 OVERDUE':'📋'} ${clean(t.title,100)||'Assigned task'}${t.reference?` [${clean(t.reference,8)}]`:''}\n   ${deadline(t.deadline)||'No deadline set'}`);
    const remaining=Math.max(0,count(p.task_total)-tasks.length);
    const agenda=taskLines.length?`\n\nYour assigned tasks (earliest deadlines first):\n${taskLines.join('\n')} ${remaining?`\n+ ${remaining} more — view the full list in HRIS.`:''}\n\n⚠️ Tasks still incomplete one hour after their deadline automatically escalate to your business unit manager for follow-up.`:'';
    const heading=job.path==='/notifications?view=actions&period=evening'?'6 PM work update':'Morning work summary';
    return `HR Notices — ${heading}\n\n${lines.join('\n')}${agenda}\n\nOpen Pending Approvals on your dashboard:\n${telegramUrl(dashboardApprovalsPath)}`;
  }
  let message = templates[job.category] || 'You have a new notification. Sign in to HRIS to review it.';
  if (due && ['task_assigned','task_due','task_overdue','nte_due'].includes(job.category)) message += `\nDue: ${due}.`;
  if (['attendance_missing','evaluation_due'].includes(job.category) && /^\d{4}-\d{2}-\d{2}$/.test(p.date || '')) message += `\n${job.category === 'evaluation_due' ? 'Due date' : 'Work date'}: ${p.date}.`;
  return `HR Notices: ${message}`;
}
export type TelegramDelivery = {status:'sent'|'blocked'|'retry'; retry_after?:number};
export async function telegramSend(chatId: string, text: string, path: string = '/notifications', buttonText: string = 'Open in HRIS', options:{cycle?:string;reply?:boolean;rsvp?:{id:string;kind:string;confirmed:boolean;entities?:Entity[]}}={}): Promise<TelegramDelivery> {
  try {
    const cycle=options.cycle&&/^[a-f0-9-]{36}$/.test(options.cycle)?options.cycle:null;
    const buttons:{text:string;url?:string;callback_data?:string;style?:string}[][]=[[{text:buttonText,url:telegramUrl(path)}]];
    const r=options.rsvp;
    if(r && !r.confirmed && ['meeting','ack'].includes(r.kind) && /^[a-f0-9-]{36}$/.test(r.id) && /^[1-9]\d+$/.test(chatId)){
      if(r.kind==='meeting')buttons.unshift([{text:'Unable to attend',style:'primary',url:telegramUrl(path+'&reply=unable')}]);
      buttons.unshift([{text:r.kind==='meeting'?'I’ll attend':'I acknowledge',style:'success',callback_data:'rsvp:'+r.id}]);
    }
    if(cycle)buttons.push([{text:'Reply privately in Telegram',url:'https://t.me/TNGHRIS_BOT?start=due_'+cycle}]);
    const response=await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`,{
      method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(7000),
      body:JSON.stringify({chat_id:chatId,text,...(r?.entities?{entities:r.entities}:{}),protect_content:true,allow_paid_broadcast:false,link_preview_options:{is_disabled:true},...(cycle?{parse_mode:'HTML'}:{}),
       reply_markup:options.reply?{force_reply:true,input_field_placeholder:'Your update or No pending items'}:{inline_keyboard:buttons}})
    });
    const data=await response.json();
    if (data.ok) return {status:'sent'};
    if (data.error_code === 403) return {status:'blocked'};
    if (data.error_code === 429) return {status:'retry',retry_after:Math.min(86400,Math.max(1,Number(data.parameters?.retry_after) || 60))};
    return {status:'retry'};
  } catch { return {status:'retry'}; }
}
const pause = (ms:number) => new Promise(resolve=>setTimeout(resolve,ms));
export async function drainTelegram(jobId?: string, rpc=telegramRpc, send=telegramSend, wait=pause) {
  const results:any[]=[];
  const started=Date.now();
  // The database reserves one send across every worker and webhook. At most one
  // message per 1.1 seconds globally; no paid broadcasts, even during large queues.
  while (results.length < 25 && Date.now()-started < 42000) {
    const jobs=await rpc('claim',{job_id:jobId || null});
    if (!jobs?.length) break;
    const job=jobs[0];
    const isDigest=job.category==='approval_digest' || job.category==='digest';
    const notice=rsvpMessage(job);
    const documentJob=job.category==='document_copy'||job.category==='document_preview';
    const sample=job.category==='document_preview';
    const issuer=job.payload?.employer;
    const validDocument=documentJob && !job.group && /^[1-9]\d{0,15}$/.test(job.chat_id)
      && typeof issuer==='string' && issuer.trim() && issuer.length<=180 && !/[\r\n]/.test(issuer)
      && (sample ? job.kind==='test' && job.payload.selfTest===true && job.path==='/my-documents?sample='+job.id
        : job.kind==='notification' && job.path?.startsWith('/my-documents?copy='))
      && telegramUrl(job.path)==='https://hris.thenextperience.com'+job.path && job.path!=='/notifications';
    const doc=validDocument?privateNotice(issuer,sample):null;
    const delivery=documentJob
      ?doc?await send(job.chat_id,doc.text,job.path,doc.button,{rsvp:{id:job.id,kind:'info',confirmed:true,entities:doc.entities}})
        :{status:'retry' as const}
      :notice
      ?await send(job.chat_id,notice.text,job.path,'Open in HRIS',{rsvp:{entities:notice.entities,id:job.id,kind:job.payload.kind,confirmed:job.payload.audience==='confirmed'}})
      :job.category==='deliverable'&&job.kind==='group'
      ?await send(job.chat_id,telegramMessage(job),job.path,'Submit update in HRIS',{cycle:job.payload.cycle})
      :await send(job.chat_id,telegramMessage(job),isDigest ? dashboardApprovalsPath : job.path,job.group?'Open Operations Station':job.category==='checklist_missed'?'Review checklist in HRIS':['theft_earlier','theft_live'].includes(job.category)?'Review report in HRIS':job.category==='loan_ack'?'Review and sign in HRIS':job.category==='guest_manager_request'?'Acknowledge guest request':job.category==='oncall'?'Review on-call request':isDigest?'Open Pending Approvals':job.category?.startsWith('task_')?'Open task in HRIS':'Open in HRIS');
    const result={id:job.id,lease:job.lease,...(job.group?{group:true}:{}),...delivery};
    await rpc('finish',{results:[result]}); results.push(result);
    if (jobId || delivery.status==='retry') break;
    await wait(1150);
  }
  return {accepted:results.filter(r=>r.status==='sent').length,total:results.length};
}
export async function telegramControl(chatId:string,text:string) {
  const slot=await telegramRpc('control',{});
  if (!slot.lease) return; // Interactive help can be retried; workflow jobs remain queued.
  const delivery=await telegramSend(chatId,text,'/my-profile');
  await telegramRpc('control_finish',{lease:slot.lease,retry_after:delivery.retry_after});
}

// Only explicit commands and replies to this bot's private prompt enter the workflow.
export function deliverableUpdate(update:any){
 const m=update?.message;
 if(!m||typeof m.text!=='string'||m.from?.is_bot||m.sender_chat||m.forward_origin||m.forward_date||
   !Number.isSafeInteger(m.from?.id)||m.from.id<=0||!Number.isSafeInteger(m.chat?.id)||
   !Number.isSafeInteger(update.update_id)||update.update_id<0)return null;
 const base={sender_id:String(m.from.id),chat_id:String(m.chat.id),update_id:update.update_id};
 if(['group','supergroup'].includes(m.chat.type)&&m.chat.id<0&&/^\/connectdeliverables(?:@TNGHRIS_BOT)?$/i.test(m.text.trim()))
    return {...base,command:'deliverable_connect',chat_title:String(m.chat.title||'').slice(0,100)};
 if(m.chat.type!=='private'||m.chat.id!==m.from.id)return null;
 const open=m.text.trim().match(/^\/start(?:@TNGHRIS_BOT)? due_([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i);
 if(open)return {...base,command:'deliverable_open',cycle:open[1]};
 const prompt=m.reply_to_message;
 if(!prompt?.from?.is_bot||prompt.from.username?.toLowerCase()!=='tnghris_bot'||prompt.chat?.id!==m.chat.id)return null;
 const code=String(prompt.text||'').match(/\nHRIS ref ([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i);
 if(code&&m.text.trim()&&!m.text.startsWith('/'))return {...base,command:'deliverable_answer',cycle:code[1],note:m.text.trim()};
 return null;
}
export async function deliverableReply(chat:string,text:string,path:string,prompt:boolean){
 for(let i=0;i<4;i++){
   const slot=await telegramRpc('control',{});
   if(!slot.lease){await pause(1200);continue;}
   const delivery=await telegramSend(chat,text,path,'Open deliverables', {reply:prompt});
   await telegramRpc('control_finish',{lease:slot.lease,retry_after:delivery.retry_after});
   return;
 }
}
