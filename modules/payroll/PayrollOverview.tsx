import React, {useEffect, useState} from 'react';
import {Link, Navigate, useNavigate, useSearchParams} from 'react-router-dom';
import {useAuth} from '../../hooks/useAuth';
import {usePermissions} from '../../hooks/usePermissions';
import {Permission, type User} from '../../types';
import {PAYROLL_ACCESS_CHANGED} from './access';
import {defaultPayrollCycle,formatCutoff,formatPayrollDate,payrollCycleForCutoff} from './payrollCycle';
import {modeLabel,readSelection,validCutoff,type Selection} from './workspace';
import {actionable,attendanceSummary,commitSelection,financeSummary,inAudience,preferenceKey,readPreference,reviewer,type View,type Unit,type Period} from './overviewModel';
import {loadUnits,loadPeriods,loadReadiness,loadApprovals,loadHandoff} from './overviewRead';
import './payrollOverview.css';

const classic = '/payroll/access';
const titles = {HR:'Attendance preparation',Finance:'Finance inbox',BOD:'Board review'};
const shortDate=(iso:string)=>new Intl.DateTimeFormat('en-PH',{day:'numeric',month:'short',timeZone:'Asia/Manila'}).format(new Date(iso+'T00:00:00Z'));
const run = '/payroll/run';
const fallback = <nav className="po-links"><Link to={classic}>Payroll Access</Link><Link to={run}>Run Payroll</Link><Link to="/payroll/ready">Ready for Payroll</Link><Link to="/payroll/approvals">Payroll Approvals</Link></nav>;

function useCheck<T>(key:string, query:(signal:AbortSignal)=>Promise<T>){
  const [state,set]=useState<{key:string;value?:T;failed?:boolean}>();
  useEffect(()=>{
    set(undefined);
    if(!key)return;
    const control=new AbortController();
    const timeout=setTimeout(()=>{control.abort();set({key,failed:true});},25000);
    void query(control.signal).then(value=>{
      if(!control.signal.aborted)set({key,value});
    },()=>{if(!control.signal.aborted)set({key,failed:true});}).finally(()=>clearTimeout(timeout));
    return ()=>{clearTimeout(timeout);control.abort();};
    // Each request identity includes its inputs. Don't reuse a response across accounts or cutoffs.
  },[key]);
  return state?.key===key ? state : undefined;
}
function readSaved(id:string){
  try {
    const pref=readPreference(localStorage,id);
    const saved=readSelection(localStorage,id);
    return {...saved,...(pref.scope ? pref : {classic:pref.classic,view:pref.view})};
  } catch {return {scope:'',from:'',to:'',classic:false,view:undefined};}
}
function savePreference(id:string, data:object){
  try {localStorage.setItem(preferenceKey(id),JSON.stringify(data));}catch{/* Private browsing still supports the overview. */}
}

