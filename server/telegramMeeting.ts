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

// Edit the existing private card instead of sending additional chat messages.
// Telegram can redeliver a callback, so editing must be safe to repeat.
async function botCall(method:string,body:object){
 try{
  const res=await fetch('https://api.telegram.org/bot'+process.env.TELEGRAM_BOT_TOKEN+'/'+method,{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
   redirect:'error',signal:AbortSignal.timeout(3500)
  });
  return (await res.json()).ok===true;
 }catch{return false}
}
const receiptText={
 attending:'✅ You’re confirmed as attending. Receipt acknowledged.',
 ack:'✅ Acknowledgment received.',
 unable:'Your earlier response is unchanged. Open HRIS to change it.',
 unavailable:'Attendance could not be confirmed. Open HRIS to check this notice.',
 retry:'HRIS could not confirm your response. Tap again or open HRIS.'
};
async function markCard(q:any,status:'attending'|'ack',api:typeof botCall){
 const m=q.message,rows=m.reply_markup?.inline_keyboard;
 if(!Number.isSafeInteger(m.message_id)||m.message_id<=0||!Array.isArray(rows))return;
 // Reuse only the original HRIS links. Keep the decline/change path available.
 const links=rows.flat().filter(b=>typeof b?.url==='string'&&
  /^https:\/\/hris\.thenextperience\.com\/helpdesk\/announcements\?rsvp=[a-f0-9-]{36}(&reply=unable)?$/.test(b.url));
 const open=links.find(b=>!b.url.endsWith('&reply=unable'));
 if(!open)return;
 const label=status==='attending'?'✓ Attending · Response recorded':'✓ Acknowledged';
 const keyboard=[[{text:label,style:'success',url:open.url}]];
 if(status==='attending'&&links.some(b=>b.url===open.url+'&reply=unable')){
  keyboard.push([{text:'Unable to attend',style:'primary',url:open.url+'&reply=unable'}]);
 }
 const card={chat_id:m.chat.id,message_id:m.message_id,reply_markup:{inline_keyboard:keyboard}};
 const receipt=receiptText[status];
 if(typeof m.text==='string'&&m.text.length+receipt.length+2<=4096&&!m.text.endsWith(receipt)){
  const changed=await api('editMessageText',{...card,text:m.text+'\n\n'+receipt,
   entities:m.entities||[],link_preview_options:{is_disabled:true}});
  if(changed)return;
 }
 if(!await api('editMessageReplyMarkup',card))console.warn('RSVP receipt card edit unavailable');
}

// Only called after verifying the Telegram webhook secret.
export async function replyToMeeting(q:any,save=record,api=botCall) {
 const chat=q?.message?.chat;
 const job=typeof q?.data==='string' && q.data.match(/^rsvp:([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/);
 if(!job||typeof q.id!=='string'||!q.id||q.from?.is_bot||!Number.isSafeInteger(chat?.id)||
  chat.id<=0||chat.type!=='private'||q.from?.id!==chat.id||q.message?.forward_origin)return {ok:true};
 let status;
 try{status=await save(job[1],String(chat.id))}
 catch{status='retry';console.warn('RSVP response could not be verified')}
 const text=status==='attending'||status==='ack'||status==='unable'||status==='retry'
  ?receiptText[status as keyof typeof receiptText]:receiptText.unavailable;
 const alert={callback_query_id:q.id,text,show_alert:true};
 const answered=await api('answerCallbackQuery',alert);
 if(status==='attending'||status==='ack')await markCard(q,status,api);
 // If the synchronous request failed, let Telegram process the alert in the webhook response.
 return answered?{ok:true}:{method:'answerCallbackQuery',...alert};
}
