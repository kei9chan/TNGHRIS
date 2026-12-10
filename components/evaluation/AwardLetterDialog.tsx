import React,{useEffect,useState} from 'react';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import {supabase} from '../../services/supabaseClient';
import {AwardLetter,downloadLetter,letterAction} from '../../services/commendationService';
import {resolveCurrentHrisUserId} from '../../services/evaluationService';
export default function AwardLetterDialog({id,onClose,recipientOnly=false}:{id:string;onClose:()=>void;recipientOnly?:boolean}) {
 const [letter,setLetter]=useState<AwardLetter>();
 const [profileId,setProfileId]=useState('');
 const [url,setUrl]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[opened,setOpened]=useState(false);
 const [attempt,retry]=useState(0);
 useEffect(()=>{
   let active=true,objectUrl='';
   setLetter(undefined);setUrl('');setError('');setOpened(false);setProfileId('');
   (async()=>{
     try {
       const employeeId=await resolveCurrentHrisUserId();
       let query=supabase.from('award_letters').select('*').eq('award_id',id).eq('state','Issued');
       if(recipientOnly) query=query.eq('snapshot->>employeeId',employeeId);
       const {data,error}=await query.maybeSingle();
       if(error)throw error;
       if(!data)throw new Error('This letter is unavailable for this account.');
       const record=data as AwardLetter;
       const blob=await downloadLetter(record);
       if(!active)return;
       objectUrl=URL.createObjectURL(blob);
       setProfileId(employeeId);setLetter(record);setUrl(objectUrl);
     }catch(e){if(active)setError((e as Error).message||'Unable to load the letter.');}
   })();
   return ()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};
 },[id,recipientOnly,attempt]);
 const own=!!profileId&&letter?.snapshot.employeeId===profileId;
 return <Modal isOpen title="Letter of Commendation" size="4xl" onClose={onClose} footer={<div className="flex flex-wrap gap-3">
  {url&&<a href={url} download={`Commendation-${id}.pdf`} className="rounded border px-4 py-2">Download Letter</a>}
  {own&&<Button disabled={!opened||busy||!!letter?.acknowledged_at} onClick={async()=>{setBusy(true);try{setLetter(await letterAction(id,'acknowledge'));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>{letter?.acknowledged_at?'Receipt acknowledged':'Acknowledge Receipt'}</Button>}
  <Button variant="secondary" onClick={onClose}>Close</Button>
 </div>}>
  {error&&<p role="alert" className="text-red-600">{error} {!url&&<button className="underline" onClick={()=>retry(n=>n+1)}>Retry</button>}</p>}
  {url?<><iframe title="Personalized commendation PDF" src={url} className="h-[65vh] w-full" onLoad={async()=>{try{await letterAction(id,'open');setOpened(true);}catch(e){setError((e as Error).message);}}}/><p className="mt-2 text-sm">{letter?.acknowledged_at?`Acknowledged ${new Date(letter.acknowledged_at).toLocaleString()}`:'Open and read the letter before acknowledging receipt.'}</p><a href={url} target="_blank" rel="noreferrer" onClick={async()=>{try{await letterAction(id,'open');setOpened(true);}catch(e){setError((e as Error).message);}}} className="underline">Open Letter in a new tab</a></>:!error&&<p>Loading private letter…</p>}
 </Modal>;
}
