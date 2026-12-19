import React,{useEffect,useRef,useState} from 'react'
import {useSearchParams} from 'react-router-dom'
import {useAuth} from '../../hooks/useAuth'
import {Role} from '../../types'
import EmployeePhoto from '../employees/EmployeePhoto'
import {CardView,useImage} from './CardView'
import {bounded,Box,collisions,Data,Direction,Field,fields,keys,Layout,logoSource,Person,renderCard,request,safeLayout,standard,uploadArtwork} from './cards'
import './id.css'

type Unit={id:string;name:string}
const operations={issue:'Issue ID',refresh:'Update card',replace:'Replace barcode',revoke:'Revoke barcode'}
type Operation=keyof typeof operations
const isHR=(roles:Role[])=>roles.some(r=>[Role.Admin,Role.HRManager,Role.HRStaff].includes(r))
const message=(e:unknown)=>e instanceof Error?e.message:'Request failed. Please try again.'
export default function Generator(){
 const {user}=useAuth()
 if(!user||!isHR(user.roles?.length?user.roles:[user.role]))return <p role="alert">ID Generator is available to authorized HR staff and admins.</p>
 return <Workspace key={user.id}/>
}
function Workspace(){
 const [params,setParams]=useSearchParams()
 const [units,setUnits]=useState<Unit[]>([])
 const [unit,changeUnit]=useState('')
 const [person,setPerson]=useState(params.get('employee')||'')
 const [data,loaded]=useState<Data>()
 const [err,error]=useState('')
 const [revision,bump]=useState(0)
 const [issued,open]=useState('')
 const [busy,working]=useState(false)
 const [dirty,edits]=useState(false)
 const [preferred,prefer]=useState<Direction>()
 const [notice,notify]=useState('')
 const [query,search]=useState('')
 const [loadUnits,retry]=useState(0)
 useEffect(()=>{
  let live=true
  request<Unit[]>('units').then(list=>{
    if(!live)return
    setUnits(list)
    if(!list.length){error('No business units are available for your account.');return}
    const requested=list.find(x=>x.id===params.get('unit'))
    if(params.get('employee')&&!requested){setPerson('');notify('Select an accessible business unit and employee.')}
    changeUnit((requested||list.find(x=>/gootopia.*moa/i.test(x.name))||list[0]).id)
  }).catch(e=>{if(live)error(message(e))})
  return ()=>{live=false}
 },[loadUnits])
 useEffect(()=>{
  if(!unit)return
  let live=true;error('');loaded(undefined)
  request<Data>('list',unit).then(d=>{
   if(!live)return
   loaded(d)
   if(person&&!d.people.some(x=>x.id===person)){setPerson('');notify('This employee is unavailable in the selected business unit.')}
  }).catch(e=>{if(live)error(message(e))})
  return ()=>{live=false}
 },[unit,revision])
 useEffect(()=>{
  if(!dirty)return
  const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
  window.addEventListener('beforeunload',warn);return ()=>window.removeEventListener('beforeunload',warn)
 },[dirty])
 function clearChanges(){return !dirty||window.confirm('Discard unsaved layout changes?')}
 function selectUnit(id:string){
  if(!clearChanges())return
  loaded(undefined);changeUnit(id);setPerson('');prefer(undefined);open('');notify('');edits(false);search('');setParams({unit:id},{replace:true})
 }
 const selected=data?.people.find(x=>x.id===person)
 const matches=data?.people.filter(x=>[x.name,x.number,x.position].join(' ').toLowerCase().includes(query.trim().toLowerCase()))||[]
 function selectPerson(id:string){
  setPerson(id);open('');notify('');setParams({unit,employee:id},{replace:true})
 }
 function reload(){bump(v=>v+1)}
 return <div className="eid eid-studio">
  <div className="eid-row"><h1>ID Generator</h1><label className="eid-unit">Business unit
   <select value={unit} disabled={busy||!units.length} onChange={e=>selectUnit(e.target.value)}>{units.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}</select>
  </label></div>
  {notice&&<div className="eid-info" role="status">{notice}</div>}
  {err?<div role="alert">{err} <button className="eid-btn" onClick={()=>{error('');unit?reload():retry(n=>n+1)}}>Retry</button></div>:!data?<p role="status">Loading ID templates…</p>:
   <div className="eid-grid">
    <aside className="eid-panel eid-people">
     <div className="eid-row"><h2>Employees</h2><span className="eid-note">{data.people.filter(x=>x.issued&&!x.blocked).length} of {data.people.length} issued</span></div>
     <input type="search" value={query} placeholder="Find name or number" aria-label="Find employee" onChange={e=>search(e.target.value)}/>
     <div className="eid-list">
     {matches.length?matches.map(p=><button key={p.id} disabled={busy} onClick={()=>selectPerson(p.id)} aria-pressed={person===p.id}>
      <strong>{p.name}</strong><span>{p.number||'No employee number'} · {p.blocked?'Suspended':p.issued?'Issued':p.badge?'Existing barcode':p.photo?'Ready':'No photo'}</span>
     </button>):<p className="eid-note">No matching active employees.</p>}
     </div>
    </aside>
    <div className="eid-work">
     {issued&&issued===person?<div className="eid-panel"><CardView key={issued} employee={issued} manage onClose={()=>open('')}/></div>:null}
     <Studio key={unit+revision} data={data} person={selected} busy={busy} working={working} dirty={dirty} edits={edits}
      initial={preferred||selected?.orientation||'horizontal'} onDisplay={id=>{open(id);notify('')}}
      onReload={(dir,msg,show)=>{edits(false);prefer(dir);notify(msg);open(show||'');reload()}}/>
    </div>
   </div>}
 </div>
}
type EditorProps={data:Data;person?:Person;busy:boolean;working:(v:boolean)=>void;dirty:boolean;edits:(v:boolean)=>void;initial:Direction;onReload:(dir:Direction,msg:string,show?:string)=>void;onDisplay:(id:string)=>void}
function Studio({data,person:p,busy,working,dirty,edits,initial,onReload,onDisplay}:EditorProps){
 const [dir,setDir]=useState<Direction>(initial)
 const [layout,set]=useState<Layout>(()=>safeLayout(data,initial,data.designs[initial]?.layout))
 const [selected,select]=useState<Field>('name')
 const [action,confirm]=useState<Operation>()
 const [reason,explain]=useState('')
 const [problem,error]=useState('')
 const [edit,editor]=useState(false)
 const [saved,setSaved]=useState(data.designs)
 const [info,notice]=useState('')
 const ref=useRef<HTMLCanvasElement>(null)
 const drag=useRef<{startX:number;startY:number;key:Field;box:Box;width:number;height:number}|null>(null)
 const logo=useImage(layout.logo||logoSource(data))
 const photo=useImage(!layout.items.photo.hidden?p?.photo:'',true)
 const bg=useImage(layout.background)
 const b=layout.items[selected]
 const overlaps=collisions(layout)
 const pending=!!(photo.loading||logo.loading||bg.loading)
 const invalid=!!(overlaps.length||photo.error||logo.error||bg.error||pending)
 const design=saved[dir]?.id||''
 useEffect(()=>{confirm(undefined);explain('');notice('');error('')},[p?.id])
 useEffect(()=>{
  if(ref.current)renderCard(ref.current,data,dir,layout,p,{logo:logo.img,photo:photo.img,background:bg.img})
 },[data,dir,layout,p,logo.img,photo.img,bg.img])
 function modify(next:Partial<Layout>){
  set(old=>({...old,...next}));edits(true);confirm(undefined);error('');notice('')
 }
 function change(key:Field,patch:Partial<Box>){
  const box=bounded(key,{...layout.items[key],...patch},dir)
  modify({items:{...layout.items,[key]:box}})
 }
 function switchLayout(next:Direction){
  if(next===dir||dirty&&!window.confirm('Discard unsaved changes to this orientation?'))return
  setDir(next);set(safeLayout(data,next,saved[next]?.layout));edits(false);notice('');error('');confirm(undefined)
 }
 async function upload(file:File|undefined,kind:'logo'|'background'){
  if(!file)return
  working(true)
  try{modify({[kind]:await uploadArtwork(file,kind==='logo')})}catch(e){error(message(e))}finally{working(false)}
 }
 async function save(){
  working(true);error('')
  try{
   const r=await request<{id:string}>('save',data.unit,undefined,{orientation:dir,layout,design})
   setSaved({...saved,[dir]:{id:r.id,layout}});edits(false)
   notice('Template saved for '+data.unitName+'. Existing IDs keep their current design.')
  }catch(e){error(message(e))}finally{working(false)}
 }
 async function submit(){
  if(!p||!action||busy||dirty)return
  working(true);error('')
  try{
   const r=await request<{ok:boolean}|null>(action,data.unit,p.id,{orientation:dir,photoId:p.photoId||'',revision:p.revision,reason:reason.trim(),design})
   if(!r?.ok)throw Error('This employee is no longer eligible. Refresh the page.')
   const msg={issue:'ID issued.',replace:'Barcode replaced. The previous barcode is retired.',revoke:'Barcode revoked. PIN settings were preserved.',refresh:'Card updated. The barcode is unchanged.'}[action]
   onReload(dir,p.name+' · '+msg,action==='revoke'?undefined:p.id)
  }catch(e){error(message(e))}finally{working(false)}
 }
 function start(a:Operation){confirm(a);explain('');error('');notice('');onDisplay('')}
 const needsReason=action==='replace'||action==='revoke'
 const actionsDisabled=busy||dirty||invalid||!!p?.blocked
 return <>
 <section className="eid-panel">
  <div className="eid-row">
    <h2>{p?.name||data.unitName}</h2>
    <div className="eid-actions">
     {p?.issued&&!p.blocked&&<button disabled={busy} className="eid-btn main" onClick={()=>onDisplay(p.id)}>View &amp; print issued ID</button>}
     <button className="eid-btn" disabled={busy} onClick={()=>{editor(!edit);confirm(undefined)}}>{edit?'Close editor':'Edit template'}</button>
    </div>
  </div>
  <div className="eid-row">
   <div className="eid-switch">{(['horizontal','vertical'] as const).map(k=><button key={k} aria-pressed={dir===k} disabled={busy} onClick={()=>switchLayout(k)}>{k==='horizontal'?'Horizontal':'Vertical'}</button>)}</div>
   <span className="eid-note">{dirty?'Unsaved changes':design?'Saved template':'Suggested template'} · {dir==='horizontal'?'85.60 × 53.98':'53.98 × 85.60'} mm</span>
  </div>
  <div className={'eid-canvas-area'+(edit?' editing':'')}>
    <div className={'eid-stage '+dir}>
     <canvas ref={ref} aria-label="Employee card layout preview" className="eid-card"/>
     {edit&&keys.map(k=>{
      const item=layout.items[k]
      if(item.hidden)return null
      return <button className="eid-handle" type="button" aria-label={'Move '+fields[k]} aria-pressed={selected===k} disabled={busy} key={k}
       style={{left:item.x+'%',top:item.y+'%',width:item.w+'%',height:item.h+'%'}}
       onPointerDown={e=>{
        const bounds=e.currentTarget.parentElement!.getBoundingClientRect()
        select(k);e.currentTarget.setPointerCapture(e.pointerId)
        drag.current={key:k,box:item,startX:e.clientX,startY:e.clientY,width:bounds.width,height:bounds.height}
       }}
       onPointerMove={e=>{const d=drag.current;if(!d||d.key!==k||!e.currentTarget.hasPointerCapture(e.pointerId))return
        change(k,{x:d.box.x+(e.clientX-d.startX)*100/d.width,y:d.box.y+(e.clientY-d.startY)*100/d.height})}}
       onLostPointerCapture={()=>{drag.current=null}}
       onKeyDown={e=>{
        if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return
        e.preventDefault();select(k);change(k,{x:item.x+(e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0),y:item.y+(e.key==='ArrowUp'?-1:e.key==='ArrowDown'?1:0)})
       }}/>
     })}
    </div>
  </div>
  {edit&&<fieldset disabled={busy} className="eid-edit">
    <div className="eid-row"><strong>Drag a field to move it</strong><button className="eid-link" onClick={()=>{if(window.confirm('Reset this layout to the suggested design? Save to apply.')){set(standard(data.brand,dir));edits(true);notice('')}}}>Reset layout</button></div>
    <div className="eid-actions">{keys.map(k=><button key={k} className="eid-btn" aria-pressed={selected===k} onClick={()=>select(k)}>{fields[k]}</button>)}</div>
    <div className="eid-fields">
     {(['x','y','w','h'] as const).map((k,i)=><label key={k}>{['Left','Top','Width','Height'][i]} %
      <input type="number" min={0} max={100} step={1} value={Math.round(b[k]*10)/10} onChange={e=>change(selected,{[k]:Number(e.target.value)})}/>
     </label>)}
     {!['barcode','photo','logo'].includes(selected)&&<label>Text color<input type="color" value={b.color||(layout.light?'#15243c':'#ffffff')} onChange={e=>change(selected,{color:e.target.value})}/></label>}
     {!['barcode','name'].includes(selected)&&<label className="eid-check"><input type="checkbox" checked={!!b.hidden} onChange={e=>change(selected,{hidden:e.target.checked})}/>Hide field</label>}
    </div>
    <div className="eid-fields">
      <label className="eid-grow">Branch / location<input maxLength={80} placeholder={data.unitName} value={layout.location||''} onChange={e=>modify({location:e.target.value})}/></label>
      <label>Accent<input type="color" disabled={!!layout.background} value={layout.accent} onChange={e=>modify({accent:e.target.value})}/></label>
      <label className="eid-check"><input type="checkbox" checked={!!layout.light} onChange={e=>modify({light:e.target.checked})}/>Dark text</label>
    </div>
    <div className="eid-actions">
      {(['background','logo'] as const).map(k=><React.Fragment key={k}>
        <label className="eid-btn eid-upload">{k==='background'?'Upload template':'Upload logo'}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{void upload(e.target.files?.[0],k);e.target.value=''}}/></label>
        {layout[k]&&<button className="eid-link" onClick={()=>modify({[k]:undefined})}>Remove {k}</button>}
      </React.Fragment>)}
    </div>
    <p className="eid-note">Use a blank PNG, JPG or WebP background without employee details or barcodes. Artwork fills the card and may crop at the edges. Changes apply to this branch and orientation.</p>
  </fieldset>}
  {dirty&&<div className="eid-actions">
    <button className="eid-btn main" disabled={busy||!!overlaps.length||!!bg.error||!!logo.error||pending} onClick={()=>void save()}>Save template</button>
    <button className="eid-btn" disabled={busy} onClick={()=>{set(safeLayout(data,dir,saved[dir]?.layout));edits(false);error('')}}>Discard changes</button>
  </div>}
  {!!overlaps.length&&<div role="alert">Move {overlaps.map(k=>fields[k]).join(', ')} away from the barcode.</div>}
  {(logo.error||photo.error||bg.error)&&<div role="alert">Could not load {photo.error?'the portrait':logo.error?'the logo':'the background'}. Check the file and try again.</div>}
  {info&&<div role="status" className="eid-info">{info}</div>}
  {p?<div className="eid-divider">
    <div className="eid-row">
     <div><strong>{p.blocked?'Access suspended':p.issued?'ID issued · '+p.orientation:p.badge?'Existing Punch Station barcode':'Ready to issue'}</strong>
      <p className="eid-note">{p.blocked?'Only the HR Head or an admin can restore Punch Station access.':p.issued?'Update the photo or layout while keeping the current barcode, or replace a lost or compromised card.':p.badge?'Existing codes cannot be retrieved. Replacing the code retires the old ID.':'Issuing links a unique barcode to this employee for Punch Station.'}</p>
     </div>
     {!p.photo&&!dirty&&!busy&&<EmployeePhoto key={p.id} employeeId={p.id} editable name={p.name} fitPhoto onUploaded={()=>onReload(dir,'Profile photo uploaded.')}/>}
    </div>
    {!action&&<div className="eid-actions">
     {!p.badge&&<button className="eid-btn main" disabled={actionsDisabled} onClick={()=>start('issue')}>Issue ID</button>}
     {p.issued&&<button className="eid-btn" disabled={actionsDisabled} onClick={()=>start('refresh')}>Update card</button>}
     {p.badge&&<><button className="eid-btn" disabled={actionsDisabled} onClick={()=>start('replace')}>Replace barcode</button>
     <button className="eid-btn danger" disabled={busy||dirty} onClick={()=>start('revoke')}>Revoke barcode</button></>}
    </div>}
    {action&&<div className="eid-confirm">
      <strong>{operations[action]} for {p.name}?</strong>
      <p>{action==='revoke'?'The current barcode will stop working immediately.':action==='replace'?'The previous barcode will stop working immediately. Print the replacement after saving.':action==='refresh'?'The updated card will appear in My Profile. The existing barcode stays active.':'This will create a live employee barcode and make the card available in My Profile.'} PIN settings stay unchanged.</p>
      {!p.photo&&action!=='revoke'&&!layout.items.photo.hidden&&<strong>There is no profile photo. The card will show a placeholder.</strong>}
      {needsReason&&<label>Reason<input maxLength={240} value={reason} placeholder="Lost, damaged or compromised" onChange={e=>explain(e.target.value)}/></label>}
      <div className="eid-actions"><button className="eid-btn main" disabled={busy||dirty||(needsReason&&reason.trim().length<3)||(action!=='revoke'&&invalid)} onClick={()=>void submit()}>{busy?'Saving…':'Confirm '+operations[action].toLowerCase()}</button>
       <button className="eid-btn" disabled={busy} onClick={()=>confirm(undefined)}>Cancel</button></div>
    </div>}
  </div>:<p className="eid-note">Select an employee to preview their details and issue an ID.</p>}
  {problem&&<div role="alert">{problem}</div>}
 </section>
 </>
}
