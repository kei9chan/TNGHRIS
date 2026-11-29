import { requirePushUser } from '../server/phonePush.js';
import { telegramConfigured, drainTelegram } from '../server/telegram.js';
export const config={maxDuration:60};
export default async function handler(req:any,res:any) {
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST') return res.status(405).json({error:'Method not allowed'});
 try {
  const client=await requirePushUser(req);
  if(!telegramConfigured()) return res.status(503).json({error:'Telegram setup is not available yet.'});
  const action=req.body?.action || 'status';
  if(!['status','link','disconnect','test'].includes(action)) return res.status(400).json({error:'Unsupported action'});
  const {data,error}=await client.rpc('telegram_account',{p_action:action});
  if(error) return res.status(error.code==='42501'?403:400).json({error:error.message});
  if(action==='test') {
   const sent=await drainTelegram(data.job_id);
   return res.status(200).json({message:sent.accepted?'Test alert accepted by Telegram. Check your chat with TNG HRIS.':'Test queued. If you blocked the bot, reconnect and try again.'});
  }
  return res.status(200).json(data);
 } catch(e:any) {return res.status(e.status || 503).json({error:e.status?e.message:'Telegram is temporarily unavailable. Please try again.'});}
}
