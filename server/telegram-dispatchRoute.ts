import { meetingSubscription, noticeBotName } from './telegramRsvpSetup.js';
import { validDispatch, drainTelegram } from './telegram.js';
import { pushClient } from './phonePush.js';
export const config={maxDuration:60};
export default async function handler(req:any,res:any) {
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST') return res.status(405).json({error:'Method not allowed'});
 const mode=req.body?.rsvp;
 if(mode!==undefined&&mode!=='check'&&mode!=='enable'&&mode!=='name'&&mode!=='rename')return res.status(400).json({error:'Unsupported mode'});
 const payload=mode?JSON.stringify({rsvp:mode}):'{}';
 if(!validDispatch(req.body,payload)) return res.status(401).json({error:'Unauthorized'});
 try {
  const {error}=await pushClient().rpc('telegram_worker',{p_timestamp:req.body.timestamp,p_nonce:req.body.nonce,p_action:'dispatch',p_payload:payload,p_signature:req.body.signature});
  if(error) return res.status(401).json({error:'Expired or replayed dispatch'});
  if(mode){
   if(process.env.VERCEL_ENV!=='production')return res.status(403).json({error:'Production only'});
   if(mode==='name'||mode==='rename')return res.status(200).json(await noticeBotName(mode==='rename'));
   return res.status(200).json(await meetingSubscription(mode==='enable'));
  }
  return res.status(200).json(await drainTelegram());
 } catch {return res.status(503).json({error:'Telegram delivery unavailable'});}
}