export default function PayrollOverview(){
  const {user}=useAuth();
  const {can}=usePermissions();
  const [params]=useSearchParams();
  if(!user || !can('Dashboard',Permission.View) || !inAudience(user))return <Navigate to={classic} replace/>;
  const saved=readSaved(user.id);
  if(saved.classic && params.get('view')!=='overview')return <Navigate to={classic} replace/>;
  return <Overview key={[user.id,user.role,user.roles?.join(','),params.toString()].join(':')} user={user} saved={saved} request={params}/>;
}
function Overview({user,saved,request}:{key?:string;user:User;saved:ReturnType<typeof readSaved>;request:URLSearchParams}){
  const navigate=useNavigate();
  const [rev,refresh]=useState(0);
  const [scope,setScope]=useState(request.get('unit')||saved.scope);
  const [role,setRole]=useState<View|undefined>((request.get('role') as View)||saved.view);
  const [message,setMessage]=useState('');
  const reqFrom=request.get('from')||'',reqTo=request.get('to')||'';
  const initial=validCutoff(reqFrom,reqTo)?{from:reqFrom,to:reqTo}:saved;
  const [cutoff,choose]=useState({from:initial.from,to:initial.to});
  const [year,setYear]=useState(()=>{
    const date=validCutoff(initial.from,initial.to)?payrollCycleForCutoff(initial.from,initial.to)?.releaseDate||initial.to:defaultPayrollCycle().releaseDate;
    return Math.max(2000,Math.min(2100,Number(date.slice(0,4))));
  });
  useEffect(()=>{
    const reload=()=>refresh(v=>v+1);
    window.addEventListener('focus',reload);
    window.addEventListener(PAYROLL_ACCESS_CHANGED,reload);
    return ()=>{window.removeEventListener('focus',reload);window.removeEventListener(PAYROLL_ACCESS_CHANGED,reload);};
  },[]);
  const units=useCheck('units:'+rev,signal=>loadUnits(user,signal));
  const rows=units?.value||[], pilot=rows.find(s=>s.pilot);
  const unit=rows.find(s=>s.id===scope)||pilot;
  const view=unit?.views.find(v=>v===role)||unit?.views[0];
  const calendar=useCheck(unit && pilot ? [unit.id,year,rev].join(':'):'',signal=>loadPeriods(unit!.id,year,signal));
  const periods=calendar?.value||[];
  const period=periods.find(p=>p.from===cutoff.from && p.to===cutoff.to) ||
    (!cutoff.from&&!cutoff.to ? periods.find(p=>p.releaseDate>=defaultPayrollCycle().releaseDate)||periods.at(-1) : undefined);
  const selection={scope:unit?.id||'',from:period?.from||'',to:period?.to||''};
  useEffect(()=>{
    if(unit && pilot && period)savePreference(user.id,{...selection,view,classic:false});
  },[user.id,unit?.id,pilot?.id,view,period?.from,period?.to]);
  function open(path:string){
    if(!unit || !period)return;
    try {
      if(commitSelection(localStorage,user.id,selection)){
        window.dispatchEvent(new Event('payroll-workspace-selection'));
        navigate(path);return;
      }
    }catch{/* Don't open a different unit if the browser blocks storage. */}
    setMessage('This browser could not save your selection. Open Run Payroll below and select the unit and cutoff there.');
  }
  if(units?.value && !pilot)return <Navigate to={classic} replace/>;
  function changeYear(y:number){setYear(y);choose({from:'',to:''});setMessage('');}
  return <main className="payroll-overview">
    <header className="po-row">
      <div><div className="po-label">Payroll overview</div><h1>{unit?.pilot && view ? titles[view] : 'Payroll workspace'}</h1></div>
      <div className="po-actions">
        <button type="button" onClick={()=>{savePreference(user.id,{...saved,...(period?selection:{}),view,classic:true});navigate(classic);}}>Use classic Payroll</button>
        <button type="button" onClick={()=>refresh(v=>v+1)}>Refresh</button>
      </div>
    </header>
    {!units && <p role="status">Checking your payroll duties…</p>}
    {units?.failed && <p role="alert">Payroll access could not be checked. Refresh or use the existing screens below.</p>}
    {unit && pilot && <>
      <div className="po-row po-bar">
        <label>Business unit<select value={unit.id} onChange={e=>{setScope(e.target.value);setMessage('');}}>
          {rows.map(s=><option key={s.id} value={s.id}>{s.name}{s.pilot?'':' · Classic'}</option>)}
        </select></label>
        <label>Release year<span className="po-year">
          <button type="button" aria-label="Previous year" onClick={()=>changeYear(year-1)} disabled={year<=2000}>‹</button>
          {year}<button type="button" aria-label="Next year" onClick={()=>changeYear(year+1)} disabled={year>=2100}>›</button>
        </span></label>
        <label>Cutoff<select disabled={!periods.length} value={period?.releaseDate||''} onChange={e=>{
          const p=periods.find(x=>x.releaseDate===e.target.value); if(p){choose(p);setMessage('');}
        }}>
          <option disabled value="">{!calendar?'Loading calendar…':'Select a configured cutoff'}</option>
          {periods.map(p=><option key={p.releaseDate} value={p.releaseDate}>{shortDate(p.from)} – {shortDate(p.to)} · Pay {shortDate(p.releaseDate)}</option>)}
        </select></label>
      </div>
      {calendar?.failed && <p role="alert">The payroll calendar is unavailable. Refresh to try again.</p>}
      {calendar?.value && !period && <p role="status">{periods.length?'Your saved dates do not match this calendar. Choose a cutoff above.':'No cutoff is configured for this release year.'}</p>}
      {unit.pilot && view ? <>
        <div className="po-row">
          <div className="po-actions" role="group" aria-label="Payroll duties">{unit.views.map(v=>
            <button type="button" key={v} aria-pressed={view===v} onClick={()=>setRole(v)}>{v}</button>)}</div>
          <span className="po-muted">Overview pilot · {unit.name}</span>
        </div>
        {period && <Tasks key={[unit.id,period.from,period.to,view,rev].join(':')} unit={unit} period={period} view={view} open={open}/>}
      </> : <section className="po-panel po-row"><div><h2>{unit.name} uses classic Payroll</h2><p>Only {pilot.name} is in the overview pilot.</p></div>
        <button type="button" className="po-go" disabled={!period} onClick={()=>open(run)}>Open Run Payroll →</button>
        <button type="button" onClick={()=>setScope(pilot.id)}>View {pilot.name}</button>
      </section>}
    </>}
    {message && <p role="alert">{message}</p>}
    <footer><h2>Existing payroll screens</h2>{fallback}<p className="po-muted">Classic Payroll opens Payroll Access by default. Select Overview in Payroll to switch back.</p></footer>
  </main>;
}

