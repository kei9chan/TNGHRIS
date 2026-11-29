import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { pushClient, signPush } from './phonePush.js';
export const telegramConfigured = () => Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.PHONE_PUSH_SIGNING_SECRET);
export const webhookSecret = () => createHmac('sha256', process.env.TELEGRAM_BOT_TOKEN || '').update('tng-hris-telegram-webhook-v1').digest('hex');
export function validWebhook(secret: unknown) {
  return telegramConfigured() && typeof secret === 'string' && /^[a-f0-9]{64}$/.test(secret) && timingSafeEqual(Buffer.from(secret), Buffer.from(webhookSecret()));
}
export function validDispatch(body: any) {
  if (!telegramConfigured() || !Number.isSafeInteger(body?.timestamp) || Math.abs(Date.now()/1000-body.timestamp)>120 || !/^[a-f0-9-]{36}$/.test(body?.nonce || '') || !/^[a-f0-9]{64}$/.test(body?.signature || '')) return false;
  return timingSafeEqual(Buffer.from(body.signature), Buffer.from(signPush(body.timestamp,body.nonce,'telegram:dispatch','{}')));
}
export async function telegramRpc(action: string, args: any) {
  const timestamp=Math.floor(Date.now()/1000), nonce=randomUUID(), payload=JSON.stringify(args);
  const {data,error}=await pushClient().rpc('telegram_worker',{p_timestamp:timestamp,p_nonce:nonce,p_action:action,p_payload:payload,p_signature:signPush(timestamp,nonce,`telegram:${action}`,payload)});
  if(error) throw new Error('Telegram operation unavailable');
  return data;
}
export async function telegramSend(chatId: string, text: string) {
  try {
    const response=await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`,{
      method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(7000),
      body:JSON.stringify({chat_id:chatId,text,protect_content:true,reply_markup:{inline_keyboard:[[{text:'Open in HRIS',url:'https://hris.thenextperience.com/notifications'}]]}})
    });
    const data=await response.json();
    return data.ok ? 'sent' : [403].includes(data.error_code) ? 'blocked' : 'retry';
  } catch { return 'retry'; }
}
export async function drainTelegram(jobId?: string, rpc=telegramRpc, send=telegramSend) {
  const jobs=await rpc('claim',{job_id:jobId || null});
  const results:any[]=[];
  // Sequential delivery stays within Telegram's broadcast limit. One alert per chat per second.
  const sentChats=new Set<string>();
  for(const job of jobs) {
    if(sentChats.has(job.chat_id)) await new Promise(resolve=>setTimeout(resolve,1100));
    const status=await send(job.chat_id,job.kind==='test'?'TNG HRIS: Your Telegram connection is working.':'TNG HRIS: You have a new notification. Sign in to HRIS to review it.');
    const result={id:job.id,lease:job.lease,status};
    await rpc('finish',{results:[result]}); results.push(result);sentChats.add(job.chat_id);
  }
  return {accepted:results.filter(r=>r.status==='sent').length,total:results.length};
}
