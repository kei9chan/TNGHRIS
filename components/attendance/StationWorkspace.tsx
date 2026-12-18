import React,{useCallback,useEffect,useRef,useState} from 'react'
import {Link,useLocation} from 'react-router-dom'
import {channelRpc,type AttendanceDevice} from '../../services/attendanceChannels'
import EmployeePhoto from '../employees/EmployeePhoto'
import MoaPhotoReview from './MoaPhotoReview'
import PunchStationAdmin from './PunchStationAdmin'

type Unit={id:string,name:string}
type Person={id:string,full_name:string,code:string|null,badge:boolean,pin:boolean,has_photo:boolean}
type Workspace={
  selected:string,matching:boolean,businessUnits:Unit[],people:Person[],
  sites:(Unit&{business_unit_id:string})[],devices:AttendanceDevice[],captures:unknown[],attempts:unknown[]
}

function UnitPhotos({people,refresh}:{people:Person[],refresh:()=>Promise<void>}){
 const [missing,choose]=useState(true)
 const [query,search]=useState('')
 const count=people.filter(p=>!p.has_photo).length
 const rows=people.filter(p=>p.has_photo!==missing&&(p.full_name+' '+(p.code||'')).toLowerCase().includes(query.trim().toLowerCase()))
 return <section className="space-y-4 rounded-2xl border bg-white p-5 dark:border-slate-700 dark:bg-slate-800">
   <div className="flex flex-wrap items-center justify-between gap-2">
     <h2 className="text-xl font-bold">Attendance photos · {people.length} active employees</h2>
     <button className="min-h-11 rounded-lg border px-4" onClick={refresh}>Refresh</button>
   </div>
   <p className="text-sm">This unit uses attendance photos for HR review. Automatic identity comparison is available only at Gootopia MOA.</p>
   <div className="flex flex-wrap items-center gap-3">
     {[true,false].map(m=><button key={String(m)} className={'min-h-11 rounded-xl border px-4 font-semibold '+(m===missing?'bg-indigo-700 text-white':'')} aria-pressed={m===missing}
      onClick={()=>{choose(m);search('')}}>{m?'Missing photos':'Photos on file'} · {m?count:people.length-count}</button>)}
     <input className="min-h-11 rounded-xl border bg-white px-3 text-slate-950" value={query} onChange={e=>search(e.target.value)} aria-label="Find employee" placeholder="Name or employee number"/>
   </div>
   <div className="max-h-[34rem] divide-y overflow-y-auto dark:divide-slate-600">
    {rows.length===0&&<p className="p-5 text-center">{query?'No matching employees.':!people.length?'No active employees in this business unit.':missing?'All active employees have a photo.':'No photos on file yet.'}</p>}
    {rows.map(p=><div className="flex flex-wrap items-center gap-4 py-3" key={p.id}>
     <EmployeePhoto employeeId={p.id} name={p.full_name} editable fitPhoto onUploaded={refresh}/>
     <div><strong>{p.full_name}</strong><p className="text-sm">{p.code?.trim()||'Employee number needed for PIN'} · {p.badge?'ID enabled':'No active ID'} · {p.pin?'PIN enabled':'No active PIN'}</p></div>
    </div>)}
   </div>
 </section>
}

export default function StationWorkspace({settings}:{settings:boolean}){
 const location=useLocation()
 const [data,set]=useState<Workspace>()
 const [units,setUnits]=useState<Unit[]>([])
 const [selected,pick]=useState('')
 const [error,showError]=useState('')
 const [saving,lock]=useState(false)
 const seq=useRef(0)
 const change=useCallback(async(id:string|null,clear=true)=>{
   const n=++seq.current
   if(clear){set(undefined);pick(id||'')}
   showError('')
   try{
     const d=await channelRpc<Workspace>('punch_station_workspace',{p_bu:id})
     if(n!==seq.current)return
     if(!d?.selected||(id&&d.selected!==id)||!d.businessUnits.some(u=>u.id===d.selected))throw Error('Could not confirm the business unit. Please retry.')
     setUnits(d.businessUnits);pick(d.selected);set(d)
   }catch(e){if(n===seq.current){showError((e as Error).message);if(clear)set(undefined)}}
 },[])
 useEffect(()=>{void change(null);return()=>{seq.current++}},[change])
 // Dashboard action links always refer to MOA. Never carry another unit's
 // credentials, approval form or captured photo into that view.
 useEffect(()=>{
   if(['#missing','#pending','#flags'].includes(location.hash)&&data&&!data.matching)void change(null)
 },[location.key])
 const refresh=useCallback(()=>change(selected,false),[selected,change])
 const name=units.find(u=>u.id===selected)?.name
 return <div className="space-y-5 text-slate-900 dark:text-white">
  <div className="flex flex-wrap items-end justify-between gap-4">
    <h1 className="text-3xl font-bold">{settings?'Punch Station Settings':'Punch Photo Review'}</h1>
    <label className="w-full max-w-md text-sm font-semibold">Business unit
      <select aria-label="Business unit" className="mt-1 block min-h-12 w-full rounded-xl border border-indigo-400 bg-white px-3 text-base dark:bg-slate-800" value={selected}
       disabled={saving||!units.length} onChange={e=>void change(e.target.value)}>
       {!selected&&<option value="">Loading business units…</option>}
       {units.map(u=><option key={u.id} value={u.id}>{u.name}</option>)}
      </select>
    </label>
  </div>
  {error&&<div role="alert" className="rounded-xl bg-red-50 p-4 text-red-900">{error} <button className="underline" onClick={()=>void change(selected||null)}>Retry</button></div>}
  {!data&&!error&&<p role="status">Loading station records…</p>}
  {data&&<React.Fragment key={data.selected}>
   {settings&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-indigo-50 p-4 text-indigo-950">
     <div><strong>{name}</strong><p className="text-sm">Live attendance · {data.sites.length} work site(s) · {data.people.length} active employees</p></div>
     <a href="#id-station" className="rounded-xl bg-indigo-700 px-4 py-3 font-semibold text-white">Tablet and employee access ↓</a>
   </div>}
   {data.matching?<MoaPhotoReview/>:<UnitPhotos people={data.people} refresh={refresh}/>}
   {settings&&!data.sites.length&&<p className="rounded-xl bg-amber-50 p-4 text-amber-950">No work site registered for {name}. <Link className="font-semibold underline" to="/payroll/attendance-devices">Set up a work site before pairing a tablet →</Link></p>}
   <PunchStationAdmin devices={data.devices} employees={data.people.map(p=>({id:p.id,name:p.full_name+(p.code?' · '+p.code:' · Missing number')}))}
      sites={data.sites} units={units.filter(u=>u.id===selected)} report={data} matching={data.matching}
      reviewAccessOnly={!settings} reload={refresh} onBusy={lock}/>
  </React.Fragment>}
 </div>
}
