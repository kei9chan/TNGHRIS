import React,{useEffect,useState} from 'react';
import type {Period,Unit} from './overviewModel';
import {formatCutoff,formatPayrollDate} from './payrollCycle';
import {modeLabel} from './workspace';
import {readPilotProgress} from './pilotProgressModel';
import './pilotProgress.css';

type Progress=Awaited<ReturnType<typeof readPilotProgress>>;
type Props={unit:Unit;period:Period;calendar:Period[];key?:string;showCutoff:(p:Period)=>void;
  compare:(p:Period)=>void;procedures:()=>void};
const monthName=(day:string)=>new Intl.DateTimeFormat('en-PH',{year:'numeric',month:'long',timeZone:'Asia/Manila'})
  .format(new Date(day+'T00:00:00Z'));

function Check({title,text,ok}:{title:string;text:string;ok:boolean}){
  return <div className="pp-check"><span aria-hidden="true" className={ok?'pp-ok':''}>{ok?'✓':'–'}</span>
    <div>{title}</div><strong>{text}</strong></div>;
}

export default function PilotProgress({unit,period,calendar,showCutoff,compare,procedures}:Props){
  const [state,set]=useState<Progress|'failed'>();
  // The parent keys this view by account, unit, period, role and refresh revision.
  useEffect(()=>{
    const c=new AbortController();
    const timer=setTimeout(()=>{c.abort();set('failed');},25000);
    void readPilotProgress(unit,period,calendar,c.signal)
      .then(p=>{if(!c.signal.aborted)set(p);})
      .catch(()=>{if(!c.signal.aborted)set('failed');})
      .finally(()=>clearTimeout(timer));
    return ()=>{c.abort();clearTimeout(timer);};
  },[unit,period,calendar]);
  if(!state)return <p role="status">Checking both cutoffs and their comparison records…</p>;
  if(state==='failed')return <p role="alert">Could not verify both cutoffs. Refresh to recheck your access and payroll calendar. No result is available.</p>;
  const {mode,cycles,accepted,linked,pair,missing,reviewed,proposal,next}=state;
  const proceduresReady=!missing.length;
  return <div className="pilot-progress">
    <section className="pp-hero" aria-label="Pilot progress">
      <div className="po-row"><strong>{unit.name} · {monthName(state.month)} pay dates</strong>
        <span>{modeLabel(mode)}</span></div>
      <h2>{accepted} of 2 test cutoffs accepted</h2>
      <div className="pp-steps" aria-hidden="true">{cycles.map(c=><i key={c.period.from} className={c.accepted?'pp-done':''}/>)}</div>
      <p>{next}</p>
    </section>
    <div className="pp-columns">{cycles.map(({period:p,run:r,status,accepted:ok},i)=>{
      const c=r?.comparison;
      const current=!!r&&r.current&&!r.returned&&r.matches;
      return <section className="po-panel" key={p.from} aria-label={'Test cutoff '+(i+1)}>
        <div className="po-row">
          <strong className="po-label">Cutoff {i+1}{r?' · v'+r.version:''}</strong>
          <span className={'po-badge '+(ok?'ok':'warn')}>{status}</span>
        </div>
        <h2>{formatCutoff(p.from,p.to)}</h2><p>Pay date · {formatPayrollDate(p.releaseDate)}</p>
        <Check title="Payroll approvals" text={!r?'No submission':r.step+' of 6'+(!current?' · recheck':'')} ok={current&&r?.step===6}/>
        <Check title="Comparison" text={c?c.lines.toLocaleString('en-PH')+' lines':'Not saved'} ok={current&&!!c?.ready}/>
        {c && <p className="pp-note">{c.differences} {c.differences===1?'difference':'differences'} · {c.unresolved} unexplained</p>}
        <Check title="HR acceptance" text={current&&c?.hr?'Accepted':'Pending'} ok={current&&!!c?.hr}/>
        <Check title="Finance acceptance" text={current&&c?.finance?'Accepted':'Pending'} ok={current&&!!c?.finance}/>
        <div className="po-actions">
          <button type="button" onClick={()=>showCutoff(p)}>View cutoff {i+1}</button>
          {r&&<button type="button" onClick={()=>compare(p)}>Compare &amp; Pilot →</button>}
        </div>
      </section>;
    })}</div>
    <section className="po-panel" aria-label="Handover checks">
      <h2>Handover checks</h2>
      <p>Both cutoffs must belong to the same contribution month. The second must use the first calculation.</p>
      <Check title="Calculation link" text={linked===null?'Awaiting both runs':!linked?'Wrong first run':pair?'Verified':'Linked · review pending'} ok={pair}/>
      <Check title="Procedures with active Finance owners" text={(8-missing.length)+' of 8'} ok={proceduresReady}/>
      <Check title="Handover evidence" text={!proposal?'No proposal':!proposal.current?'Review again':reviewed?'Verified':'Recheck cutoffs'} ok={reviewed}/>
      <Check title="Independent board decisions" text={reviewed?proposal!.votes+' of 2':'Awaiting evidence'} ok={reviewed&&proposal?.votes===2}/>
      {!!missing.length&&<details><summary>Missing procedures or owners · {missing.length}</summary>
        <ul>{missing.map(([key,name])=><li key={key}>{name}</li>)}</ul></details>}
      <div className="po-actions">
        <button type="button" onClick={procedures}>Payments &amp; Reports →</button>
        <button type="button" onClick={()=>compare(period)}>Review handover →</button>
      </div>
    </section>
    <p className="po-muted">Read-only check of the latest formal test versions. This never starts live processing, transfers money or releases payslips. Classic Payroll remains available.</p>
  </div>;
}
