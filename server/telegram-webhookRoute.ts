import { replyToMeeting } from './telegramMeeting.js';
import { stock86Update } from './telegramStock86.js';
import { validWebhook, telegramRpc, telegramControl, deliverableUpdate, deliverableReply } from './telegram.js';
export const config={maxDuration:30};
export default async function handler(req:any,res:any) {
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST') return res.status(405).json({error:'Method not allowed'});
 if(!validWebhook(req.headers?.['x-telegram-bot-api-secret-token'])) return res.status(401).json({error:'Unauthorized'});
 if(req.body?.callback_query){
  try {return res.status(200).json(await replyToMeeting(req.body.callback_query));}
  catch {return res.status(503).json({error:'Please retry'});}
 }
 const m=req.body?.message;
 const event=deliverableUpdate(req.body);
 if(event){
  try{
   const outcome=await telegramRpc('group_event',event);
   if(event.command==='deliverable_connect'){
    if(outcome.status==='connected')await deliverableReply(event.chat_id,'Group connected. An Admin or the HR Head can now select this group for reminders.','/deliverables?view=schedules',false);
   }else if('cycle' in event&&outcome.status!=='duplicate'){
    const path='/deliverables?cycle='+event.cycle;
    const prompt=outcome.status==='open'||outcome.status==='invalid';
    const text=outcome.status==='submitted'?'Update recorded. No further response is needed for this cycle.':
      outcome.status==='connect'?'Connect Telegram in My Profile first, then open the reminder again.':
      prompt?((outcome.status==='invalid'?outcome.message:outcome.name)+'\nReply to this message with your update or “No pending items”.\nHRIS ref '+event.cycle):
      'This update is unavailable for your linked account.';
    await deliverableReply(event.chat_id,text,outcome.status==='connect'?'/my-profile':path,prompt);
   }
   return res.status(200).json({ok:true});
  }catch{return res.status(503).json({error:'Please retry'});}
 }
 if(['group','supergroup'].includes(m?.chat?.type)) {
  try {
   if(Number.isSafeInteger(m.migrate_to_chat_id)&&m.migrate_to_chat_id<0)await telegramRpc('group_migrate',{old_chat:String(m.chat.id),new_chat:String(m.migrate_to_chat_id)});
   else {const event=stock86Update(req.body);if(event)await telegramRpc('group_event',event);}
   return res.status(200).json({ok:true});
  }catch{return res.status(503).json({error:'Please retry'});}
 }

 if(m?.chat?.type!=='private' || m.from?.is_bot || m.from?.id!==m.chat.id) return res.status(200).json({ok:true});
 const token=typeof m.text==='string'?m.text.match(/^\/start(?:@TNGHRIS_BOT)? ([a-f0-9]{48})$/i)?.[1]:null;
 try {
  if(token) {
   const result=await telegramRpc('connect',{token,chat_id:String(m.chat.id),username:m.from.username || null});
   if(result.connected) await telegramControl(String(m.chat.id),'Connected to HR Notices. You can receive personal alerts, deadline reminders and an 8 AM Philippine-time action summary when you have pending work. Review details and manage Telegram in your HRIS profile.');
  } else if(m.text==='/start' || m.text==='/help') {
   await telegramControl(String(m.chat.id),'To connect your account, sign in to HR Notices, open your own profile and select Connect Telegram. Then open the personal link and press Start.');
  }
  return res.status(200).json({ok:true});
 } catch {return res.status(503).json({error:'Please retry'});}
}
