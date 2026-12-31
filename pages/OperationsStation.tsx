import {theftReportPath} from '../utils/theftClaim';
import InventoryRecon from '../modules/inventory/InventoryRecon';
import {useInventoryAccess} from '../modules/inventory/useInventoryAccess';
import Stock86 from './Stock86';
import TheftRewardRates from '../modules/operations/TheftRewardRates';
import TheftInbox from '../modules/operations/TheftInbox';
import {isBod} from '../modules/employeeSnapshot/model';
import DisposalCheck from '../modules/operations/DisposalCheck';
import UnitPicker from '../modules/operations/UnitPicker';
import BalayKitchenSetup,{balayUnit} from '../modules/operations/BalayKitchenSetup';
import ChecklistResults from '../modules/operations/ChecklistResults';
import GuestPulse from './GuestPulse';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import Modal from '../components/ui/Modal';
import LibraryView from '../modules/operations/LibraryView';
import ChecklistAccountability from '../modules/operations/ChecklistAccountability';
import ChecklistPreview from '../modules/operations/ChecklistPreview';
import {assignedPreview,type EmployeePreview} from '../modules/operations/checklistPreviewModel';
import TodayList from '../modules/operations/TodayList';
import { operationsMainViews, operationsToolViews, workspaceLinks, workspaceSelected, canOpenGuestPulse, bodInboxView, rewardSettingsView } from '../modules/operations/navigation';
import {latestVersion} from '../modules/operations/creation';
import TemplateEditor from '../modules/operations/TemplateEditor';
import AssignmentEditor from '../modules/operations/AssignmentEditor';
import ChecklistImport from '../modules/operations/ChecklistImport.tsx';
import { exportChecklistSample } from '../modules/operations/checklistImport.ts';
import AutomationWorkspace from '../modules/operations/AutomationWorkspace';
import MaintenanceWorkspace from '../modules/operations/MaintenanceWorkspace';
import EventWorkspace from '../modules/operations/EventWorkspace';
import ReviewWorkspace from '../modules/operations/ReviewWorkspace';
import AssignmentDetail from '../modules/operations/AssignmentDetail';
import { getOperationsWorkspace, getOperationsOverview, getAssignmentDetail, operationsRpc } from '../modules/operations/service';
import { filters, matchesFilter, formatDue, isOpen, manilaDay, safeUrl, assignmentTitle, assignmentSearchText, assignmentStatus } from '../modules/operations/presentation';
import type { OpsFilter } from '../modules/operations/presentation';
import type { OpsWorkspace, OpsTemplate, OpsKind, OpsAssignment } from '../modules/operations/types';
import { OpsIcon, buttonClass, primaryClass, inputClass } from '../modules/operations/ui';

