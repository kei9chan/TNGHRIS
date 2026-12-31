import { webhookSecret } from './telegram.js';

// Only called by the signed production dispatch route. Never replace an
// unrelated bot endpoint or discard pending updates during an upgrade.
const knownTargets=new Set([
 'https://tnghris-omega.vercel.app/api/phone-push?telegram=webhook',
 'https://hris.thenextperience.com/api/phone-push?telegram=webhook'
]);
async function call(method:string,body:object={}){
 const result=await fetch('https://api.telegram.org/bot'+process.env.TELEGRAM_BOT_TOKEN+'/'+method,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  redirect:'error',signal:AbortSignal.timeout(5000)
 });
 const data=await result.json();
 if(!data.ok)throw Error('Webhook check unavailable');
 return data.result;
}
export async function meetingSubscription(repair:boolean,api=call){
 const info=await api('getWebhookInfo');
 if(!info.url)return {callbacks:'unregistered'};
 if(!knownTargets.has(info.url))return {callbacks:'unrecognized target'};
 const updates=info.allowed_updates;
 // An omitted/default selection already includes callback queries.
 if(updates==null||(Array.isArray(updates)&&(!updates.length||updates.includes('callback_query')))){
  return {callbacks:'enabled',pending:info.pending_update_count,lastError:info.last_error_date||null};
 }
 if(!Array.isArray(updates)||!updates.every(v=>typeof v==='string')||info.has_custom_certificate)
  return {callbacks:'manual review'};
 if(!repair)return {callbacks:'disabled',updates};
 await api('setWebhook',{url:info.url,allowed_updates:[...updates,'callback_query'],
  max_connections:info.max_connections,secret_token:webhookSecret(),drop_pending_updates:false});
 return meetingSubscription(false,api);
}

// Explicit signed maintenance action only. Never change a different bot or its handle.
export async function noticeBotName(rename:boolean,api=call){
 const me=await api('getMe');
 if(!me?.is_bot||me.username?.toLowerCase()!=='tnghris_bot')return {matched:false};
 const name='HR Notices';
 const names:Record<string,string>={};
 for(const language_code of ['','en','tl']){
  const current=(await api('getMyName',{language_code})).name;
  if(rename&&current!==name&&(!language_code||current)){
   await api('setMyName',{name,language_code});
   names[language_code||'default']=(await api('getMyName',{language_code})).name;
  }else names[language_code||'default']=current;
 }
 return {matched:true,names};
}
