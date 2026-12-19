import PilotProgress from './PilotProgress';
import {pilotEligible} from './pilotProgressModel';
import {BoardAmount} from './BoardReview';
import {boardStep} from './boardModel';
import React, {useEffect, useState} from 'react';
import {Link, Navigate, useNavigate, useSearchParams} from 'react-router-dom';
import {useAuth} from '../../hooks/useAuth';
import {usePermissions} from '../../hooks/usePermissions';
import {Permission, type User} from '../../types';
import {PAYROLL_ACCESS_CHANGED} from './access';
import {defaultPayrollCycle,formatCutoff,formatPayrollDate,payrollCycleForCutoff} from './payrollCycle';
import {modeLabel,readSelection,validCutoff,type Selection} from './workspace';
import {actionable,commitSelection,inAudience,preferenceKey,readPreference,reviewer,type View,type Unit,type Period} from './overviewModel';
import {loadUnits,loadPeriods,loadReadiness,loadApprovals,loadHandoff} from './overviewRead';
import ApprovalTracker from './ApprovalTracker';
import {chooseVersion} from './approvalTracking';
import FinanceInbox from './FinanceInbox';
import {financeSnapshot,handoffState} from './financePilot';
import HrReadinessPanel from './HrReadinessPanel';
import {loadChecklist,type Target} from './hrReadiness';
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
  const [checks,setChecks]=useState(false);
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
  const checking=!!(checks&&period&&unit&&pilotEligible(unit));
  function open(path:string,state?:Target['state'],target=period){
    if(!unit || !period || !target || !periods.includes(target))return;
    try {
      if(commitSelection(localStorage,user.id,{scope:unit.id,from:target.from,to:target.to})){
        window.dispatchEvent(new Event('payroll-workspace-selection'));
        navigate(path,{state});return;
      }
    }catch{/* Don't open a different unit if the browser blocks storage. */}
    setMessage('This browser could not save your selection. Open Run Payroll below and select the unit and cutoff there.');
  }
  if(units?.value && !pilot)return <Navigate to={classic} replace/>;
  function changeYear(y:number){setYear(y);choose({from:'',to:''});setMessage('');}
  return <main className="payroll-overview">
    <header className="po-row">
      <div><div className="po-label">Payroll overview</div><h1>{checking?'Pilot checks':unit?.pilot && view ? titles[view] : 'Payroll workspace'}</h1></div>
      <div className="po-actions">
        <button type="button" onClick={()=>{savePreference(user.id,{...saved,...(period?selection:{}),view,classic:true});navigate(classic);}}>Use classic Payroll</button>
        <button type="button" onClick={()=>refresh(v=>v+1)}>Refresh</button>
      </div>
    </header>
    {!units && <p role="status">Checking your payroll duties…</p>}
    {units?.failed && <p role="alert">Payroll access could not be checked. Refresh or use the existing screens below.</p>}
    {unit && pilot && <>
      <div className="po-row po-bar">
        <label>Business unit<select value={unit.id} onChange={e=>{setChecks(false);setScope(e.target.value);setMessage('');}}>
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
            <button type="button" key={v} aria-pressed={!checking&&view===v} onClick={()=>{setChecks(false);setRole(v);}}>{v}</button>)}
            {period&&pilotEligible(unit)&&<button type="button" aria-pressed={checking} onClick={()=>setChecks(!checking)}>Pilot checks</button>}
          </div>
          <span className="po-muted">Overview pilot · {unit.name}</span>
        </div>
        {period && checking && <PilotProgress key={[unit.id,period.from,period.to,view,rev].join(':')}
          unit={unit} period={period} calendar={periods}
          showCutoff={p=>{choose({from:p.from,to:p.to});setChecks(false);setMessage('');}}
          compare={p=>open('/payroll/pilot',undefined,p)} procedures={()=>open('/payroll/payments')}/>}
        {period && !checking && <Tasks key={[unit.id,period.from,period.to,view,rev].join(':')} unit={unit} period={period} view={view} open={open}
          requested={request.get('unit')===unit.id && reqFrom===period.from && reqTo===period.to ? request.get('run')||'' : ''}/>}
      </> : <section className="po-panel po-row"><div><h2>{unit.name} uses classic Payroll</h2><p>Only {pilot.name} is in the overview pilot.</p></div>
        <button type="button" className="po-go" disabled={!period} onClick={()=>open(run)}>Open Run Payroll →</button>
        <button type="button" onClick={()=>setScope(pilot.id)}>View {pilot.name}</button>
      </section>}
    </>}
    {message && <p role="alert">{message}</p>}
    <footer><h2>Existing payroll screens</h2>{fallback}<p className="po-muted">Classic Payroll opens Payroll Access by default. Select Overview in Payroll to switch back.</p></footer>
  </main>;
}

