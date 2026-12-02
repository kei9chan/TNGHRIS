import React,{useState} from 'react';
import RecoveryWorkspace from '../modules/inventory/RecoveryWorkspace';
import {manilaDate} from '../modules/inventory/model';
import {inputClass} from '../modules/operations/ui';
export default function MyInventoryCharges(){const [from,setFrom]=useState(manilaDate().slice(0,7)+'-01'),[to,setTo]=useState(manilaDate());return <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6"><h1 className="text-3xl font-bold">My inventory charges</h1><p className="text-sm text-slate-500">View your notice, respond or dispute, review signed authority and follow actual payments verified by Finance.</p><div className="flex flex-wrap gap-3"><label>Recovery dates from<input type="date" className={inputClass} value={from} onChange={e=>setFrom(e.target.value)}/></label><label>To<input type="date" className={inputClass} value={to} onChange={e=>setTo(e.target.value)}/></label></div><RecoveryWorkspace own from={from} to={to}/></div>;}
