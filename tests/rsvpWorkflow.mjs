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
const requests=[],logic=compile('modules/rsvp/logic.ts'),stub={'./phonePush.js':{}};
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
 assert.equal((await webhook.replyToMeeting(base,record)).method,'answerCallbackQuery');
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
   '../../services/supabaseClient':{supabase:{rpc:()=>assert.fail('render cannot submit')}},'./logic':logic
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
  if(mode==='editor')assert.ok(html.includes('Save private draft')&&!html.includes('Send now'));
  if(mode==='tracker')assert.ok(html.includes('Remind all pending'));
  if(mode==='empty')assert.ok(!html.includes('Sample notice'));
 }
});