function Tasks({unit,period,view,open,requested}:{requested:string;key?:string;unit:Unit;period:Period;view:View;open:(url:string,state?:Target['state'])=>void}){
  const s={scope:unit.id,from:period.from,to:period.to};
  const hr=useCheck(view==='HR'?'hr':'',signal=>loadChecklist(unit,period,signal));
  const readiness=useCheck(view==='Finance'?'attendance':'',signal=>loadReadiness(s,signal));
  const handoff=useCheck(view==='Finance'?'finance':'',signal=>loadHandoff(s,signal));
  const approvals=useCheck(unit.finance?'reviews':'',signal=>loadApprovals(s,signal));
  const r=readiness?.value, h=handoff?.value;
  const mode=unit.finance?.mode || hr?.value?.r.mode || r?.mode;
  const runs=approvals?.value;
  const mine=(runs||[]).filter(a=>actionable(a) && a.mode===mode && reviewer(a.step)===view);
  const rows=mine.concat((runs||[]).filter(a=>!mine.includes(a)));
  const board=view==='BOD'?mine.filter(boardStep):[];
  const reviewPath=(t:(typeof rows)[number])=>'/payroll/approvals?run='+encodeURIComponent(t.id)+
    (t.kind==='regular'?'&track=1':'')+(board.includes(t)?'&board=1':'');
  const [chosen,select]=useState(requested);
  const versions=(runs||[]).filter(r=>r.kind==='regular');
  const ticket=chooseVersion(versions,mode,chosen||mine.find(r=>r.kind==='regular')?.id);
  const verified=view==='Finance' && h && r && r.payVisible && handoffState(unit,period,h,r)==='received';
  const draft=useCheck(verified?[h.packageId,h.grossId,h.netId].join(':'):'',
    signal=>financeSnapshot(unit,period,h!,r!,signal));
  const partial=hr?.failed || readiness?.failed || handoff?.failed || approvals?.failed;
  const working=(view==='HR' && !hr) || (view==='Finance' && !readiness) || (view==='Finance' && !handoff) || (unit.finance && !approvals);
  const metrics=view==='BOD' && runs ? [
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
    {board.length>0 && <section className="po-panel" aria-label="Board requests">
      <div className="po-row"><h2>My approvals · {board.length}</h2>
        <span className="po-muted">Two different board members must sign each version.</span></div>
      {board.map(t=><div className="po-row po-item" key={t.id}>
        <div className="po-copy"><strong>{unit.name} · v{t.version}</strong>
          <p className="po-muted">{formatCutoff(t.from,t.to)} · {modeLabel(t.mode)}</p>
          <p>{t.step} of 6 complete · {t.step===4?'First board signature':'Final board signature'}</p>
        </div>
        <BoardAmount ticket={t}/>
        <span className="po-badge">Your review</span>
        <button type="button" className="po-go" onClick={()=>open(reviewPath(t))}>Review version →</button>
      </div>)}
      <p className="po-muted">Each approval is separate. You cannot approve your own pay.</p>
    </section>}
    {view==='Finance' && ticket?.step===6 && !ticket.returned &&
      <section className="po-panel po-row" aria-label="Finance reconciliation">
        <div><h2>Payments and payslips · v{ticket.version}</h2>
          <p className="po-muted">{modeLabel(ticket.mode)} · {ticket.stage}</p>
          <p>Check unmatched amounts, employee payslip visibility and the settlement receipt.</p>
        </div>
        <button className="po-go" type="button" onClick={()=>open('/payroll/payments?run='+encodeURIComponent(ticket.id)+'&closeout=1')}>
          Review reconciliation →</button>
      </section>}
    {runs && (ticket || chosen) && <>
      {(versions.length>1 || !ticket) && <label className="po-label">Revision history · Regular payroll
        <select value={ticket?.id||''} onChange={e=>select(e.target.value)}>
          {!ticket && <option disabled value="">Requested version unavailable</option>}
          {versions.map((v,i)=><option key={v.id} value={v.id}>v{v.version} · {modeLabel(v.mode)} · {v.stage} · submission {versions.length-i}</option>)}
        </select>
      </label>}
      {ticket ? <ApprovalTracker selection={s} ticket={ticket} open={board.includes(ticket)?()=>open(reviewPath(ticket)):open}/> :
        <p role="status">The requested payroll version is unavailable for this cutoff or your current access.</p>}
    </>}
    {hr?.value && <HrReadinessPanel unit={unit} period={period} open={open} result={hr.value}/> }
    {metrics.length>0 && <dl>{metrics.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {view==='Finance' && h && r && <FinanceInbox unit={unit} period={period} r={r} h={h} check={draft} open={open}/>}
    {runs && !chosen && !versions.length && <ApprovalTracker selection={s}/>}
    {runs && <section className="po-panel">
      <div className="po-row"><h2>{board.length ? 'Other submitted versions' : mine.length ? 'Waiting for you · '+mine.length : 'Submitted versions'}</h2>
        <button type="button" onClick={()=>open('/payroll/approvals')}>All approvals →</button>
      </div>
      {!rows.length && <p>No submitted versions are visible for this unit and cutoff.</p>}
      {board.length>0 && rows.length===board.length && <p className="po-muted">No other versions for this cutoff.</p>}
      {rows.filter(a=>!board.includes(a)).map(a=><div className="po-row po-item" key={a.id}>
        <div className="po-copy"><strong>{a.stage}</strong><p className="po-muted">{a.kind} · v{a.version} · {modeLabel(a.mode)}</p></div>
        {mine.includes(a) && <span className="po-badge">Your review</span>}
        <button type="button" className={mine.includes(a)?'po-go':''} onClick={()=>open(reviewPath(a))}>{mine.includes(a)?'Review version':'View version'} →</button>
      </div>)}
    </section>}
    <p className="po-muted">This overview is read-only. Approval, payment confirmation and payslip release are separate steps.</p>
  </>;
}