function Tasks({unit,period,view,open}:{key?:string;unit:Unit;period:Period;view:View;open:(url:string)=>void}){
  const s={scope:unit.id,from:period.from,to:period.to};
  const readiness=useCheck(view==='BOD'?'':'attendance',signal=>loadReadiness(s,signal));
  const handoff=useCheck(view==='Finance'?'finance':'',signal=>loadHandoff(s,signal));
  const approvals=useCheck(unit.finance?'reviews':'',signal=>loadApprovals(s,signal));
  const r=readiness?.value, h=handoff?.value;
  const mode=unit.finance?.mode || r?.mode;
  const runs=approvals?.value;
  const mine=(runs||[]).filter(a=>actionable(a) && a.mode===mode && reviewer(a.step)===view);
  const rows=mine.concat((runs||[]).filter(a=>!mine.includes(a)));
  const inReview=runs?.some(a=>a.mode===mode && a.current && !a.returned && a.kind==='regular');
  const summary=r && (view==='HR' ? attendanceSummary(r) : h && financeSummary(h,r.submittedVersions,!!unit.finance?.canCalculate));
  const partial=readiness?.failed || handoff?.failed || approvals?.failed;
  const working=(view!=='BOD' && !readiness) || (view==='Finance' && !handoff) || (unit.finance && !approvals);
  const metrics=view==='HR' && r ? [
    ['Employees',r.employees],['Published days',r.publishedDays+' / '+r.totalDays],['Blocked days',r.blockedDays],
  ] : view==='Finance' && h && r ? [
    ['Attendance',!h.packageId?'Awaiting HR':r.submittedVersions?'Received':'Recheck'],
    ['Gross pay',h.grossId?'Saved':'No draft'],['Net pay',h.netId?'Saved':'No draft'],
  ] : view==='BOD' && runs ? [
    ['Your decisions',mine.length],['Approved versions',runs.filter(a=>a.current&&!a.returned&&a.step===6).length],
    ['Returned versions',runs.filter(a=>a.returned).length],
  ] : [];
  return <>
    <div className="po-row">
      <div><strong>{formatCutoff(s.from,s.to)}</strong><p className="po-muted">Pay date · {formatPayrollDate(period.releaseDate)}</p></div>
      {mode && <span className={'po-badge '+(mode==='live'?'ok':'warn')}>{modeLabel(mode)}</span>}
    </div>
    {working && <p role="status">Checking this cutoff…</p>}
    {partial && <p role="alert">Some checks are unavailable. Refresh or use the existing payroll screens. Missing checks do not mean this cutoff is clear.</p>}
    {metrics.length>0 && <dl>{metrics.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {summary && <section className={'po-panel '+summary.tone}>
      <div className="po-row">
        <div className="po-copy"><h2>{inReview && view==='Finance'?'Submitted payroll on file':summary.title}</h2>
          <p>{inReview && view==='Finance'?'See the submitted version and approval stage below.':summary.detail}</p></div>
        <button type="button" className="po-go" onClick={()=>open(view==='Finance' && h?.packageId ? run+'?stage=calculate' : run)}>
          {view==='HR'?'Review attendance':h?.packageId?'Open payroll':'View preparation'} →</button>
      </div>
      {view==='HR' && r && <>
        {!!r.blockedDays && r.issues.slice(0,3).map(i=><div className="po-item po-row" key={i.issue}><span>{i.issue}</span><strong>{i.days} employee-days</strong></div>)}
        {r.payVisible && r.reviewedPayEmployees!=null && <div className="po-item po-row">
          <span>Approved base pay · {r.reviewedPayEmployees} of {r.employees} employees</span>
          {r.reviewedPayEmployees<r.employees && <button type="button" onClick={()=>open('/payroll/pay-packages')}>Review pay packages →</button>}
        </div>}
      </>}
      {view==='Finance' && h?.version && <p className="po-muted">Attendance v{h.version} · Saved amounts are rechecked when you open payroll.</p>}
    </section>}
    {runs && <section className="po-panel">
      <div className="po-row"><h2>{mine.length ? 'Waiting for you · '+mine.length : 'Submitted versions'}</h2>
        <button type="button" onClick={()=>open('/payroll/approvals')}>All approvals →</button>
      </div>
      {!rows.length && <p>No submitted versions are visible for this unit and cutoff.</p>}
      {rows.map(a=><div className="po-row po-item" key={a.id}>
        <div className="po-copy"><strong>{a.stage}</strong><p className="po-muted">{a.kind} · v{a.version} · {modeLabel(a.mode)}</p></div>
        {mine.includes(a) && <span className="po-badge">Your review</span>}
        <button type="button" className={mine.includes(a)?'po-go':''} onClick={()=>open('/payroll/approvals?run='+encodeURIComponent(a.id))}>{mine.includes(a)?'Review version':'View version'} →</button>
      </div>)}
    </section>}
    <p className="po-muted">This overview is read-only. Approval, payment confirmation and payslip release are separate steps.</p>
  </>;
}
