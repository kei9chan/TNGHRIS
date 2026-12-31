import { randomUUID } from 'node:crypto';
import { pushClient, signPush } from './phonePush.js';

async function record(job:string,chat:string) {
 const timestamp=Math.floor(Date.now()/1000),nonce=randomUUID();
 const payload=JSON.stringify({job,chat});
 const {data,error}=await pushClient().rpc('announcement_bot_reply',{
   p_timestamp:timestamp,p_nonce:nonce,p_payload:payload,
   p_signature:signPush(timestamp,nonce,'telegram:rsvp',payload)
 });
 if(error && error.code!=='P0001' && error.code!=='42501')throw new Error('Try again');
 return data;
}

// Called only after the Telegram webhook secret is verified. Answer through
// the webhook response so there is no second chat message or outbound retry.
export async function replyToMeeting(q:any,save=record) {
 const chat=q?.message?.chat;
 const job=typeof q?.data==='string' && q.data.match(/^rsvp:([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/);
 if(!job||typeof q.id!=='string'||!q.id||q.from?.is_bot||!Number.isSafeInteger(chat?.id)||
  chat.id<=0||chat.type!=='private'||q.from?.id!==chat.id||q.message?.forward_origin)return {ok:true};
 const status=await save(job[1],String(chat.id));
 const text=status==='attending'?'You’re confirmed. Receipt acknowledged.':
   status==='ack'?'Receipt acknowledged.':status==='unable'?'Your earlier response is unchanged. Open HRIS to change it.':
   'This response is unavailable. Please open HRIS.';
 return {method:'answerCallbackQuery',callback_query_id:q.id,text,show_alert:true};
}
