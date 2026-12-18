import React,{useEffect,useState} from 'react';
import {channelRpc,AttendanceDevice} from '../../services/attendanceChannels';
import {BadgeLabel, freshCode} from './BadgeLabel';
import EmployeePhoto from '../employees/EmployeePhoto';
type Props={moaRoster?:{id:string;name:string}[];reviewAccessOnly?:boolean;devices:AttendanceDevice[];employees:{id:string;name:string}[];
 sites?:{id:string;name:string;business_unit_id:string}[];units?:{id:string;name:string}[];reload?:()=>Promise<void>};
export default function PunchStationAdmin({devices,employees,moaRoster,sites=[],units=[],reload,reviewAccessOnly=false}:Props){
 const [siteId,setSiteId]=useState(()=>sites.find(s=>s.business_unit_id==='defed16d-7e65-4570-b9f2-183955d143aa')?.id||'');
 const site=sites.find(s=>s.id===siteId);
 const choices=site?.business_unit_id==='defed16d-7e65-4570-b9f2-183955d143aa'&&moaRoster?moaRoster:employees;
 const unitName=(id:string)=>units.find(u=>u.id===id)?.name;
 const kiosks=devices.filter(d=>d.active&&d.kind==='qr');
 const hasStation=kiosks.some(d=>d.site_id===siteId);
 const panel=React.useRef<HTMLElement>(null);
 useEffect(()=>{if(location.hash==='#id-station')panel.current?.scrollIntoView({block:'start'});},[]);
 const [employee,setEmployee]=useState('');const [badge,setBadge]=useState('');const [pin,setPin]=useState('');const [superPin,setSuperPin]=useState('');const [reason,setReason]=useState('');const [active,setActive]=useState(true);const [link,setLink]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [report,setReport]=useState<any>(null);const [photo,setPhoto]=useState<{id:string;data:string;employee:string}|null>(null);const [workDate,setWorkDate]=useState('');
 const [label,setLabel]=useState<{name:string,code:string}|null>(null);
 const clearLabel=React.useCallback(()=>setLabel(null),[]);
 const [offlineReason,setOfflineReason]=useState('');
 const [reviewOnly,setReviewOnly]=useState(false);
 const validCode=!badge||(/^[A-Za-z0-9_-]{8,128}$/.test(badge)&&badge.toUpperCase()!=='DEMO0001');
 const captions:Record<string,string>={one:'One face detected',multiple:'Multiple faces',none:'No face detected',unavailable:'Check unavailable'};
 const review=(row:any)=>row.photo_check!=='one';
 const captures:any[]=report?.captures||[];
 const load=async()=>setReport(await channelRpc('punch_station_admin'));
 useEffect(()=>{void load().catch(e=>setError(e.message));},[]);
 const run=async(fn:()=>Promise<unknown>)=>{setBusy(true);setError('');try{await fn();await load();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 const field='rounded border bg-white text-slate-900 p-3 min-h-12';
 return <section ref={panel} id="id-station" className="scroll-mt-24 rounded-2xl border bg-white p-5 dark:bg-slate-800 space-y-4">
 {error&&<p role="alert" className="text-red-600">{error}</p>}
 {!reviewAccessOnly&&<>
 <h2 className="text-2xl font-bold">Punch Station · Employee IDs and PINs</h2>
 <p>Employees scan a Code 128 barcode with the front camera. If they forget the card, they enter their employee number and six-digit PIN online. Every punch includes a photo.</p>
 <div className="flex flex-wrap gap-5 font-semibold underline">
   <a href="/punch-station/" target="_blank" rel="noreferrer">Open ID station setup</a>
 </div>
 <h3 className="font-bold">1. Pair the dedicated tablet</h3>
 <p>Choose the work site. On the signed-out iPad, open Punch Station in Safari and tap Share → Add to Home Screen. Open the icon, then enter the pairing credential. A new pairing lasts 30 days.</p>
 <div className="flex flex-wrap gap-3">
   <select aria-label="New ID station site" className={field+' max-w-full'} disabled={busy} value={siteId} onChange={e=>{setLink('');setEmployee('');setPin('');setSuperPin('');setReason('');setBadge('');clearLabel();setSiteId(e.target.value);}}>
     <option value="">Choose work site for a new station</option>
     {sites.map(s=><option key={s.id} value={s.id}>{unitName(s.business_unit_id)} · {s.name}</option>)}
   </select>
   <button disabled={busy||!site||hasStation} className="rounded bg-indigo-700 text-white px-4 min-h-12 font-semibold disabled:opacity-50" onClick={()=>run(async()=>{
     if(!site||hasStation)return;
     setLink('');
     const id=await channelRpc<string>('save_attendance_device',{p_id:null,p_bu:site.business_unit_id,p_site:site.id,p_name:('ID station · '+site.name).slice(0,80),p_kind:'qr',p_active:true});
     try{setLink(await channelRpc<string>('punch_station_pair',{p_device:id}));}
     finally{await reload?.();}
   })}>Register and pair ID station</button>
 </div>
 {hasStation&&<p>Use the existing kiosk below. Pairing again disconnects its previous ID station.</p>}
 <div className="flex flex-wrap gap-3">{kiosks.filter(d=>!siteId||d.site_id===siteId).map(d=><button className={field} disabled={busy} key={d.id} onClick={()=>run(async()=>{if(!window.confirm('Pair '+d.name+'? This will disconnect any previous ID station using this credential.'))return;
 setLink('');const t=await channelRpc<string>('punch_station_pair',{p_device:d.id});setLink(t);})}>Pair {d.name} · {unitName(d.business_unit_id)}</button>)}</div>
 {link&&<div><p>Copy this device credential directly to the signed-out tablet setup screen. Pairing expires after 30 days. Re-pairing revokes the prior credential. Do not share publicly.</p><input className={field} type="password" readOnly value={link} aria-label="Pairing credential"/><button className={field} onClick={()=>navigator.clipboard.writeText(link)}>Copy pairing credential</button><button className={field} onClick={()=>setLink('')}>Hide</button></div>}
 <h3 className="font-bold">2. Issue an employee ID or reset a PIN</h3>
 <p>Choose an employee and generate a barcode or enter an existing badge value. Saving a new code revokes the previous badge. Leave PIN fields blank to keep them unchanged. Employees can set their first PIN under <a className="font-semibold underline" href="/my-profile#punch-station">My Profile → Punch Station</a>.</p>
 <p className="text-sm">Keep credentials out of the reason field. For an external reader, use keyboard mode with Enter.</p>
 <div className="grid sm:grid-cols-2 gap-3"><select aria-label="Employee for ID or PIN" className={field} value={employee} disabled={busy} onChange={e=>{clearLabel();setEmployee(e.target.value);setBadge('');setPin('');setSuperPin('');setReason('');setActive(true);}}><option value="">Choose employee</option>{choices.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select><div className="flex flex-wrap gap-2"><input className={field+' min-w-0 flex-1'} aria-label="Barcode or badge value" placeholder="Barcode or badge value" autoComplete="off" disabled={busy||!employee} value={badge} maxLength={128} onChange={e=>{clearLabel();setBadge(e.target.value.trim());}}/><button disabled={!employee||busy} className="rounded bg-indigo-700 text-white font-semibold px-3 min-h-12 disabled:opacity-50" onClick={()=>{clearLabel();setBadge(freshCode());}}>Generate barcode</button></div><input className={field} type="password" autoComplete="new-password" placeholder="New personal PIN: 6 digits" aria-label="New personal PIN, 6 digits" inputMode="numeric" pattern="[0-9]{6}" value={pin} maxLength={6} onChange={e=>setPin(e.target.value.replace(/[^0-9]/g,''))}/><input className={field} type="password" autoComplete="new-password" placeholder="Separate supervisor PIN: 8–12 digits" value={superPin} maxLength={12} onChange={e=>setSuperPin(e.target.value)}/><input className={field} placeholder="Reason for credential change / review" value={reason} onChange={e=>setReason(e.target.value)}/><label><input type="checkbox" checked={active} onChange={e=>setActive(e.target.checked)}/> Badge/PIN access enabled</label></div>
 {!validCode&&<p role="alert">Use 8–128 letters, digits, dashes or underscores. This code is reserved.</p>}
 {validCode&&badge&&<p>Save to replace this employee’s badge.{badge.length<=24?' Download the new label after saving.':' This long value needs the original reader.'}</p>}
 <button className={field} disabled={busy||!validCode||!choices.some(c=>c.id===employee)||(!!pin&&pin.length!==6)||(!!superPin&&!/^[0-9]{8,12}$/.test(superPin))||reason.trim().length<3} onClick={()=>run(async()=>{await channelRpc('punch_station_credential',{p_employee:employee,p_badge:badge||null,p_pin:pin||null,p_supervisor_pin:superPin||null,p_active:active,p_reason:reason});if(badge&&badge.length<=24)setLabel({code:badge,name:employees.find(e=>e.id===employee)?.name||'Employee'});else clearLabel();setBadge('');setPin('');setSuperPin('');})}>Save credential change</button>
 {label&&<BadgeLabel {...label} onClear={clearLabel}/>}
 </>}
 <h3 className="font-bold">Attendance log and offline approvals · Latest 200 punches</h3>
 <p>This log shows camera visibility for all stations. Use Attendance photos above for Gootopia MOA comparisons. Offline approval is a separate attendance decision.</p>
 <label className="block">Reason for offline decision <input className={field} value={offlineReason} onChange={e=>setOfflineReason(e.target.value)}/></label>
 <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={reviewOnly} onChange={e=>setReviewOnly(e.target.checked)}/> Show only photo flags and unchecked photos ({captures.filter(review).length})</label>
 <p>Offline captures do not enter accepted attendance until reviewed. Check the photo, recorded time, receipt time and shift date. Review in chronological order. Unknown/revoked badges require the existing attendance correction workflow.</p><label>Actual shift work date for offline approval <input className={field} type="date" value={workDate} onChange={e=>setWorkDate(e.target.value)}/></label><button className={field} disabled={busy} onClick={()=>run(load)}>Refresh</button>
 <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{['Employee','Action / method','Captured / received','Status','Visibility','Review'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>{captures.filter(r=>!reviewOnly||review(r)).map((r:any)=><tr key={r.id} className="border-t"><td>{r.full_name||'Unknown badge'}</td><td>{r.action}<br/>{r.method}</td><td>{new Date(r.captured_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}<br/>{new Date(r.received_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})}</td><td>{r.status}</td><td><span className={review(r)?'inline-block rounded bg-amber-100 p-2 text-amber-950 font-semibold':''}>{captions[r.photo_check]||'Unchecked'}</span></td><td><button disabled={busy} className={field} onClick={()=>run(async()=>setPhoto({id:r.id,employee:r.employee_id,data:await channelRpc<string>('punch_station_photo',{p_id:r.id})}))}>Review photo</button>{r.status==='Pending HR verification'&&<><button className={field} disabled={busy||!workDate||offlineReason.trim().length<3} onClick={()=>run(()=>channelRpc('punch_station_review',{p_id:r.id,p_approve:true,p_work_date:workDate,p_reason:offlineReason}))}>Approve</button><button className={field} disabled={busy||offlineReason.trim().length<3} onClick={()=>run(()=>channelRpc('punch_station_review',{p_id:r.id,p_approve:false,p_work_date:workDate||null,p_reason:offlineReason}))}>Reject</button></>}</td></tr>)}</tbody></table></div>
 {photo&&<div className="rounded border p-4"><p>Check the person against the profile photo. See the MOA review above for the reference used at punch time.</p><div className="flex items-center gap-8"><img className="max-w-xs" src={'data:image/jpeg;base64,'+photo.data} alt="Punch audit capture"/>{photo.employee&&<EmployeePhoto employeeId={photo.employee} name={employees.find(e=>e.id===photo.employee)?.name||'Employee'}/>}</div><button className={field} onClick={()=>setPhoto(null)}>Close photo</button></div>}
 <details><summary>Recent device attempts</summary>{report?.attempts?.map((a:any,i:number)=><p key={i}>{a.created_at} · {a.reason}</p>)}</details>
 </section>;
}
