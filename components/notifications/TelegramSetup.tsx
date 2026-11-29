import React, {useEffect,useState} from 'react';
import Card from '../ui/Card';
import {supabase} from '../../services/supabaseClient';
async function request(action:string) {
 const {data}=await supabase.auth.getSession();
 if(!data.session) throw new Error('Please sign in again.');
 const response=await fetch('/api/phone-push?telegram=account',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${data.session.access_token}`},body:JSON.stringify({action})});
 const result=await response.json();if(!response.ok) throw new Error(result.error || 'Telegram request failed');return result;
}
export default function TelegramSetup() {
 const [status,setStatus]=useState<any>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[link,setLink]=useState('');
 const refresh=async()=>{try{const s=await request('status');setStatus(s);if(s.connected)setLink('');}catch(e:any){setMessage(e.message);}};
 useEffect(()=>{void refresh();const onFocus=()=>void refresh();window.addEventListener('focus',onFocus);return()=>window.removeEventListener('focus',onFocus);},[]);
 useEffect(()=>{if(!link)return;const id=window.setInterval(()=>void refresh(),5000);return()=>window.clearInterval(id);},[link]);
 const act=async(action:string)=>{
  setBusy(true);setMessage('');
  try {const r=await request(action);if(action==='link'){setLink(r.url);setMessage('Open Telegram below and press Start. This personal link expires in 10 minutes.');}else if(action==='test'){setMessage(r.message);}else{setLink('');setStatus(r);setMessage('Telegram disconnected. Your HRIS and email notifications remain available.');}}
  catch(e:any){setMessage(e.message);}finally{setBusy(false);}
 };
 const button='rounded-lg px-4 py-2 text-sm font-medium border border-gray-300 dark:border-gray-600 disabled:opacity-50';
 return <Card title="Telegram notifications">
  <p className="text-sm text-gray-600 dark:text-gray-300 mb-3">Receive private alerts from @TNGHRIS_BOT for new HRIS notifications. Details and acknowledgments stay in HRIS. Connecting enables these alerts.</p>
  <p className="font-medium mb-3">{status?.connected?`Connected${status.username?` · @${status.username}`:''}`:status?'Not connected':'Checking connection…'}</p>
  <div className="flex flex-wrap gap-2">
   {status?.connected?<><button className={button} disabled={busy} onClick={()=>act('test')}>Send test notification</button><button className={button} disabled={busy} onClick={()=>act('disconnect')}>Disconnect Telegram</button></>:<button className={button} disabled={busy} onClick={()=>act('link')}>{link?'Generate new link':'Connect Telegram'}</button>}
   {link&&<a className="rounded-lg px-4 py-2 text-sm font-medium bg-blue-600 text-white" href={link} target="_blank" rel="noopener noreferrer">Open Telegram</a>}
   <button className={button} disabled={busy} onClick={()=>void refresh()}>Refresh status</button>
  </div>
  {message&&<p role="status" className="mt-3 text-sm">{message}</p>}
 </Card>;
}
