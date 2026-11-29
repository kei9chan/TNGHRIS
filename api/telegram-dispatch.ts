import { validDispatch, drainTelegram } from '../server/telegram.js';
import { pushClient } from '../server/phonePush.js';
export const config={maxDuration:60};
export default async function handler(req:any,res:any) {
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST') return res.status(405).json({error:'Method not allowed'});
 if(!validDispatch(req.body)) return res.status(401).json({error:'Unauthorized'});
 try {
  const {error}=await pushClient().rpc('telegram_worker',{p_timestamp:req.body.timestamp,p_nonce:req.body.nonce,p_action:'dispatch',p_payload:'{}',p_signature:req.body.signature});
  if(error) return res.status(401).json({error:'Expired or replayed dispatch'});
  return res.status(200).json(await drainTelegram());
 } catch {return res.status(503).json({error:'Telegram delivery unavailable'});}
}
