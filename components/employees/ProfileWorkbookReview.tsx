import React,{useState} from 'react';
import {Link} from 'react-router-dom';
import {Permission,User} from '../../types';
import {usePermissionsContext} from '../../context/PermissionsContext';
import {usePermissions} from '../../hooks/usePermissions';
import {supabase} from '../../services/supabaseClient';
import {readImportWorkbook} from '../../modules/payroll/readImportWorkbook';
import {Column,matchProfile,planFields,protectedKeys,readProfiles} from './profileWorkbook';

export default function ProfileWorkbookReview({users,reload,loading,failed}:{users:User[];reload:()=>Promise<void>;loading:boolean;failed:boolean}){
 const [rows,setRows]=useState<Column[]>([]),[busy,setBusy]=useState(false),[note,setNote]=useState(''),[selected,setSelected]=useState<Record<string,boolean>>({});
 const {effectiveRbac}=usePermissionsContext(),{can}=usePermissions();
 const allowed=(key:string)=>{if(key==='birth_date')return can('PersonalInformation',Permission.View);const f=protectedKeys[key];if(!f)return true;const p=effectiveRbac?.sensitive?.[f]||[];return p.includes(Permission.Edit)&&p.includes(Permission.View);};
 async function load(file:File){setBusy(true);setRows([]);setSelected({});setNote('');try{
   if(!/\.xlsx$/i.test(file.name)||file.size>5*1024*1024)throw Error('Choose an Excel (.xlsx) workbook under 5 MB.');
   const parsed=readProfiles(await readImportWorkbook(await file.arrayBuffer()));setRows(parsed);setNote(parsed.length?'Review each employee below.':'No employee data in 01 Profiles. Fill one employee column and try again.');
 }catch(e){setNote(e instanceof Error?e.message:'Could not read workbook.');}finally{setBusy(false);}}
 async function save(row:Column,user:User){
  if(busy||loading||failed)return;
  const chosen=planFields(row,user,allowed).filter(f=>f.status==='Ready to fill'&&selected[row.column+':'+f.key]);
  if(!chosen.length)return;setBusy(true);setNote('');
  try{const v=row.values;const {error,data}=await supabase.rpc('fill_reviewed_payroll_profile',{p_employee:user.id,p_code:v['Employee ID'],p_name:v['Legal full name'],p_bu:v['Business unit'],p_fields:Object.fromEntries(chosen.map(f=>[f.key,f.value])),p_ids_verified:v['Government ID verification']?.trim().toLowerCase()==='verified'});
   if(error || data!==chosen.length)throw Error();setNote('Saved '+data+' missing field(s) for '+user.name+'.');setSelected({});await reload();
  }catch{setNote('Could not confirm the save. Refresh the directory and recheck the match, field permissions, and current values before retrying.');}finally{setBusy(false);}
 }
 return <section className="space-y-4 rounded-xl border bg-white p-5 dark:bg-slate-800"><h2 className="text-xl font-bold">Connect employee profiles</h2>
 <p>Download the completed Google Sheet as Microsoft Excel, then choose it here. HRIS matches the employee code, legal name and business unit from <b>01 Profiles</b>. You can fill missing dates and verified government IDs. Existing values are preserved.</p>
 <p className="text-sm">Review banking and payment details in the employee profile and Finance verification workflow. Employment changes, policies, and pay packages keep their separate approval steps.</p>
 <label className="block font-semibold">Profile workbook <input type="file" accept=".xlsx" className="mt-2 block" disabled={busy||loading||failed} onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(file)void load(file);}}/></label>
 <button className="underline" disabled={busy||loading} onClick={()=>void reload()}>Refresh employee directory</button>
 {rows.length>0&&<button disabled={busy} className="ml-4 underline" onClick={()=>{setRows([]);setSelected({});setNote('');}}>Clear workbook</button>}
 {failed&&<p role="alert">Directory unavailable. Refresh before matching or saving.</p>}
 <p role="status">{busy?'Working…':loading?'Loading employee directory…':note}</p>
 {!loading&&!failed&&rows.map(row=>{const {user,issue}=matchProfile(row,rows,users);
 return <article key={row.column} className="space-y-2 rounded-lg border p-4"><h3 className="font-bold">{row.values['Employee ID']||'Column '+row.column} · {row.values['Legal full name']||'Name missing'}</h3>
 {issue||!user?<p>{issue}</p>:<><p>Matched · {user.businessUnit} · <Link className="underline" target="_blank" rel="noopener" to={'/users/'+user.id}>Open employee profile</Link></p>
 {planFields(row,user,allowed).map(f=>{const id=row.column+':'+f.key;return <label key={f.key} className="flex items-center gap-2"><input type="checkbox" disabled={busy||f.status!=='Ready to fill'} checked={f.status==='Ready to fill'&&!!selected[id]} onChange={e=>setSelected({...selected,[id]:e.target.checked})}/>
 {f.label}: {f.status}{f.status==='Ready to fill'?' · '+(protectedKeys[f.key]?'ending '+f.value.replace(/\D/g,'').slice(-4):f.value):''}</label>;})}
 <button className="rounded bg-indigo-700 px-3 py-2 text-white disabled:opacity-50" disabled={busy||!planFields(row,user,allowed).some(f=>f.status==='Ready to fill'&&selected[row.column+':'+f.key])} onClick={()=>void save(row,user)}>Save selected fields</button></>}
 </article>;})}</section>;
}
