import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {randomUUID} from 'node:crypto';
// Compile the server modules into a temporary ignored directory so .js imports resolve as in Vercel.
const dir=new URL('../node_modules/.telegram-tests/',import.meta.url);fs.mkdirSync(dir,{recursive:true});
for(const file of ['phonePush','telegram','telegramStock86','telegramRoute','telegram-webhookRoute','telegram-dispatchRoute']) fs.writeFileSync(new URL(`${file}.js`,dir),ts.transpileModule(fs.readFileSync(new URL(`../server/${file}.ts`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText);
process.env.TELEGRAM_BOT_TOKEN='test-token';process.env.PHONE_PUSH_SIGNING_SECRET='test-signing';
const {validWebhook,webhookSecret,validDispatch,drainTelegram,telegramSend,telegramMessage,telegramUrl,deliverableUpdate}=await import(new URL('telegram.js',dir));
const {signPush}=await import(new URL('phonePush.js',dir));
assert.ok(validWebhook(webhookSecret()));for(const value of [null,'bad','é'.repeat(64),'a'.repeat(64)])assert.equal(validWebhook(value),false);
const timestamp=Math.floor(Date.now()/1000),nonce=randomUUID();const signature=signPush(timestamp,nonce,'telegram:dispatch','{}');
assert.ok(validDispatch({timestamp,nonce,signature}));assert.equal(validDispatch({timestamp:1,nonce,signature}),false);assert.equal(validDispatch({timestamp,nonce,signature:signPush(timestamp,nonce,'dispatch','{}')}),false);
const jobs=[{id:'1',lease:'l1',chat_id:'123',kind:'test'},{id:'2',lease:'l2',chat_id:'456',kind:'notification'}],calls=[],sent=[];
const result=await drainTelegram(undefined,async(action,args)=>{calls.push({action,args});return action==='claim'?(jobs.length?[jobs.shift()]:[]):{ok:true};},async(chat,text)=>{sent.push({chat,text});return {status:chat==='123'?'sent':'blocked'};},async()=>{});
assert.deepEqual(result,{accepted:1,total:2});assert.equal(calls.filter(x=>x.action==='finish').length,2);assert.match(sent[0].text,/connection is working/);assert.match(sent[1].text,/new notification/);
for(const name of ['telegramRoute','telegram-webhookRoute','telegram-dispatchRoute']) {
 const handler=(await import(new URL(name+'.js',dir))).default;
 const res={code:0,setHeader(){},status(code){this.code=code;return this;},json(value){return value;}};
 await handler({method:'POST',headers:{},body:{}},res);assert.equal(res.code,401);
 await handler({method:'GET',headers:{},body:{}},res);assert.equal(res.code,405);
}
const originalFetch=globalThis.fetch;
try {
 globalThis.fetch=async(url,options)=>{const body=JSON.parse(options.body);assert.equal(body.chat_id,'123');assert.equal(body.protect_content,true);assert.equal(body.allow_paid_broadcast,false);assert.equal(body.reply_markup.inline_keyboard[0][0].url,'https://hris.thenextperience.com/notifications');return {json:async()=>({ok:true})};};assert.deepEqual(await telegramSend('123','Test'),{status:'sent'});
 globalThis.fetch=async()=>({json:async()=>({ok:false,error_code:403})});assert.deepEqual(await telegramSend('123','Test'),{status:'blocked'});
 globalThis.fetch=async()=>({json:async()=>({ok:false,error_code:429,parameters:{retry_after:90}})});assert.deepEqual(await telegramSend('123','Test'),{status:'retry',retry_after:90});
 globalThis.fetch=async()=>{throw new Error('network');};assert.deepEqual(await telegramSend('123','Test'),{status:'retry'});
} finally {globalThis.fetch=originalFetch;fs.rmSync(dir,{recursive:true,force:true});}
for(const path of ['https://evil.example','//evil.example','/\\evil.example','/unknown','/approvals\nspoof']) assert.equal(telegramUrl(path),'https://hris.thenextperience.com/notifications');
assert.equal(telegramUrl('/operations?view=Tasks&assignment=abc'),'https://hris.thenextperience.com/operations?view=Tasks&assignment=abc');
for(const category of ['nte_approval','nte_revision','nte_issued','nte_due','nte_response','nte_overdue','nte_decision_approval','nte_decision']) {
 const text=telegramMessage({category,payload:{title:'Secret allegation',message:'Salary 10000',deadline:'2026-12-02T15:59:59+00:00'}});
 assert.ok(!/Secret|Salary|10000/.test(text));
}
assert.match(telegramMessage({category:'nte_due',payload:{deadline:'2026-12-02T15:59:59+00:00'}}),/Philippine time/);
const digest=telegramMessage({category:'digest',payload:{approvals:5,overdue_evaluations:2,escalations:3,requirements:0,secret:'private'}});
const eveningWork=telegramMessage({category:'digest',path:'/notifications?view=actions&period=evening',payload:{operations_updates:3,approvals:1}});
assert.match(eveningWork,/6 PM work update/);assert.match(eveningWork,/3 unread operations updates/);assert.ok(eveningWork.includes('https://hris.thenextperience.com/dashboard?section=pending-approvals'));
const eveningApprovals=telegramMessage({category:'approval_digest',path:'/approvals?digest=evening',payload:{nte:3}});
assert.match(eveningApprovals,/6 PM approvals update/);assert.ok(eveningApprovals.includes('https://hris.thenextperience.com/dashboard?section=pending-approvals'));
const approvalsOnly=telegramMessage({category:'approval_digest',payload:{leave:3,nte:2,manpower:1}});
assert.match(approvalsOnly,/6 requests awaiting your approval/);assert.match(approvalsOnly,/Leave: 3/);assert.match(approvalsOnly,/On-call requests: 1/);assert.ok(!approvalsOnly.includes('tasks'));
const oncallMessage=telegramMessage({category:'oncall',payload:{unit:'Gootopia MOA',start:'2026-12-02',end:'2026-12-03',reference:'ABC12345',details:'SECRET'}});
assert.match(oncallMessage,/On-call approval needed/);assert.match(oncallMessage,/Gootopia MOA/);assert.match(oncallMessage,/2026-12-02 to 2026-12-03/);assert.ok(!oncallMessage.includes('SECRET'));
assert.match(digest,/5 pending approvals/);assert.match(digest,/2 overdue evaluations/);assert.ok(!digest.includes('private'));assert.ok(!digest.includes('0 onboarding'));
for (const [category,path] of [['digest','/notifications?view=actions'],['digest','/notifications?view=actions&period=evening'],['approval_digest','/approvals'],['approval_digest','/approvals?digest=evening']]) {
 const job={id:'fixture',category,path,chat_id:'123',payload:{approvals:3}};
 let calls=0;
 await drainTelegram(job.id,async action=>action==='claim'?[job]:{},async (_chat,message,buttonPath,label)=>{
  calls++;
  assert.equal(buttonPath,'/dashboard?section=pending-approvals');
  assert.ok(message.endsWith(telegramUrl(buttonPath)));
  assert.equal(label,'Open Pending Approvals');
  return {status:'sent'};
 });
 assert.equal(calls,1);
}
let retryClaims=0;
const retryResults=[];
await drainTelegram(undefined,async(a,p)=>{if(a==='claim'){retryClaims++;return [{id:'j',lease:'l',chat_id:'123'}];}retryResults.push(p);return {};},async()=>({status:'retry',retry_after:25}),async()=>{});
assert.equal(retryClaims,1);assert.equal(retryResults[0].results[0].retry_after,25);
console.log('Telegram server tests passed: webhook forgery, dispatch signatures/expiry, delivery content, provider failures and lease completion.');

const guestAlert=telegramMessage({category:'guest_manager_request',payload:{unit:'Test BU',form:'Restaurant',table:'Table 8',reference:'ABC12345',submitted_at:'2026-11-30T01:00:00Z',concern:'SECRET CONCERN',contact:'SECRET CONTACT'}});
assert.match(guestAlert,/URGENT/);assert.match(guestAlert,/Table 8/);assert.match(guestAlert,/acknowledge/);assert.doesNotMatch(guestAlert,/SECRET/);

const taskDigest=telegramMessage({category:'digest',payload:{tasks:2,overdue_tasks:1,task_total:12,task_list:Array.from({length:10},(_,i)=>({title:'Kitchen checklist '+i,reference:'ABC12345',deadline:'2026-12-02T01:00:00Z',overdue:i===0}))}});
assert.match(taskDigest,/Kitchen checklist 0/);assert.match(taskDigest,/OVERDUE/);assert.match(taskDigest,/2 more/);assert.match(taskDigest,/one hour/);assert.ok(taskDigest.length<4096);
const taskWarning=telegramMessage({category:'task_overdue',payload:{title:'Opening checklist',deadline:'2026-12-02T01:00:00Z',escalation_at:'2026-12-02T02:00:00Z',instructions:'SECRET'}});
assert.match(taskWarning,/Opening checklist/);assert.match(taskWarning,/automatically escalate/);assert.doesNotMatch(taskWarning,/SECRET/);
assert.match(telegramMessage({category:'task_overdue',payload:{title:'Kitchen checklist',escalated:true}}),/has been escalated/);
assert.match(telegramMessage({category:'task_escalation',payload:{title:'Kitchen checklist',assignee:'Employee'}}),/Assigned to: Employee/);
console.log('Task messages: concrete titles, deadlines, red overdue flags, escalation warnings, overflow and privacy passed.');

const cycle=randomUUID();
const group={from:{id:13},chat:{type:'supergroup',id:-1001,title:'HR'},text:'/connectdeliverables@TNGHRIS_BOT'};
const parse=message=>deliverableUpdate({update_id:900,message});
assert.equal(parse(group).command,'deliverable_connect');
for(const extra of [{text:'Noted'},{sender_chat:{}},{from:{id:1,is_bot:true}},{forward_origin:{}},{text:'/connectdeliverables@OtherBot'}]){
 assert.equal(parse({...group,...extra}),null);
}
const prompt={chat:{id:13},from:{username:'TNGHRIS_BOT',is_bot:true},text:'Reply privately\nHRIS ref '+cycle};
const answer={...group,chat:{id:13,type:'private'},text:'No pending items',reply_to_message:prompt};
assert.equal(parse({...answer,text:'/start due_'+cycle}).command,'deliverable_open');
assert.equal(parse(answer).command,'deliverable_answer');
assert.equal(parse(answer).cycle,cycle);
assert.equal(parse({...answer,chat:group.chat}),null);
assert.equal(parse({...answer,reply_to_message:undefined}),null);
assert.equal(parse({...answer,reply_to_message:{...prompt,from:{username:'Other_Bot',is_bot:true}}}),null);
const batch={id:'test',lease:'lease',kind:'group',group:true,category:'deliverable',chat_id:'-1001',path:'/deliverables?cycle='+cycle,
 payload:{cycle,name:'One & <two> @everyone',deadline:'2026-12-17T02:00:00Z',people:[{id:'13',name:'Sample <A>'},{name:'Unlinked'}],
 approval:true,pending:2,follow:true,note:'HIDDEN',instructions:'HIDDEN'}};
let packet,finished;
try {
 globalThis.fetch=async(_url,opts)=>{packet=JSON.parse(opts.body);return {json:async()=>({ok:true})};};
 await drainTelegram(batch.id,async(action,args)=>{if(action==='claim')return [batch];finished=args.results[0];});
 assert.equal(finished.status,'sent');assert.ok(finished.group);assert.equal(packet.parse_mode,'HTML');
 assert.match(packet.text,/Overdue update/);assert.match(packet.text,/tg:\/\/user\?id=13/);assert.match(packet.text,/assignees · 2/);
 assert.match(packet.text,/Sample &lt;A&gt;/);assert.match(packet.text,/Unlinked/);assert.doesNotMatch(packet.text,/@everyone|<two>|HIDDEN/);
 const links=packet.reply_markup.inline_keyboard;
 assert.equal(links[0][0].url,'https://hris.thenextperience.com'+batch.path);
 assert.equal(links[1][0].url,'https://t.me/TNGHRIS_BOT?start=due_'+cycle);
 await telegramSend('13','Reply',batch.path,'Open',{reply:true});
 assert.equal(packet.reply_markup.force_reply,true);
}finally{globalThis.fetch=originalFetch;}
console.log('Deliverables passed private replies, group commands, protected details, mentions and both submission links.');

const earlierText = telegramMessage({category:'theft_earlier',payload:{observation:'sensitive'}});
assert.match(earlierText,/Theft report\nEarlier incident/);
assert.doesNotMatch(earlierText,/Urgent|sensitive|Live/);
assert.match(telegramMessage({category:'theft_earlier',payload:{reminder:true}}),/Theft report\nReminder/);
assert.match(telegramMessage({category:'theft_live'}),/Urgent/);
assert.doesNotMatch(telegramMessage({category:'theft_live',payload:{incident_type:'food_drink'}}),/theft/i);
const reportPath='/operations?view=BOD%20Report%20Inbox&unit=unit&report=report';
const reportJobs=[{id:'example',lease:'lease',kind:'notification',chat_id:'123',category:'theft_earlier',path:reportPath,payload:{incident_type:'theft'}}];
let reviewed=false;
await drainTelegram(undefined,async action=>action==='claim'?reportJobs.splice(0,1):{ok:true},async(chat,text,path,label)=>{
  assert.match(text,/Theft report/);
  assert.equal(telegramUrl(path),'https://hris.thenextperience.com'+reportPath);
  assert.equal(label,'Review report in HRIS');
  reviewed=true;
  return {status:'sent'};
},async()=>{});
assert.ok(reviewed);
