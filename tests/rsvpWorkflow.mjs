import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
const require=createRequire(import.meta.url),ts=require('typescript');
function compile(name,overrides={}){
 const path=new URL('../'+name,import.meta.url);
 const result=ts.transpileModule(readFileSync(path,'utf8'),{
   fileName:name,reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
 assert.equal(result.diagnostics.length,0);
 const out={};
 Function('exports','require','fetch',result.outputText)(out,s=>{
  if(s==='node:crypto')return require(s);
  if(s in overrides)return overrides[s];
  throw Error('Unexpected dependency: '+s);
 },async (url,args)=>{requests.push(JSON.parse(args.body));return {json:async()=>({ok:true})}});
 return out;
}
const requests=[],logic=compile('modules/rsvp/logic.ts'),format=compile('modules/rsvp/format.ts'),stub={'./phonePush.js':{},'../modules/rsvp/format.js':format};
const bot=compile('server/telegram.ts',stub),webhook=compile('server/telegramMeeting.ts',stub);
const id='00000000-0000-4000-8000-000000000001',path='/helpdesk/announcements?rsvp='+id;
test('unit selection, overlap, manual exclusion and clearing',()=>{
 let ids=logic.changeUnit(['a'],['a','b'],true);
 assert.deepEqual(ids,['a','b']);
 assert.deepEqual(logic.changeUnit(ids,['a'],false),['b']);
 assert.deepEqual(logic.changeUnit(ids,ids,false),[]);
});
test('Manila scheduling and display round-trip',()=>{
 assert.equal(logic.instant('2030-02-04T09:00'),'2030-02-04T01:00:00.000Z');
 assert.equal(logic.local(logic.instant('2030-02-04T09:00')),'2030-02-04T09:00');
 assert.equal(logic.instant(''),null);
});
test('totals, spreadsheet formula escaping and private reason excluded',()=>{
 const rows=[{response:'attending'},{response:'unable',name:'=BAD',reason:'private details'},{}];
 assert.deepEqual(logic.countReplies(rows),{answered:2,pending:1,attending:1,unable:1});
 const output=logic.safeCSV(rows);
 assert.ok(!output.includes('private details')&&output.includes("'=BAD"));
});
test('mocked Telegram sender uses two actions and a signed-in fallback, never a reason',async()=>{
 const job={id,category:'rsvp',kind:'notification',chat_id:'100',path,payload:{kind:'meeting',title:'Team',venue:'Room A',
 starts_at:'2030-02-04T01:00:00.000Z',audience:'initial',message:'Please reply',paid:true,reason:'SECRET'}};
 const result=await bot.drainTelegram(id,async op=>op==='claim'?[job]:null,bot.telegramSend,async()=>{});
 assert.equal(result.accepted,1);
 const msg=requests.at(-1),keys=msg.reply_markup.inline_keyboard;
 assert.ok(msg.protect_content&&msg.text.includes('Room A')&&msg.text.includes('Paid meeting time')&&!msg.text.includes('SECRET'));
 assert.equal(keys[0][0].callback_data,'rsvp:'+id);
 assert.equal(keys[1][0].url,'https://hris.thenextperience.com'+path+'&reply=unable');
 assert.equal(keys[2][0].url,'https://hris.thenextperience.com'+path);
 for(const [kind,confirmed,length] of [['info',false,1],['meeting',true,1],['ack',false,2]]){
   await bot.telegramSend('100','Test',path,'Open',{rsvp:{id,kind,confirmed}});
   assert.equal(requests.at(-1).reply_markup.inline_keyboard.length,length);
 }
 await bot.telegramSend('100','Test','/dashboard');
 assert.equal(requests.at(-1).reply_markup.inline_keyboard[0][0].text,'Open in HRIS');
 assert.equal(bot.telegramUrl('https://example.org'),'https://hris.thenextperience.com/notifications');
});
test('callback refuses mismatched senders, groups, forwarded messages, bots and invalid job IDs',async()=>{
 const base={data:'rsvp:'+id,id:'cb1',from:{id:100},message:{chat:{type:'private',id:100}}};
 let calls=0;
 const record=async(job,chat)=>{assert.equal(job,id);assert.equal(chat,'100');calls++;return 'attending'};
 for(const patch of [{from:{id:200}},{from:{id:100,is_bot:true}},{message:{chat:{type:'group',id:100}}},
  {message:{...base.message,forward_origin:{}}},{data:'rsvp:bogus'},{id:''}]){
  await webhook.replyToMeeting({...base,...patch},record);
 }
 assert.equal(calls,0);
 assert.equal((await webhook.replyToMeeting(base,record)).ok,true);
 assert.equal(requests.at(-1).show_alert,true);
 assert.match(requests.at(-1).text,/confirmed as attending/);
 assert.equal(calls,1);
});
test('render HRIS page and validate private draft gating and employee forms with mocked RPCs',async()=>{
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
 const notice={id,title:'Sample notice',venue:'Sample venue',body:'Example body',state:'draft',kind:'meeting',paid:true,
 starts_at:'2030-02-04T01:00:00.000Z',members:[{name:'Visible',person:'r',unit_name:'Alpha',channel:'Not linked'}]};
 for(const mode of ['owner','other','locked','draft','respond','decline','editor','tracker','empty']){
  const isManager=['owner','other','locked','draft','editor','tracker'].includes(mode);
  const states=[{manager:isManager,mine:mode==='owner'?[{...notice,release_locked:true,total:2}]:[],inbox:isManager||mode==='empty'?[]:[{...notice,state:'sent',reason_required:true}]},
   mode==='locked'?{...notice,release_locked:true}:mode==='draft'?notice:mode==='tracker'?{...notice,state:'sent',sent_at:'2026-01-01'}:undefined,
   mode==='editor'?{...notice,starts_at:'2030-02-04T09:00'}:undefined];
  const Fake={...React,useEffect:()=>{},useState:v=>[states.length?states.shift():v,()=>{}]};
  const view=compile('modules/rsvp/MeetingNotices.tsx',{
   react:{...Fake,default:Fake},'react-router-dom':{useLocation:()=>({search:'?rsvp='+id+(mode==='decline'?'&reply=unable':'')})},
   '../../services/supabaseClient':{supabase:{rpc:()=>assert.fail('render cannot submit')}},'./logic':logic,'./format':format
  });
  const html=renderToStaticMarkup(React.createElement(view.default));
  if(mode==='owner')assert.ok(html.includes('My drafts (1)')&&html.includes('Locked draft')&&html.includes('Sample notice'));
  if(mode==='other')assert.ok(html.includes('My drafts (0)')&&!html.includes('Sample notice'));
  if(mode==='locked'){
   assert.ok(html.includes('Release locked')&&html.includes('Edit recipients'));
   for(const label of ['Send now','Schedule release','Add optional reminder','Duplicate as draft','Remind all pending'])assert.ok(!html.includes(label));
  }
  if(mode==='draft')assert.match(html,/disabled="">Send now/);
  if(mode==='respond')assert.ok(html.includes('I’ll attend')&&!html.includes('Release options'));
  if(mode==='decline')assert.match(html,/disabled="">Submit privately/);
  if(mode==='editor')assert.ok(html.includes('Custom type')&&html.includes('Telegram preview')&&html.includes('Employee response')&&html.includes('Save private draft')&&!html.includes('Send now'));
  if(mode==='tracker')assert.ok(html.includes('Remind all pending'));
  if(mode==='empty')assert.ok(!html.includes('Sample notice'));
 }
});

test('literal text, list numbering and UTF-16 formatting after emoji',()=>{
 const formatting=[{insert:'☕ & '},{insert:'Team',attributes:{bold:true,link:'ignored'}},{insert:'\n',attributes:{list:'bullet'}},
  {insert:'A'},{insert:'\n',attributes:{list:'ordered'}},{insert:'B',attributes:{italic:true,underline:true}},{insert:'\n',attributes:{list:'ordered'}}];
 const {entities,text}=format.presentation({title:'A < B',category:'Briefing',message:'☕ & Team\nA\nB',formatting,kind:'meeting',starts_at:'2030-02-04T01:00:00Z'});
 assert.ok(text.includes('9:00 AM')&&text.endsWith('• ☕ & Team\n1. A\n2. B'));
 assert.deepEqual(entities.slice(-3).map(e=>[e.type,text.slice(e.offset,e.offset+e.length)]),[['bold','Team'],['italic','B'],['underline','B']]);
 assert.deepEqual(format.cleanOps('safe',[{insert:{image:'ignored'}}]),[{insert:'safe\n'}]);
 assert.ok(!format.presentation({message:'plain',formatting}).text.includes('Team'));
});
test('explicit private meeting test retains live response actions, ordinary tests unchanged',async()=>{
 const job={id,category:'rsvp',kind:'test',chat_id:'100',path,payload:{kind:'meeting',title:'Demo',message:'Sample',selfTest:true}};
 await bot.drainTelegram(id,async op=>op==='claim'?[job]:null,bot.telegramSend,async()=>{});
 const msg=requests.at(-1);
 assert.equal(msg.entities[0].type,'bold');
 assert.deepEqual(msg.reply_markup.inline_keyboard.slice(0,2).map(r=>r[0].style),['success','primary']);
 assert.match(bot.telegramMessage({...job,chat_id:'-1'}),/connection is working/);
 assert.match(bot.telegramMessage({...job,payload:{}}),/connection is working/);
});

test('private RSVP acknowledges after save and edits the same card, including on retry',async()=>{
 const url='https://hris.thenextperience.com'+path;
 const q={data:'rsvp:'+id,id:'private',from:{id:100},message:{chat:{type:'private',id:100},
  message_id:51,text:'Team',entities:[{type:'bold',offset:0,length:4}],reply_markup:{inline_keyboard:[
   [{text:'Attend',callback_data:'rsvp:'+id}],[{url:url+'&reply=unable'}],[{url}]]}}};
 for(const outcome of ['attending','ack','unable',null,'retry']){
  const calls=[];
  const api=async(method,body)=>{calls.push({method,body});return true};
  const save=async()=>{assert.equal(calls.length,0);if(outcome==='retry')throw Error('transient');return outcome};
  await webhook.replyToMeeting(q,save,api);
  const [{method,body},change]=calls;
  assert.equal(method,'answerCallbackQuery');
  assert.equal(body.show_alert,true);
  assert.equal(body.callback_query_id,q.id);
  if(outcome==='attending'||outcome==='ack'){
   assert.equal(change.method,'editMessageText');
   assert.equal(change.body.message_id,51);
   assert.equal(change.body.chat_id,100);
   assert.deepEqual(change.body.entities,q.message.entities);
   assert.equal(change.body.text,'Team\n\n'+body.text);
   assert.equal(change.body.reply_markup.inline_keyboard[0][0].url,url);
   assert.equal(change.body.reply_markup.inline_keyboard.length,outcome==='attending'?2:1);
   await webhook.replyToMeeting(q,async()=>outcome,api);
   assert.deepEqual(calls[3],change);
  }else{
   assert.equal(calls.length,1);
   assert.doesNotMatch(body.text,/✅/);
  }
 }
 const fallback=[];
 const response=await webhook.replyToMeeting(q,async()=>'attending',async method=>{
  fallback.push(method);return method==='editMessageReplyMarkup'
 });
 assert.equal(response.method,'answerCallbackQuery');
 assert.deepEqual(fallback,['answerCallbackQuery','editMessageText','editMessageReplyMarkup']);
});
test('signed setup preserves current webhook, queued messages and all other events',async()=>{
 const setup=compile('server/telegramRsvpSetup.ts',{'./telegram.js':{webhookSecret:()=>'stub'}});
 const info={url:'https://hris.thenextperience.com/api/phone-push?telegram=webhook',max_connections:20,allowed_updates:['message','edited_message']};
 const calls=[];
 const api=async(method,body)=>{
  if(method==='getWebhookInfo')return info;
  assert.equal(method,'setWebhook');calls.push(body);info.allowed_updates=body.allowed_updates;
 };
 assert.equal((await setup.meetingSubscription(false,api)).callbacks,'disabled');
 assert.equal(calls.length,0);
 for(let i=0;i<2;i++)assert.equal((await setup.meetingSubscription(true,api)).callbacks,'enabled');
 assert.deepEqual(calls,[{url:info.url,max_connections:20,secret_token:'stub',drop_pending_updates:false,
  allowed_updates:['message','edited_message','callback_query']}]);
 info.allowed_updates=[];
 assert.equal((await setup.meetingSubscription(true,api)).callbacks,'enabled');
 info.url='https://example.com';
 assert.equal((await setup.meetingSubscription(true,api)).callbacks,'unrecognized target');
 assert.equal(calls.length,1);
});

test('one shared notice renders one employer per account across multiple units',async()=>{
 const notice={kind:'meeting',title:'Team huddle',category:'Company meeting',rsvp_deadline:'2030-02-03T10:00:00Z',venue:'Office',message:'Welcome',starts_at:'2030-02-04T01:00:00Z'};
 const people=[{person:'one',employer:'North Inc.',employer_source:'payroll'},
 {person:'two',employer:'South Corp.',employer_source:'individual'},
 {person:'three',employer:'North Inc.',employer_source:'review'}];
 assert.deepEqual(logic.employerCounts(people),[['North Inc.',2],['South Corp.',1]]);
 assert.deepEqual(logic.reviewedEmployers(people).two,['South Corp.','individual']);
 for(const person of people){
  const job={id,category:'rsvp',kind:'notification',chat_id:'100',path,payload:{...notice,employer:person.employer}};
  await bot.drainTelegram(id,async op=>op==='claim'?[job]:null,bot.telegramSend,async()=>{});
  const msg=requests.at(-1);
  assert.ok(msg.text.startsWith(person.employer+'\nHuman Resources'));
  assert.ok(msg.text.includes('Venue · Office'));
  assert.ok(msg.text.includes('RSVP by Sunday, February 3, 2030 at 6:00 PM'));
  assert.ok(!msg.text.includes('Company meeting'));
  const first=msg.entities[0];
  assert.equal(msg.text.slice(first.offset,first.offset+first.length),person.employer);
  assert.ok(!msg.text.includes(person.employer==='North Inc.'?'South Corp.':'North Inc.'));
  assert.ok(!msg.text.includes('TNG HRIS'));
 }
 const {renderToStaticMarkup}=require('react-dom/server'),React=require('react');
 const detail={...notice,body:notice.message,employer:'North Inc.',state:'sent',id,reason_required:true};
 const states=[{manager:false,mine:[],inbox:[detail]}];
 const Fake={...React,useEffect:()=>{},useState:v=>[states.length?states.shift():v,()=>{}]};
 const view=compile('modules/rsvp/MeetingNotices.tsx',{react:{...Fake,default:Fake},'react-router-dom':{useLocation:()=>({search:'?rsvp='+id+'&reply=unable'})},
   '../../services/supabaseClient':{},'./logic':logic,'./format':format});
 const html=renderToStaticMarkup(React.createElement(view.default));
 assert.ok(html.includes('Private response for North Inc.')&&!html.toLowerCase().includes('your employer')&&html.includes('6:00 PM'));
 assert.ok(!html.includes('South Corp.'));
});
test('name maintenance checks identity, is idempotent and preserves the bot handle',async()=>{
 const setup=compile('server/telegramRsvpSetup.ts',{'./telegram.js':{}});
 const names={'':'Old name',en:'Old name',tl:''};
 const writes=[];
 const api=async(method,opts)=>{
  if(method==='getMe')return {is_bot:true,username:'TNGHRIS_BOT'};
  if(method==='getMyName')return {name:names[opts.language_code]};
  assert.equal(method,'setMyName');writes.push(opts);names[opts.language_code]=opts.name;
 };
 await setup.noticeBotName(false,api);assert.equal(writes.length,0);
 for(let i=0;i<2;i++)assert.equal((await setup.noticeBotName(true,api)).names.default,'HR Notices');
 assert.deepEqual(writes.map(r=>r.language_code),['','en']);
 assert.equal((await setup.noticeBotName(true,async()=>({is_bot:true,username:'unrelated'}))).matched,false);
});
test('private document preview and live copy use only the assigned private chat and safe link',async()=>{
 const payload={employer:'Sample Inc.',selfTest:true,title:'Secret document',body:'Secret body'};
 const sample={id,category:'document_preview',kind:'test',chat_id:'100',path:'/my-documents?sample='+id,payload};
 const deliver=async job=>bot.drainTelegram(id,async op=>op==='claim'?[job]:null,bot.telegramSend,async()=>{});
 const prior=requests.length;
 for(const patch of [{group:true},{chat_id:'-5'},{kind:'notification'},{path:'/notifications'},{path:'https://example.com'},{payload:{...payload,selfTest:false}}]){
   await deliver({...sample,...patch});
 }
 assert.equal(requests.length,prior)
 for(const job of [sample,{...sample,kind:'notification',category:'document_copy',path:'/my-documents?copy='+id}]){
  await deliver(job);
  const msg=requests.at(-1);
  assert.equal(msg.chat_id,'100');
  assert.equal(msg.protect_content,true);
  assert.equal(msg.text.startsWith('TEST ONLY'),job.kind==='test');
  assert.ok(msg.text.includes('Sample Inc.')&&msg.text.includes("Following today's company meeting")&&!msg.text.includes('Secret'))
  assert.deepEqual(msg.entities.map(e=>msg.text.slice(e.offset,e.offset+e.length)),['Sample Inc.','🔴 URGENT HR NOTICE']);
  assert.deepEqual(msg.reply_markup.inline_keyboard,[[{text:'Open Document Now',url:'https://hris.thenextperience.com'+job.path}]])
 }
 assert.equal(requests.length,prior+2)
});

test('sign-in returns to private document links only on exact local routes',()=>{
 let from, destination, reset=false;
 const Login=compile('pages/Login.tsx',{
  react:{default:{createElement:()=>null},useState:x=>[typeof x==='function'?x():x,()=>{}],useEffect:f=>f()},
  'react-router-dom':{useLocation:()=>({state:{from}}),useNavigate:()=>v=>{destination=v}},
  '../hooks/useAuth':{useAuth:()=>({user:{status:'Active',mustChangePassword:reset}})},
  '../context/AuthContext':{},'../services/recognitionLetterLinks':{recognitionLetterDestination:()=>null},
  '../services/approvalNavigation':{DASHBOARD_PENDING_APPROVALS:'/approvals'},
  '../services/loginStorage':{rememberedEmail:()=>''},'../hooks/useInstallOffer':{useInstallOffer:()=>false},
  '../components/icons/GoogleIcon':{}
 }).default;
 const go=path=>{from=path;destination=null;Login();return destination};
 const sample='/my-documents?sample='+id;
 for(const route of ['/employees/contracts?tab=documents&test=email','/my-documents',sample,'/my-documents?sign='+id,'/my-documents?copy='+id,'/approvals','/notifications'])assert.equal(go(route),route);
 for(const bad of ['//example.org'+sample,sample+'&next=x',sample+'#more',sample+'\n','/my-documents?copy=bad','/my-documents?sample='])assert.equal(go(bad),'/dashboard');
 reset=true;
 assert.equal(go(sample),'/reset-password');
});
