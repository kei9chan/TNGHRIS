import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import Card from '../ui/Card';
import TelegramIcon from './TelegramIcon';
import {telegramAccount, telegramPreferences, TELEGRAM_CONNECTION_CHANGED, type TelegramConnection, type TelegramAction} from '../../services/telegramConnectionService';

export default function TelegramSetup({compact = false, onNavigate}: {compact?: boolean; onNavigate?: () => void}) {
 const [status,setStatus]=useState<TelegramConnection|null>(null);
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
 const [message,setMessage]=useState(''),[error,setError]=useState(''),[link,setLink]=useState('');
 const [testId,setTestId]=useState('');
 const [dailySummary,setDailySummary]=useState<boolean|null>(null);
 const [alertMode,setAlertMode]=useState<'all'|'approvals'>('all');
 const mounted=useRef(true);
 const refresh=useCallback(async()=>{
  try {const next=await telegramAccount('status');if(!mounted.current)return;setStatus(next);setError('');if(next.connected)setLink('');}
  catch(e:any){if(mounted.current)setError(e.message);}
  finally{if(mounted.current)setLoading(false);}
 },[]);
 useEffect(()=>{
  mounted.current=true;void refresh();
  const onFocus=()=>void refresh();
  const onChange=(event:Event)=>{if((event as CustomEvent).detail==='link')setLink('');void refresh();};
  window.addEventListener('focus',onFocus);window.addEventListener(TELEGRAM_CONNECTION_CHANGED,onChange);
  return()=>{mounted.current=false;window.removeEventListener('focus',onFocus);window.removeEventListener(TELEGRAM_CONNECTION_CHANGED,onChange);};
 },[refresh]);
 useEffect(()=>{
  if(compact || !status?.connected)return;
  let active=true;
  telegramPreferences().then(p=>{if(active){setDailySummary(p.daily_summary);setAlertMode(p.mode||'all');}}).catch(()=>{if(active)setDailySummary(null);});
  return()=>{active=false;};
 },[compact,status?.connected]);
 const saveSummary=async(enabled:boolean)=>{
  setBusy(true);setError('');
  try {const p=await telegramPreferences(enabled);setDailySummary(p.daily_summary);setMessage(enabled?'Daily action summary enabled.':'Daily action summary turned off. Personal alerts remain enabled.');}
  catch(e:any){setError(e.message);}finally{setBusy(false);}
 };
 const saveMode=async(mode:'all'|'approvals')=>{
  setBusy(true);setError('');
  try {const p=await telegramPreferences(undefined,mode);setAlertMode(p.mode);setMessage(mode==='approvals'?'Morning approvals and urgent on-call approval alerts are enabled. Responsible BU managers also receive urgent Guest Pulse requests.':'All personal HRIS alerts are enabled.');}
  catch(e:any){setError(e.message);}finally{setBusy(false);}
 };
 useEffect(()=>{
  if(!link&&!testId)return;
  const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void refresh();},4000);
  const deadline=window.setTimeout(()=>{
   if(link){setLink('');setMessage('This connection link expired. Select Connect Telegram for a new link.');}
   if(testId){setTestId('');setMessage('Delivery is still pending. Refresh status to check again.');}
  },link?10*60*1000:2*60*1000);
  return()=>{window.clearInterval(timer);window.clearTimeout(deadline);};
 },[link,testId,refresh]);
 useEffect(()=>{
  if(!testId || status?.last_test?.id!==testId)return;
  const state=status.last_test.state;
  if(state==='sent'){setMessage('Test notification accepted by Telegram. Check your chat with TNG HRIS.');setTestId('');}
  if(state==='failed'||state==='cancelled'){setError('The test could not be delivered. Open or unblock @TNGHRIS_BOT, then reconnect.');setTestId('');}
 },[status,testId]);
 const act=async(action:TelegramAction)=>{
  setBusy(true);setError('');setMessage('');
  try {
   const result=await telegramAccount(action);if(!mounted.current)return;
   if(action==='link'){
    const url=new URL(result.url);
    if(url.origin!=='https://t.me'||url.pathname!=='/TNGHRIS_BOT')throw new Error('Invalid Telegram connection link. Please try again.');
    setLink(result.url);setMessage('Open Telegram and press Start. Your personal link is valid for 10 minutes.');
   } else if(action==='test'){
    setTestId(result.job_id);setMessage('Test queued. It normally arrives within a minute; this status updates automatically.');void refresh();
   } else {setLink('');setTestId('');setStatus(result);setMessage('Telegram disconnected. HRIS and email notifications remain available.');}
  } catch(e:any){if(mounted.current)setError(e.message);}finally{if(mounted.current)setBusy(false);}
 };
 const button='rounded-lg px-4 py-2 text-sm font-medium border border-gray-300 dark:border-gray-600 disabled:opacity-50';
 const connectedLabel=status?.username?`Connected as @${status.username}`:'Private HRIS alerts';
 if(compact){
  const row='flex min-h-14 w-full items-center gap-2 px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 disabled:opacity-60 dark:text-slate-100 dark:hover:bg-slate-700';
  return <div>
   {status?.connected?<Link to="/my-profile#telegram-notifications" onClick={onNavigate} className={row}><TelegramIcon/><span className="min-w-0"><span className="block font-semibold">Telegram connected</span><span className="block truncate text-xs text-slate-500 dark:text-slate-300">{connectedLabel} · Manage</span></span></Link>
    :link?<a className={row} href={link} target="_blank" rel="noopener noreferrer"><TelegramIcon/><span><span className="block font-semibold">Open Telegram</span><span className="block text-xs text-slate-500 dark:text-slate-300">Press Start to finish connecting</span></span></a>
    :<button type="button" onClick={()=>void act('link')} disabled={busy} className={row}><TelegramIcon/><span><span className="block font-semibold">{busy?'Preparing Telegram…':'Connect Telegram'}</span><span className="block text-xs text-slate-500 dark:text-slate-300">Receive private HRIS alerts</span></span></button>}
   {error&&<p role="alert" className="px-4 pb-2 text-sm text-red-600 dark:text-red-300">{error}</p>}
  </div>;
 }
 return <Card id="telegram-notifications" className="scroll-mt-20">
  <h3 className="mb-3 flex items-center gap-2 text-lg font-semibold"><TelegramIcon/>Telegram notifications</h3>
  <p className="text-sm text-gray-600 dark:text-gray-300 mb-3">Receive private alerts from @TNGHRIS_BOT for approvals, tasks, schedules, attendance, payslips, documents, evaluations, onboarding, clearance and helpdesk updates. Published announcements and confidential HR notices link back to HRIS. Details, replies and acknowledgments stay in HRIS.</p>
  <p className="font-medium mb-3">{status?.connected?`Connected${status.username?` · @${status.username}`:''}`:loading?'Checking connection…':error?'Connection status unavailable':'Not connected'}</p>
  <div className="flex flex-wrap gap-2">
   {status?.connected?<><button type="button" className={button} disabled={busy||Boolean(testId)} onClick={()=>void act('test')}>{testId?'Sending test…':'Send test notification'}</button><button type="button" className={button} disabled={busy} onClick={()=>void act('disconnect')}>Disconnect Telegram</button></>:<button type="button" className={`${button} flex items-center gap-2`} disabled={busy} onClick={()=>void act('link')}><TelegramIcon className="h-5 w-5"/>{busy?'Preparing Telegram…':link?'Generate new link':'Connect Telegram'}</button>}
   {link&&<a className="flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium bg-sky-600 text-white" href={link} target="_blank" rel="noopener noreferrer"><TelegramIcon className="h-5 w-5"/>Open Telegram</a>}
   <button type="button" className={button} disabled={busy} onClick={()=>void refresh()}>Refresh status</button>
  </div>
  {status?.connected&&<div className="mt-4 rounded-xl border border-gray-200 p-3 dark:border-gray-600">
   <label className="mb-4 block text-sm font-semibold">Which Telegram alerts do you want?<select className="mt-2 block min-h-11 w-full rounded-lg border p-2 text-gray-900 dark:border-gray-600 dark:bg-slate-800 dark:text-white" disabled={busy||dailySummary===null} value={alertMode} onChange={e=>void saveMode(e.target.value as 'all'|'approvals')}><option value="all">All personal HRIS alerts</option><option value="approvals">Morning approvals + urgent on-call requests</option></select></label>
   {alertMode==='approvals'&&<p className="mb-3 text-sm">On-call requests awaiting your approval arrive separately with the business unit, coverage dates and a direct review link. Responsible business unit managers also receive urgent Guest Pulse assistance requests. Other individual Telegram alerts are off.</p>}
   <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={dailySummary===true} disabled={busy||dailySummary===null} onChange={e=>void saveSummary(e.target.checked)}/><span><span className="font-semibold">{alertMode==='approvals'?'Morning approvals summary':'Daily action summary'}</span><span className="mt-1 block text-gray-600 dark:text-gray-300">{alertMode==='approvals'?'8 AM Philippine time, only when approvals are pending. One message with counts by request type.':'8 AM Philippine time, only when you have pending work. Lists up to 10 assigned tasks with deadlines and overdue flags, plus your pending approvals, evaluations and requirements. Open HRIS for the full list.'} Alerts may be delayed during busy periods.</span></span></label>
   {alertMode==='all'&&<p className="mt-3 text-sm">Task reminders arrive before the deadline and when overdue. Tasks still incomplete one hour after the deadline automatically escalate to your business unit manager for follow-up. Complete and submit your work in HRIS; opening Telegram does not mark it complete.</p>}
   {dailySummary===null&&<p className="mt-2 text-xs">Summary preference is loading. Refresh the page if it does not appear.</p>}
  </div>}
  {message&&<p role="status" className="mt-3 text-sm">{message}</p>}
  {error&&<p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-300">{error}</p>}
 </Card>;
}
