import React,{useEffect,useRef,useState} from 'react'
import {supabase} from '../../../services/supabaseClient'
import {api,Data,fmt,identity,stages,Task} from './model'
import {Mark} from './visual'

const statuses=['In Progress','Completed','Scheduled for Service','Employee Unavailable','Awaiting Employee Explanation','Awaiting BU Manager','Awaiting Evidence','Awaiting Reviewer','Awaiting Approval','Requires HR Head Assistance','Blocked','Other']
const reasons=['Employee unavailable','Employee absent','Employee refusing acknowledgment','Missing documents','Awaiting CCTV or supporting evidence','Awaiting BU manager response','Awaiting investigation','Awaiting HR Head','Awaiting BOD approval','Awaiting legal guidance','Technical issue','Other']
const titles:Record<string,string>={assign:'Assign or reassign HR',bump:'Bump assigned HR',escalate:'Preview escalation',response:'Update status',block:'Report a blocker',assist:'Request HR Head assistance',instructions:'Provide instructions',resolve:'Resolve blocker',private:'Add management-only note',assistance:'Assign assistance to HR Head',settings:'Monitoring targets'}
type Preview={count:number;recipients:number;names:string[];stages:(keyof typeof stages)[];units:string[];recent:number;unassigned:number;closed:number;due:string}
export const bucket='nte-private-updates'
export async function authorizedFile(path:string){
 const {data,error}=await supabase.storage.from(bucket).download(path)
 if(error||!data)throw Error('Document unavailable. Refresh the case to check access.')
 const url=URL.createObjectURL(data),a=document.createElement('a')
 a.href=url;a.download='NTE-support.'+path.split('.').pop();a.click()
 setTimeout(()=>URL.revokeObjectURL(url),30000)
}
async function upload(file:File,id:string){
 const ext=({'application/pdf':'pdf','image/png':'png','image/jpeg':'jpg'} as Record<string,string>)[file.type]
 if(!ext||file.size>5242880||!file.size)throw Error('Choose a PDF, JPG or PNG up to 5 MB.')
 const {data}=await supabase.auth.getUser()
 if(!data.user)throw Error('Please sign in again.')
 const path=id+'/'+data.user.id+'/'+crypto.randomUUID()+'.'+ext
 const {error}=await supabase.storage.from(bucket).upload(path,file,{upsert:false,contentType:file.type})
 if(error)throw Error('Could not attach this file. Verify the case and file type.')
 return path
}
export default function Actions({data,task,close,saved}:{data:Data;task:Task;close:()=>void;saved:(message:string)=>void}){
 const dialog=useRef<HTMLDialogElement>(null),lastUpload=useRef<{file:File;key:string}>()
 const [preview,setPreview]=useState<Preview>(),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const {action,items,onlyLate}=task,c=items[0]
 const [status,setStatus]=useState(action==='block'?'Blocked':action==='assist'?'Requires HR Head Assistance':'In Progress')
 const [targets,setTargets]=useState(data.targets||[])
 const blocking=['Blocked','Requires HR Head Assistance'].includes(status),response=['block','response','assist'].includes(action)
 const notify=action==='bump'||action==='escalate'
 const payload={items:items.map(identity),onlyLate}
 useEffect(()=>{
   dialog.current?.showModal()
   let alive=true
   if(notify)api<Preview>(action==='bump'?'preview':'preview_escalate',payload).then(v=>{if(alive)setPreview(v)}).catch(e=>{if(alive)setError(e.message)})
   return ()=>{alive=false}
 },[])
 async function submit(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return
  setBusy(true);setError('')
  try{
   const form=new FormData(e.currentTarget)
   const input:Record<string,unknown>=Object.fromEntries(form)
   const file=form.get('file')
   delete input.file
   if(file instanceof File&&file.size){
    if(lastUpload.current?.file!==file)lastUpload.current={file,key:await upload(file,c.id)}
    input.file=lastUpload.current!.key
   }
   if(response)input.status=status
   const result=await api<Preview>(response?(blocking?'block':'response'):action,
     action==='settings'?{targets}:notify||action==='assign'?{...payload,...input}:{...identity(c),...input})
   saved(notify?result.count+' cases sent in '+result.recipients+' private notifications. '+result.recent+' recently reminded and '+result.closed+' resolved or out-of-scope actions skipped.':
    action==='assign'?result.count+' assignments saved.':action==='settings'?'Monitoring targets updated.':'Update recorded in case history.')
  }catch(err){setError((err as Error).message||'Please refresh and try again.')}finally{setBusy(false)}
 }
 const eligible=data.staff?.filter(s=>items.every(item=>s.eligible.includes(item.id)))||[]
 return <dialog aria-labelledby="nw-title" className="nw-dialog" ref={dialog} onCancel={e=>{e.preventDefault();if(!busy)close()}}>
  <form onSubmit={submit} className="nw-stack">
   <div className="nw-row"><h4 id="nw-title">{titles[action]}</h4><button type="button" className="nw-btn" onClick={close} disabled={busy} aria-label="Close">✕</button></div>
   {c&&<p className="nw-dim">{items.length===1?c.ref+' · '+c.unit+' · '+stages[c.stage]:items.length+' selected cases'}</p>}
   {notify&&(preview?<><div className="nw-box">
    <b>{preview.count} cases · {preview.recipients} private notifications</b>
    <p>{preview.names.join(' · ')||'No eligible recipients'}</p>
    <p>{preview.units.join(' · ')}</p><p>{preview.stages.map(s=>stages[s]).join(' · ')}</p>
    <small>{preview.recent} recently reminded · {preview.closed} resolved or outside filter · {preview.unassigned} unassigned</small>
    {!!preview.unassigned&&<small>Unassigned cases go to the HR Head for assignment.</small>}
    </div><p className="nw-note">{action==='bump'?'Please provide a progress update, next action and expected completion date.':'Please review the unresolved case and advise the assigned HR staff.'}</p>
    {action==='bump'&&<label className="nw-field">Respond by · default {fmt(preview.due)} Manila time<input type="date" name="date" min={data.today}/></label>}
    <p className="nw-dim">Private preview. Nothing is sent until you confirm. Recently reminded cases are skipped for 24 hours.</p>
   </>:<p>Checking assignments and recent reminders…</p>)}
   {action==='assign'&&<>
    <label className="nw-field">Responsible HR<select required name="person" defaultValue=""><option value="">Select a staff member</option>{eligible.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></label>
    {!eligible.length&&<p role="alert">No eligible staff member can handle every selected case. Select fewer cases or review unit access.</p>}
    <label className="nw-field">Access<select name="scope" defaultValue={items.every(v=>v.stage==='service'&&v.status!=='Approved')?'service':'full'}>
      {items.every(v=>v.stage==='service'&&v.status!=='Approved')&&<option value="service">Service only · ends on receipt</option>}<option value="full">Full case · across stages</option></select></label>
    <p className="nw-note">This replaces the current assignment. Service-only access ends after service. Approval routing and waiting times stay the same.</p>
   </>}
   {response&&<label className="nw-field">Status<select value={status} onChange={e=>setStatus(e.target.value)}>{statuses.map(v=><option key={v}>{v}</option>)}</select></label>}
   {!['settings','assign'].includes(action)&&<label className="nw-field">{notify?'Personal message (optional)':response?'Current update':'Note'}
    <textarea name="note" rows={3} required={!notify} minLength={notify?0:response?10:5} maxLength={3000} placeholder={response?'What happened and what remains to be done?':'Add context for this follow-up'}/></label>}
   {response&&<>
    <label className="nw-field">Reason for delay or change of commitment<textarea rows={2} name="reason" maxLength={2000} required={blocking||c.overdue||!!c.promised||status==='Other'}/></label>
    <label className="nw-field">Next action<input name="next" minLength={5} maxLength={1500} required/></label>
    {status!=='Completed'&&<label className="nw-field">Expected completion {c.promised?'· previously '+fmt(c.promised):''}<input type="date" name="date" min={data.today} required/></label>}
    {blocking&&<><label className="nw-field">Blocker category<select required name="category">{reasons.map(v=><option key={v}>{v}</option>)}</select></label>
     <label className="nw-field">Who can help and what do you need?<input name="needed" required minLength={2} maxLength={450}/></label>
     <div className="nw-form"><label>Identified<input type="date" name="identified" max={data.today} defaultValue={data.today} required/></label>
      <label>Next review<input type="date" name="review" min={data.today} required/></label></div></>}
    <label className="nw-field">Supporting document · PDF, JPG, PNG up to 5 MB<input name="file" type="file" accept="application/pdf,image/jpeg,image/png"/></label>
    <small>Recording progress never closes the case. Record official service, evidence and decisions in the existing workflow.</small>
   </>}
   {action==='settings'&&<>
    <p>Internal targets in Manila time. The employee’s recorded response deadline stays unchanged. Follow-up days exclude weekends and HRIS holidays.</p>
    {targets.map((t,i)=><div key={t.stage} className="nw-line"><b>{t.stage==='followup'?'Management update · working days':stages[t.stage as keyof typeof stages]}</b>
      <div className="nw-form">{(['remind','escalate'] as const).map(k=><label key={k}>{t.stage==='followup'?(k==='remind'?'Update due':'Escalate to BOD'):(k==='remind'?'Remind after':'Escalate after')}<input required type="number" value={t[k]||''} min={k==='remind'?1:t.remind+1} max={k==='remind'?365:730} onChange={e=>setTargets(targets.map((z,j)=>i===j?{...z,[k]:Number(e.target.value)}:z))}/></label>)}</div>
    </div>)}
   </>}
   {error&&<p role="alert">{error}</p>}
   <div className="nw-links"><button className="nw-btn primary" disabled={busy||notify&&!preview?.count||action==='assign'&&!eligible.length}>{notify&&<Mark kind="bell"/>}{busy?'Saving…':notify?'Send private follow-up':action==='assign'?'Confirm assignment':'Save update'}</button>
    <button className="nw-link" type="button" disabled={busy} onClick={close}>Cancel</button></div>
  </form>
 </dialog>
}