const mainTabs=operationsMainViews;
export default function OperationsStation() {
  const {user}=useAuth();
  const [searchParams,setSearchParams]=useSearchParams();
  const tab=searchParams.get('view')||'Today';
  const inventoryView=tab==='Inventory Recon';
  const [inventoryHeader,setInventoryHeader]=useState<HTMLDivElement|null>(null);
  const inventoryAccess=useInventoryAccess(user?.id).length>0;
  const [unit,setUnit]=useState(()=>{try{return searchParams.get('unit')||localStorage.getItem(`tng-operations-unit:${user?.id||''}`)||'';}catch{return searchParams.get('unit')||'';}}),[data,setData]=useState<OpsWorkspace|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [collapsed,setCollapsed]=useState(false),[filter,setFilter]=useState<OpsFilter>('Due Today'),[team,setTeam]=useState(false),[query,setQuery]=useState(''),[libraryFilter,setLibraryFilter]=useState('All');
  const [editor,setEditor]=useState<{kind:OpsKind;template?:OpsTemplate}|null>(null),[assign,setAssign]=useState<string|null>(null),[detail,setDetail]=useState<OpsAssignment|null>(null),[versionHistory,setVersionHistory]=useState<OpsTemplate|null>(null),[busy,setBusy]=useState(false);
  const [importing,setImporting]=useState(false);
  const [resources,setResources]=useState<OpsWorkspace|null>(null),[opening,setOpening]=useState(false);
  const [preview,setPreview]=useState<EmployeePreview|null>(null);
  const openSeq=useRef(0);
  useEffect(()=>()=>{openSeq.current++;},[]);
  const detailIdRef=useRef<string|null>(null);detailIdRef.current=detail?.id||null;
  const [updatedAt,setUpdatedAt]=useState<Date|null>(null);
  const summaryView=['Today','Tasks','Progress','Team Progress','Disposal Check',bodInboxView,rewardSettingsView].includes(tab);
  useEffect(()=>{setQuery('');setFilter(tab==='Today'?'Due Today':'All');},[tab]);
  const [delegateId,setDelegateId]=useState(''),[delegateCreate,setDelegateCreate]=useState(false),[delegateAssign,setDelegateAssign]=useState(false);
  const loadSeq=useRef(0);
  const initialActor=useRef('');
  const detailRun=detail?.checklist_run_id;
  const linkedAssignment=searchParams.get('assignment');
  useEffect(()=>{if(linkedAssignment&&data?.actor)void openAssignment(linkedAssignment);},[linkedAssignment,data?.actor]);
  function closeDetail(){setPreview(null);openSeq.current++;setOpening(false);setDetail(null);if(linkedAssignment){const next=new URLSearchParams(searchParams);next.delete('assignment');setSearchParams(next,{replace:true});}}
  const preferenceKey=`tng-operations-unit:${user?.id||''}`;
  const selection=data?.units.find(u=>u.id===unit);
  const canEdit=!!(unit?selection?.edit:data?.masterAdmin);
  const canAssign=!!(unit&&selection?.assign);
  const canManage=!!(unit&&selection?.manage);
  const hasTeam=!!data?.assignments.some(a=>a.assignee_id!==data.actor)||!!selection?.manage||!!selection?.assign;
  const pulseAccess=canOpenGuestPulse(user);
  const boardAccess=isBod(user);
  const stockAccess=pulseAccess||[user?.role,...(user?.roles||[])].some(r=>['HR Manager','HR Staff'].includes(String(r)));
  const workspaceTools=[...(boardAccess?[bodInboxView,rewardSettingsView]:[]),'Checklist history',...(pulseAccess?['Needs attention']:[]),...operationsToolViews(data),...(pulseAccess?['Checklist Results','Guest Pulse']:[]),...(stockAccess?['86 Reports']:[]),...(inventoryAccess?['Inventory Recon']:[])];
  const hasLibraries=!!data?.masterAdmin||!!data?.units.some(u=>u.edit||u.assign);
  const canMaster=!!data?.masterAdmin;
  const load=useCallback(async(silent=false)=>{
    const seq=++loadSeq.current;if(inventoryView){setLoading(false);setError('');return;}if(!silent){setLoading(true);setError('');}
    try {const id=detailIdRef.current;const [next,updated]=await Promise.all([summaryView?getOperationsOverview(unit):getOperationsWorkspace(unit),id?getAssignmentDetail(id):Promise.resolve(null)]);if(seq===loadSeq.current){setData(['Progress','Team Progress'].includes(tab)?{...next,assignments:next.assignments.filter(a=>!a.accountability_test)}:next);setUpdatedAt(new Date());if(updated&&detailIdRef.current===id)setDetail(updated);setError('');if(initialActor.current!==next.actor){initialActor.current=next.actor;if(next.masterAdmin)setTeam(true);}}}
    catch(e){if(seq===loadSeq.current){setError((e as Error).message);if(!silent)setData(null);}}
    finally{if(seq===loadSeq.current)setLoading(false);}
  },[unit,user?.id,summaryView,tab,inventoryView]);
  useEffect(()=>{setData(null);void load();return()=>{loadSeq.current++;};},[load]);
  useEffect(()=>{const refresh=()=>{if(document.visibilityState==='visible')void load(true);};window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);return()=>{window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};},[load]);
  useEffect(()=>{if(!detailRun&&!['Today','Tasks','Progress','Team Progress'].includes(tab))return;const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void load(true);},detailRun||tab==='Team Progress'?15000:30000);return()=>window.clearInterval(timer);},[detailRun,tab,load]);
  useEffect(()=>{try {const linked=searchParams.get('unit');const saved=linked||localStorage.getItem(preferenceKey);if(saved)setUnit(saved);}catch{/* Preferences do not affect permissions. */}},[preferenceKey]);
  const disposalLinkUnit=(tab==='Disposal Check'||tab===bodInboxView||tab===rewardSettingsView)?searchParams.get('unit'):null;
  useEffect(()=>{if(disposalLinkUnit)setUnit(disposalLinkUnit);},[disposalLinkUnit]);
  function switchUnit(next:string){
    if(disposalLinkUnit){
      const params=new URLSearchParams(searchParams);
      for(const key of ['unit','check','day','report'])params.delete(key);
      setSearchParams(params,{replace:true});
    }
    setPreview(null);openSeq.current++;setOpening(false);setResources(null);setUnit(next);setDetail(null);setEditor(null);setAssign(null);setImporting(false);setVersionHistory(null);setQuery('');setDelegateId('');setMessage('');try{localStorage.setItem(preferenceKey,next);}catch{}}
  function navigate(next:string){setSearchParams({view:next});setQuery('');setFilter(next==='Today'?'Due Today':'All');setMessage('');}
  async function openAssignment(id:string,employeeView=false){const seq=++openSeq.current;setOpening(true);setError('');try{const next=await getAssignmentDetail(id);if(seq===openSeq.current){if(employeeView)setPreview(assignedPreview(next));else setDetail(next);}}catch(e){if(seq===openSeq.current)setError((e as Error).message);}finally{if(seq===openSeq.current)setOpening(false);}}
  async function openEditor(kind:OpsKind){const seq=loadSeq.current;setBusy(true);setError('');try{const full=await getOperationsWorkspace(unit);if(seq===loadSeq.current){setResources(full);setEditor({kind});}}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function openAssign(version:string){const seq=loadSeq.current;setBusy(true);setError('');try{const full=await getOperationsWorkspace(unit);if(seq===loadSeq.current){setResources(full);setAssign(version);}}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  async function mutation(name:string,args:Record<string,unknown>,success:string){setBusy(true);setError('');try{await operationsRpc(name,args);await load();setMessage(success);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
  const assignments=useMemo(()=>{const rows=data?.assignments||[];const seen=new Set<string>();return [...rows].sort((a,b)=>Number(b.assignee_id===data?.actor)-Number(a.assignee_id===data?.actor)).filter(a=>{const key=a.checklist_run_id||a.id;if(seen.has(key))return false;seen.add(key);return true;});},[data]);
  const scoped=useMemo(()=>assignments.filter(a=>(team||tab==='Team Progress'||tab==='Scheduling'||tab==='Progress')||a.assignee_id===data?.actor),[assignments,team,tab,data?.actor]);
  const visible=useMemo(()=>scoped.filter(a=>matchesFilter(a,filter)&&assignmentSearchText(a).includes(query.toLowerCase())),[scoped,filter,query]);
  const open=assignments.filter(isOpen),completed=assignments.filter(a=>a.status==='Completed'),total=assignments.filter(a=>a.status!=='Cancelled').length;
  const completion=total?Math.round(completed.length/total*100):0;
  const libraryKind:OpsKind=tab==='Checklist Library'?'checklist':'task';
  const library=(data?.templates||[]).filter(t=>t.kind===libraryKind&&(libraryFilter==='All'||t.status===libraryFilter)&&((latestVersion(t)?.content.title||'')+' '+t.draft.title).toLowerCase().includes(query.toLowerCase()));
  const title=tab==='Today'?'Today’s to-do list':tab;
  const navigateManager=(next:string)=>{
    if(next==='Create Checklist'){if(canEdit)void openEditor('checklist');else {navigate('Checklist Library');setMessage('Select an authorized business-unit workspace to create a checklist.');}}
    else if(next==='Assign Tasks'){if(canAssign)void openAssign('');else {navigate('Tasks');setMessage('Select an authorized business-unit workspace to assign work.');}}
    else navigate(next);
  };
  useEffect(()=>{
    if(loading||!data)return;
    if(tab==='Create Checklist'){
      navigate('Checklist Library');
      if(canEdit)setEditor({kind:'checklist'});
      else setMessage('Select an authorized business-unit workspace to create a checklist.');
    }else if(tab==='Assign Tasks'){
      navigate('Tasks');
      if(canAssign)setAssign('');
      else setMessage('Select an authorized business-unit workspace to assign work.');
    }
  },[tab,loading,data,canEdit,canAssign]);
  const allowedTabs=[...mainTabs,...workspaceTools];
  const knownTab=allowedTabs.includes(tab);
  return <div className="overflow-hidden rounded-3xl border border-slate-200 bg-slate-50 text-slate-800 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
    <div className="flex min-h-[calc(100dvh-12rem)]">
      <aside className={`hidden shrink-0 border-r border-slate-200 bg-white px-3 py-4 transition-all lg:block dark:border-slate-700 dark:bg-slate-900 ${collapsed?'w-20':'w-56'}`}>
        <button type="button" aria-label={collapsed?'Expand workspace sidebar':'Collapse workspace sidebar'} className={`${buttonClass} mb-3`} onClick={()=>setCollapsed(!collapsed)}><OpsIcon name="menu"/></button>
        {!collapsed&&<p className="mb-2 px-4 text-xs font-semibold uppercase tracking-widest text-slate-400">Operations</p>}
        <nav aria-label="Operations desktop navigation" className="space-y-2">{mainTabs.map(x=><button key={x} title={collapsed?x:undefined} aria-current={tab===x?'page':undefined} className={`flex min-h-11 w-full items-center gap-3 rounded-2xl px-4 text-sm font-semibold ${tab===x?'bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200':'hover:bg-slate-50 dark:hover:bg-slate-800'}`} onClick={()=>navigate(x)}><OpsIcon name={x}/>{!collapsed&&x}</button>)}
          {workspaceTools.length>0&&<div className="!mt-4 space-y-1 border-t border-slate-100 pt-5 dark:border-slate-700">{!collapsed&&<p className="mb-3 px-4 text-xs font-bold uppercase tracking-[.2em] text-slate-400">Workspace tools</p>}{workspaceTools.map(x=><button key={x} title={collapsed?x:undefined} className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-4 text-left text-sm ${tab===x?'bg-violet-50 font-semibold text-violet-800 dark:bg-violet-900/40 dark:text-violet-200':'hover:bg-slate-50 dark:hover:bg-slate-800'}`} onClick={()=>navigateManager(x)}><OpsIcon name={x.includes('Library')?'library':'Tasks'}/>{!collapsed&&x}</button>)}</div>}
        </nav>
      </aside>
      <section className="min-w-0 flex-1 pb-24 lg:pb-10">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-6 dark:border-slate-700">
          <div><p className="text-xs font-semibold uppercase tracking-[.2em] text-violet-600 dark:text-violet-300">The Nextperience Group</p><h1 className="mt-1 text-xl font-bold tracking-tight text-violet-800 sm:text-2xl dark:text-violet-200">Operations Station</h1></div>
          <div className="flex w-full min-w-0 items-end gap-3 xl:flex-1 xl:border-l xl:pl-5 dark:border-slate-700" ref={setInventoryHeader}>{!inventoryView&&<>{tab!=='Checklist Results'&&<UnitPicker units={data?.units||[]} value={unit} onChange={switchUnit}/>}<button className={buttonClass} disabled={loading||busy} onClick={()=>void load(tab==='Disposal Check'||tab===bodInboxView)}>Refresh</button></>}</div>
        </header>
        <nav aria-label="Operations workspaces" className="flex flex-wrap gap-2 border-b border-slate-200 bg-violet-50/60 px-4 py-4 sm:px-6 dark:border-slate-700 dark:bg-slate-800/40">
          {hasLibraries&&<button type="button" className={tab==='Checklist Library'?primaryClass:buttonClass} onClick={()=>navigate('Checklist Library')}>Open checklists</button>}
          {workspaceLinks(pulseAccess,inventoryAccess||inventoryView,unit||user?.businessUnitId,boardAccess).map(link=>{
            const active=workspaceSelected(link.path,'/operations',searchParams.toString());
            const classes=(active?primaryClass:buttonClass)+' inline-flex items-center justify-center text-center';
            return link.view?<button key={link.name} type="button" className={classes} aria-current={active?'page':undefined} onClick={()=>navigate(link.view!)}>{link.name}</button>
              :<a key={link.name} className={classes} href={link.path} referrerPolicy="no-referrer">{link.name}</a>;
          })}
        </nav>

        <div className="px-4 pt-4 lg:hidden"><label className="mb-1 block text-xs font-semibold uppercase tracking-widest text-slate-500" htmlFor="operations-view">Workspace view</label><select id="operations-view" className={inputClass} value={knownTab?tab:''} onChange={e=>navigateManager(e.target.value)}>{!knownTab&&<option value="">Choose a view</option>}{allowedTabs.map(view=><option key={view} value={view}>{view}</option>)}</select></div>
        <div className="space-y-5 px-4 py-5 sm:px-6">
          {!inventoryView&&message&&<p role="status" className="rounded-xl bg-violet-50 p-3 text-sm text-violet-800 dark:bg-violet-950/40 dark:text-violet-200">{message}</p>}
          {!inventoryView&&error&&<div role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800 dark:bg-red-950/30 dark:text-red-200"><p>{error}</p><button className="mt-2 underline" onClick={()=>unit?switchUnit(''):void load()}>Retry / reset workspace</button></div>}
          {inventoryView?<InventoryRecon key={user?.id} headerContainer={inventoryHeader}/>:loading?<p role="status" className="py-16 text-center text-slate-500">Loading your authorized workspace…</p>:data&&<>
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-2xl font-bold">{knownTab?title:'Choose a workspace view'}</h2><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{selection?.name||'All authorized business units'} · {manilaDay(new Date())} · Manila time</p></div>{tab!=='Today'&&tab!=='Disposal Check'&&tab!==bodInboxView&&tab!==rewardSettingsView&&(canEdit||canAssign)&&<div className="flex flex-wrap gap-2">{canEdit&&<button className={buttonClass} onClick={()=>void openEditor('task')}>Create task</button>}{canAssign&&<button className={primaryClass} onClick={()=>void openAssign('')}>Assign work</button>}</div>}</div>
            {!knownTab&&<button className={primaryClass} onClick={()=>navigate('Today')}>Open Today</button>}
            {['Scheduling','Coverage'].includes(tab)&&<AutomationWorkspace workspace={data} unit={unit} rulesView={tab==='Scheduling'} onNavigate={navigate} onOpen={openAssignment}/>}
            {['Needs attention','Checklist history'].includes(tab)&&<ChecklistAccountability key={unit+tab} unit={unit} history={tab==='Checklist history'} onOpen={openAssignment}/>}
            {tab===rewardSettingsView&&boardAccess&&<div className="space-y-4">
              <TheftRewardRates key={unit} unit={unit} expanded/>
              {selection&&<div className="flex flex-wrap gap-2">
                <a className={buttonClass} href={theftReportPath(selection.id)} referrerPolicy="no-referrer">Open reporting link for {selection.name}</a>
                <a className={buttonClass} href={theftReportPath(selection.id)+'#qr'} referrerPolicy="no-referrer">View or print venue QR code</a>
              </div>}
            </div>}
            {tab===bodInboxView&&boardAccess&&<TheftInbox key={[user?.id,unit,searchParams.get('report')].join('/')} unit={unit} reportId={searchParams.get('report')} refresh={updatedAt?.getTime()}/>}
            {tab==='Disposal Check'&&knownTab&&<DisposalCheck key={[user?.id,unit,searchParams.get('day'),searchParams.get('check')].join('/')} unit={unit} initialDay={searchParams.get('day')} checkId={searchParams.get('check')} refresh={updatedAt?.getTime()}/>}
            {tab==='Checklist Results'&&pulseAccess&&<ChecklistResults key={user?.id}/>}
            {tab==='Review'&&data.units.some(u=>u.review)&&<ReviewWorkspace key={unit} workspace={data} unit={unit} onRefresh={()=>load(true)} onExecution={openAssignment}/>}
            {tab==='Events'&&<EventWorkspace key={unit} workspace={data} unit={unit} onRefresh={()=>load(true)} onOpen={openAssignment}/>}
            {tab==='Guest Pulse'&&pulseAccess&&<GuestPulse unit={unit}/>}
            {tab==='86 Reports'&&stockAccess&&<Stock86 unit={unit}/>}
            {tab==='Maintenance'&&<MaintenanceWorkspace key={unit} workspace={data} unit={unit} onNavigate={navigateManager} onRefresh={()=>load(true)} onOpen={openAssignment}/>}
            {['Today','Tasks'].includes(tab)&&<>
              {tab==='Tasks'&&canMaster&&<section className="rounded-2xl border border-violet-100 bg-violet-50 p-5 dark:border-slate-700 dark:bg-violet-950/30"><h3 className="font-semibold">Work assigned to Business Unit Managers</h3><p className="mt-1 text-sm text-slate-500">{assignments.filter(a=>a.assignee_is_bum&&isOpen(a)).length} outstanding · {assignments.filter(a=>a.assignee_is_bum&&matchesFilter(a,'Overdue')).length} overdue</p><div className="mt-3 space-y-2">{assignments.filter(a=>a.assignee_is_bum&&isOpen(a)).slice(0,5).map(a=><button key={a.id} className="block w-full rounded-xl bg-white p-3 text-left text-sm dark:bg-slate-800" onClick={()=>void openAssignment(a.id)}><strong>{assignmentTitle(a)}</strong><span className="mt-1 block text-slate-500">{a.assignee_name} · {a.unit_name} · {formatDue(a.due_at)}</span></button>)}</div><button className={`${buttonClass} mt-3`} onClick={()=>{setTeam(true);navigate('Tasks');}}>View team assignments</button></section>}
              {hasTeam&&tab!=='Scheduling'&&<div className="flex gap-2"><button className={`${buttonClass} ${!team?'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200':''}`} onClick={()=>setTeam(false)}>My Tasks</button><button className={`${buttonClass} ${team?'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200':''}`} onClick={()=>setTeam(true)}>Team Tasks</button></div>}
              {tab==='Today'&&data.units.length>0&&<button type="button" className={buttonClass} onClick={()=>navigate('Disposal Check')}>Disposal Check · Log a disposal run</button>}
              {tab==='Today'&&<TodayList assignments={scoped} showAssignee={team} allUnits={!unit} onOpen={a=>void openAssignment(a.id)} onPreview={team?a=>void openAssignment(a.id,true):undefined} onAll={()=>navigate('Tasks')}/>}
              {tab==='Tasks'&&<>
              <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap gap-2">{filters.map(x=><button key={x} aria-pressed={filter===x} className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${filter===x?'border-violet-600 bg-violet-600 text-white':'border-slate-200 bg-white text-slate-500 hover:border-violet-300 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300'}`} onClick={()=>setFilter(x)}>{x}</button>)}</div><input aria-label="Search assignments" className={`${inputClass} sm:max-w-60`} placeholder="Search tasks, assets or assignees" value={query} onChange={e=>setQuery(e.target.value)}/></div>
              <div className="grid grid-cols-3 gap-2 sm:gap-4">{[['Outstanding',scoped.filter(isOpen).length],['Due today',scoped.filter(a=>matchesFilter(a,'Due Today')).length],['Completed',scoped.filter(a=>a.status==='Completed').length]].map(([label,value])=><div className="rounded-2xl border border-slate-100 bg-white p-3 sm:p-5 dark:border-slate-700 dark:bg-slate-800" key={label}><p className="text-sm text-slate-500">{label}</p><strong className="mt-2 block text-3xl">{value}</strong></div>)}</div>
              {!visible.length?<div className="rounded-2xl border border-dashed border-slate-200 py-20 text-center dark:border-slate-700"><OpsIcon name="Tasks" className="mx-auto h-10 w-10 text-violet-300"/><h3 className="mt-4 text-xl font-semibold">{scoped.length?'No tasks match this view':'No assignments yet'}</h3><p className="mx-auto mt-2 max-w-sm text-sm text-slate-500">{scoped.length?'Try another filter to see your other assignments.':canAssign?'Assign a published task or checklist from your library.':'Your assigned work and instructions will appear here.'}</p>{filter!=='All'&&<button className={`${buttonClass} mt-4`} onClick={()=>setFilter('All')}>Show all tasks</button>}</div>:<div className="space-y-5">{data.units.filter(u=>visible.some(a=>a.business_unit_id===u.id)).map(u=><section key={u.id}><h3 className="mb-3 text-xs font-bold uppercase tracking-widest text-slate-400">{u.name}</h3><div className="grid gap-3 xl:grid-cols-2">{visible.filter(a=>a.business_unit_id===u.id).map(a=><div key={a.id} className="flex flex-col"><button className="flex gap-4 rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:border-violet-300 hover:shadow-md dark:border-slate-700 dark:bg-slate-800" onClick={()=>void openAssignment(a.id)}><span className={`mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border ${a.status==='Completed'?'border-violet-600 bg-violet-600 text-white':'border-violet-200 text-violet-500'}`}>{a.status==='Completed'?'✓':<OpsIcon name="Tasks"/>}</span><span className="min-w-0 flex-1"><span className="block font-semibold">{assignmentTitle(a)}</span>{a.event&&<span className="mt-1 block text-sm text-violet-700">{a.event.event_title} · starts {formatDue(a.event.start)}</span>}{a.maintenance&&<span className="mt-1 block text-sm text-violet-700">{a.maintenance.name} · {a.maintenance.asset_tag}</span>}<span className="mt-1 block text-sm text-slate-500 dark:text-slate-400">{(a.execution?a.execution.shared:!!a.checklist_run_id)?`Shared team · ${a.members?.length||0} staff`:a.assignee_name} · {a.kind} v{a.version}</span><span className={`mt-2 block text-xs ${matchesFilter(a,'Overdue')?'font-semibold text-red-600':'text-slate-500 dark:text-slate-400'}`}>{formatDue(a.due_at)} · {a.priority}</span>{a.snooze?.state==='Queued'&&new Date(a.snooze.until_at)>new Date()&&isOpen(a)&&<span className="mt-2 block text-xs text-violet-700 dark:text-violet-300">Your reminders snoozed until {formatDue(a.snooze.until_at)}</span>}{a.review&&a.review.mode!=='Daily Summary'&&<span className="mt-2 block text-xs text-amber-700 dark:text-amber-300">{a.review?.mode}</span>}</span>{a.execution?.outcome==='Issues'&&<span className="text-xs font-semibold text-amber-700">Issues flagged</span>}<span className="h-fit rounded-full bg-violet-50 px-2 py-1 text-xs font-bold text-violet-800 dark:bg-violet-950 dark:text-violet-200">{assignmentStatus(a)}</span></button>{team&&a.kind==='checklist'&&<button type="button" className={buttonClass+" self-end mt-1"} aria-label={`Employee view: ${assignmentTitle(a)}`} onClick={()=>void openAssignment(a.id,true)}>Employee view</button>}</div>)}</div></section>)}</div>}
              </>}
            </>}
            {['Progress','Team Progress'].includes(tab)&&<>
              <div className="rounded-3xl border border-violet-100 bg-white p-7 dark:border-slate-700 dark:bg-slate-800"><div className="flex items-end justify-between"><div><p className="text-sm text-slate-500">Completion · all visible assignments</p><strong className="mt-2 block text-5xl text-violet-800 dark:text-violet-200">{completion}%</strong></div><p className="text-sm text-slate-500">{completed.length} of {total} completed</p></div><div className="mt-6 h-3 overflow-hidden rounded-full bg-violet-100"><div className="h-full rounded-full bg-violet-600" style={{width:`${completion}%`}}/></div><p className="mt-3 text-xs text-slate-500">Cancelled assignments are excluded. Completion is employee confirmation; independent verification is tracked separately in Review.</p></div>
              <div className="grid grid-cols-3 gap-2 sm:gap-4">{[['Outstanding',open.length],['Overdue',assignments.filter(a=>matchesFilter(a,'Overdue')).length],['Cancelled',assignments.filter(a=>a.status==='Cancelled').length]].map(([label,value])=><div key={label} className="rounded-2xl border bg-white p-5 dark:border-slate-700 dark:bg-slate-800"><p className="text-sm text-slate-500">{label}</p><strong className="mt-2 block text-3xl">{value}</strong></div>)}</div>
              <div className="overflow-auto rounded-2xl border bg-white dark:border-slate-700 dark:bg-slate-800"><table className="w-full text-left text-sm"><thead><tr className="border-b dark:border-slate-700">{['Business unit','Assigned / in progress','Completed','Overdue'].map(x=><th className="p-4" key={x}>{x}</th>)}</tr></thead><tbody>{data.units.filter(u=>!unit||u.id===unit).map(u=><tr key={u.id} className="border-b last:border-0 dark:border-slate-700"><td className="p-4"><button className="font-semibold text-violet-700 underline dark:text-violet-300" onClick={()=>switchUnit(u.id)}>{u.name}</button></td><td className="p-4">{open.filter(a=>a.business_unit_id===u.id).length}</td><td className="p-4">{completed.filter(a=>a.business_unit_id===u.id).length}</td><td className="p-4">{assignments.filter(a=>a.business_unit_id===u.id&&matchesFilter(a,'Overdue')).length}</td></tr>)}</tbody></table></div>
              {tab==='Team Progress'&&<section className="space-y-3 rounded-2xl border p-4"><h3 className="font-semibold">Team tasks</h3><p className="text-sm text-slate-500">Refreshes every 15 seconds while open{updatedAt?' · Last updated '+updatedAt.toLocaleTimeString('en-PH',{timeZone:'Asia/Manila'}):''}</p>
                {assignments.filter(a=>isOpen(a)||a.status==='Completed'&&manilaDay(a.due_at)===manilaDay(new Date())).sort((a,b)=>(a.due_at||'').localeCompare(b.due_at||'')).map(a=><button key={a.id} type="button" onClick={()=>void openAssignment(a.id)} className="flex w-full items-center justify-between gap-4 rounded-xl border p-3 text-left"><span><strong>{assignmentTitle(a)}</strong><span className="block text-sm text-slate-500">{a.unit_name} · {a.members?.map(m=>m.name).join(', ')||a.assignee_name} · {formatDue(a.due_at)}</span></span><span className="text-sm">{matchesFilter(a,'Overdue')?'Overdue · ':''}{a.status} ›</span></button>)}
              </section>}
              {tab==='Team Progress'&&<div className="space-y-3">{Array.from(new Set((data.assignments||[]).map(a=>a.assignee_id))).map(id=>{const rows=data.assignments.filter(a=>a.assignee_id===id);return <div key={id} className="flex flex-wrap justify-between gap-2 rounded-xl border bg-white p-4 dark:border-slate-700 dark:bg-slate-800"><strong>{rows[0].assignee_name}</strong><span className="text-sm text-slate-500">{rows.filter(a=>a.status==='Completed').length} completed · {rows.filter(isOpen).length} outstanding</span></div>;})}</div>}
              {hasLibraries&&<div className="flex flex-wrap gap-3"><button className={buttonClass} onClick={()=>navigate('Task Library')}>{canMaster?'Master & Unit Task Library':'Task Library'}</button><button className={buttonClass} onClick={()=>navigate('Checklist Library')}>Checklist Library</button></div>}
            </>}
            {tab==='Checklist Library'&&unit===balayUnit&&canEdit&&canAssign&&<BalayKitchenSetup titles={data.templates.map(t=>t.draft.title)} onSaved={()=>load(true)}/>}
            {['Task Library','Checklist Library'].includes(tab)&&hasLibraries&&<LibraryView key={`${unit}:${libraryKind}`} workspace={data} unit={unit} kind={libraryKind} templates={library} query={query} onQuery={setQuery} status={libraryFilter} onStatus={setLibraryFilter} canEdit={canEdit} canAssign={canAssign} busy={busy} onCreate={()=>setEditor({kind:libraryKind})} onEdit={t=>setEditor({kind:t.kind,template:t})} onAssign={setAssign} onHistory={setVersionHistory} onDuplicate={t=>void mutation('ops_template_action',{p_id:t.id,p_unit:unit||null,p_action:'duplicate',p_revision:t.revision},'Draft copy created in this library.')} onArchive={t=>void mutation('ops_template_action',{p_id:t.id,p_unit:t.business_unit_id,p_action:'archive',p_revision:t.revision},'Template archived. Existing assignments are preserved.')} onImport={()=>setImporting(true)} onExport={exportChecklistSample}/>}
            {tab==='Settings'&&<>
              <section className="space-y-3 rounded-2xl border bg-white p-5 dark:border-slate-700 dark:bg-slate-800"><h3 className="font-semibold">Workspace preferences</h3><p className="text-sm text-slate-500">Your selected workspace is remembered on this device. Access comes from your active HRIS roles and business-unit assignments. Times use Asia/Manila.</p><p className="text-sm">{data.units.length} authorized workspace{data.units.length===1?'':'s'} available.</p><div className="flex flex-wrap gap-2">{data.units.map(u=><button key={u.id} className={buttonClass} onClick={()=>switchUnit(u.id)}>{u.name}</button>)}</div></section>
              {canManage&&<section className="space-y-4 rounded-2xl border bg-white p-5 dark:border-slate-700 dark:bg-slate-800"><h3 className="font-semibold">Supervisor permissions · {selection?.name}</h3><p className="text-sm text-slate-500">Grant task creation and assignment separately. Assignment access remains restricted to the supervisor’s direct reporting team in this unit. Revoking permissions takes effect immediately.</p><select aria-label="Supervisor" className={inputClass} value={delegateId} onChange={e=>{setDelegateId(e.target.value);const p=data.permissions.find(p=>p.user_id===e.target.value);setDelegateCreate(!!p?.can_create);setDelegateAssign(!!p?.can_assign);}}><option value="">Select unit staff</option>{data.people.map(p=><option key={p.id} value={p.id}>{p.name} · {p.position}</option>)}</select><label className="flex gap-3 text-sm"><input type="checkbox" checked={delegateCreate} onChange={e=>setDelegateCreate(e.target.checked)}/>Create and publish unit templates</label><label className="flex gap-3 text-sm"><input type="checkbox" checked={delegateAssign} onChange={e=>setDelegateAssign(e.target.checked)}/>Assign to direct reports</label><button className={primaryClass} disabled={!delegateId||busy} onClick={()=>void mutation('ops_delegate',{p_unit:unit,p_user:delegateId,p_create:delegateCreate,p_assign:delegateAssign},'Supervisor permissions saved.')}>Save permissions</button></section>}
            </>}
          </>}
        </div>
      </section>
    </div>
    <nav data-mobile-footer aria-label="Operations bottom navigation" className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-4 border-t border-slate-200 bg-white lg:hidden dark:border-slate-700 dark:bg-slate-900" style={{paddingBottom:'env(safe-area-inset-bottom)'}}>
      {mainTabs.map(view=><button key={view} type="button" aria-current={tab===view?'page':undefined} onClick={()=>navigate(view)} className={`flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${tab===view?'text-violet-700 dark:text-violet-300':'text-slate-500 dark:text-slate-400'}`}><OpsIcon name={view} className="h-6 w-6"/>{view}</button>)}
    </nav>
    {!inventoryView&&tab!=='Disposal Check'&&tab!==bodInboxView&&tab!==rewardSettingsView&&canEdit&&!loading&&<button aria-label="Create an operational task" title="Create task" className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-30 flex h-12 w-12 items-center justify-center rounded-full bg-[#3d1952] text-3xl font-light text-white shadow-xl hover:bg-violet-800 lg:bottom-28" onClick={()=>void openEditor('task')}>+</button>}
    {data&&importing&&!loading&&tab==='Checklist Library'&&<ChecklistImport unit={unit} workspace={data}
      onChoose={id=>{switchUnit(id);setImporting(true);}}
      onClose={()=>setImporting(false)}
      onSaved={async(count,published)=>{setQuery('');setLibraryFilter('All');setMessage(count+' checklists '+(published?'published':'saved as drafts')+' in '+(selection?.name||'TNG Master Library')+'.');await load();}}/>}
    {data&&editor&&<TemplateEditor workspace={resources||data} unit={editor.template?(editor.template.business_unit_id||''):unit} kind={editor.kind} template={editor.template} onClose={()=>{setEditor(null);setResources(null);}} onSaved={()=>load()}/>}
    {data&&assign!==null&&<AssignmentEditor allowTest={[user?.role,...(user?.roles||[])].some(r=>String(r)==='Admin')} workspace={resources||data} unit={unit} initialVersion={assign} onClose={()=>{setAssign(null);setResources(null);}} onSaved={()=>load()}/>}
    {opening&&!detail&&<Modal isOpen onClose={closeDetail} title="Opening checklist…" viewportFit><p role="status" className="py-8 text-center text-slate-500">Loading checklist…</p></Modal>}
    {preview&&data&&<ChecklistPreview model={preview} onClose={closeDetail}/>}
    {data&&detail&&<AssignmentDetail assignment={detail} workspace={data} onClose={closeDetail} onSaved={()=>load(true)}/>}
    {versionHistory&&<Modal isOpen onClose={()=>setVersionHistory(null)} title={`${versionHistory.draft.title} · published versions`} size="3xl" viewportFit><div className="space-y-4">{versionHistory.versions.map(v=><details key={v.id} className="rounded-xl border p-4 dark:border-slate-700"><summary className="cursor-pointer font-semibold">Version {v.version} · {formatDue(v.published_at)}</summary><h3 className="mt-3 font-semibold">{v.content.title}</h3><p className="mt-2 whitespace-pre-wrap text-sm">{v.content.description}</p><p className="mt-2 whitespace-pre-wrap text-sm">{v.content.instructions}</p>{safeUrl(v.content.sop_url)&&<a className="text-violet-700 underline" href={safeUrl(v.content.sop_url)} target="_blank" rel="noopener noreferrer">Open SOP ↗</a>}{v.items.map(i=><div key={i.id} className="mt-3 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800"><strong>{i.ordinal+1}. {i.snapshot.title}</strong><p className="mt-1 whitespace-pre-wrap">{i.snapshot.instructions}</p><span className="text-xs text-slate-500">{i.required?'Required':'Optional'} · {i.response_type}</span></div>)}</details>)}</div></Modal>}
  </div>;
}
