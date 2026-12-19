import React,{useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {PAYROLL_ACCESS_CHANGED} from './access';
import {formatCutoff,formatPayrollDate} from './payrollCycle';
import {modeLabel} from './workspace';
import type {Approval} from './approvals';
import type {Person,Ticket} from './overviewModel';
import {boardTotal,readBoard,recheckBoard,type BoardData} from './boardRead';
import {percent,pesos,signed} from './boardModel';
import './boardReview.css';

const stamp=(s:string)=>new Intl.DateTimeFormat('en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'}).format(new Date(s));
const position=(step:number)=>step===4?'First board signature':'Final board signature';
const amount=(n?:number)=>n===undefined?'—':pesos(n);

export function BoardAmount({ticket}:{ticket:Ticket}){
  const identity=JSON.stringify(ticket);
  const [state,set]=useState<{key:string;value?:Awaited<ReturnType<typeof boardTotal>>}>();
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>{controller.abort();set({key:identity});},15000);
    void boardTotal(ticket,controller.signal).then(value=>{
      if(!controller.signal.aborted)set({key:identity,value});
    }).catch(()=>{if(!controller.signal.aborted)set({key:identity});}).finally(()=>clearTimeout(timer));
    return ()=>{controller.abort();clearTimeout(timer);};
  },[identity]);
  if(state?.key!==identity)return <span>Checking total…</span>;
  if(!state.value)return <span>Open the version to check its status</span>;
  return <span className="br-total"><strong>{pesos(state.value.net)} net</strong> · {state.value.count} employees</span>;
}

function Analysis({data,run}:{data:BoardData;run:Approval}){
  const {current,comparison,drivers,watch,delta,period}=data;
  const before=comparison?.previous;
  const pct=before && percent(current.net,before.net);
  const largest=Math.max(1,...drivers.map(d=>Math.abs(d.change)));
  const first=run.actions[4];
  return <>
    <div className="br-flex"><div><div className="br-kicker">{data.name} · Regular v{run.source.version}</div>
      <h2>{position(run.step)}</h2></div>
      <span className="br-status">Step {run.step+1} of 6 · {modeLabel(run.mode)}</span></div>
    <p>{formatCutoff(run.source.from,run.source.to)} · Pay date {formatPayrollDate(run.source.payDate)}</p>
    <div className="br-hero">
      <div><span>Net pay · {current.people.size} employees</span><strong>{pesos(current.net)}</strong>
      {delta!==null && <span className="br-delta">{signed(delta)}{pct?'  /  '+pct:''} vs previous</span>}</div>
      <div><span>Previous net</span><strong>{amount(before?.net)}</strong></div>
      <div><span>Gross pay</span><strong>{pesos(current.gross)}</strong></div>
      <div><span>Deductions</span><strong>{pesos(current.deductions)}</strong></div>
    </div>
    <div className="br-pair">
      <div><h3>Why net pay changed</h3>
        {period && <p className="br-muted">{formatCutoff(period.from,period.to)}{comparison && ' · v'+comparison.version+' · '+before?.people.size+' employees'}</p>}
        {!comparison ? <p className="br-note">{data.message} No change is calculated.</p> :
          <>{drivers.map(d=><div className="br-driver" key={d.label}>
            <span>{d.label}</span><b>{signed(d.change)}</b>
            <div><i className={d.change<0?'less':''} style={{width:Math.abs(d.change)/largest*100+'%'}}/></div>
          </div>)}
          {!drivers.length && <p>No changes by category.</p>}
          <div className="br-flex br-sum"><strong>Net change</strong><strong>{signed(delta!)}</strong></div>
          <p className="br-muted">Each amount shows its effect on net pay. Other gross pay includes any difference between gross lines and saved totals.</p></>}
      </div>
      <div><h3>Items to review · {watch.length}</h3>
        <p className="br-muted">{comparison?'Roster differences, net changes of at least 20%, zero or negative pay and deferred deductions.':'Only zero or negative pay and deferred deductions can be checked without a comparison.'}</p>
        {!watch.length && <p className="br-note">No items met these checks.</p>}
        <div className="br-scroll">{watch.map((row,i)=><div className="br-item" key={i}>
          <strong>{row.name}</strong><p>{row.reason}</p>
          <small>{comparison?'Previous '+amount(row.before)+' · ':''}Current {amount(row.after)}</small>
        </div>)}</div>
        <p className="br-muted">Review prompts only. These checks do not change pay or eligibility.</p>
      </div>
    </div>
    <details><summary>Employee breakdown · {current.people.size}</summary>
      <div className="br-scroll"><table><thead><tr>{['Employee','Gross','Deductions','Net','Previous net'].map(label=><th key={label}>{label}</th>)}</tr></thead>
        <tbody>{Array.from(current.people,([id,row])=><tr key={id}><td>{row.name}</td><td>{pesos(row.gross)}</td>
          <td>{pesos(row.deductions)}</td><td>{pesos(row.net)}</td><td>{amount(before?.people.get(id)?.net)}</td></tr>)}</tbody></table></div>
    </details>
    <div className="br-prior">{first?'First signature · '+first.actor+' · '+stamp(first.at)+' Manila · v'+run.source.version:
      'HR and Finance have approved this version. A different board member must provide the final signature.'}</div>
  </>;
}

type Props={key?:string;user:Person;run:Approval;busy:boolean;decide:(type:'approve'|'return',note:string)=>Promise<void>};
export default function BoardReview({user,run,busy,decide}:Props){
  const [data,setData]=useState<BoardData|null>();
  const [intent,setIntent]=useState<'approve'|'return'>();
  const [note,setNote]=useState('');
  const [checking,setChecking]=useState(false);
  const [revision,reload]=useState(0);
  const [changed,setChanged]=useState(false);
  const guard=useRef<AbortController|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>{controller.abort();setData(null);},22000);
    const refresh=()=>{
      if(guard.current)return;
      controller.abort();setData(undefined);setIntent(undefined);reload(r=>r+1);
    };
    const revoke=()=>{
      guard.current?.abort();guard.current=null;setChecking(false);setNote('');refresh();
    };
    window.addEventListener('focus',refresh);
    window.addEventListener(PAYROLL_ACCESS_CHANGED,revoke);
    void readBoard(user,run,controller.signal).then(result=>{
      if(!controller.signal.aborted)setData(result);
    }).catch(()=>{if(!controller.signal.aborted)setData(null);}).finally(()=>clearTimeout(timer));
    return ()=>{clearTimeout(timer);controller.abort();guard.current?.abort();
      window.removeEventListener('focus',refresh);window.removeEventListener(PAYROLL_ACCESS_CHANGED,revoke);};
  },[revision]);
  async function confirm(){
    if(!intent || !data || busy || guard.current || (intent==='return' && note.trim().length<3))return;
    const c=new AbortController();
    guard.current=c;setChecking(true);
    const timeout=setTimeout(()=>{c.abort();setChecking(false);setChanged(true);},18000);
    try{
      await recheckBoard(user,run,c.signal);
      if(c.signal.aborted)return;
      clearTimeout(timeout);
      setIntent(undefined);
      await decide(intent,note.trim());
    }catch{
      if(!c.signal.aborted)setChanged(true);
    }finally{
      clearTimeout(timeout);
      if(guard.current===c){guard.current=null;setChecking(false);}
    }
  }
  const classic='/payroll/approvals?run='+encodeURIComponent(run.id);
  if(changed || data===null)return <section className="br-panel"><p role="alert">
    {changed?'Could not confirm this version and your access. No decision was sent.':'Board review unavailable. Check the saved version and your access.'}</p>
    <Link to={classic}>Open the existing approval screen →</Link></section>;
  if(!data)return <p role="status">Checking the saved payroll and previous cutoff…</p>;
  const locked=busy||checking;
  return <section className="br-panel" aria-label="Board decision">
    <Analysis data={data} run={run}/>
    <div className="br-decision">
      <strong>{run.mode==='shadow'?'Test payroll · Payment and payslip release are disabled.':'Approval does not send money or release payslips.'}</strong>
      {intent && <div className="br-confirm">
        <p>{intent==='approve'?'Approve':'Return'} {data.name} · {formatCutoff(run.source.from,run.source.to)} · v{run.source.version} · {pesos(data.current.net)} net</p>
        <label>{intent==='return'?'Reason for Finance · at least 3 characters':'Comment (optional)'}
          <textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)} disabled={locked}/></label>
      </div>}
      <div className="br-actions">{intent ? <>
        <button type="button" disabled={locked} onClick={()=>{setNote('');setIntent(undefined);}}>Cancel</button>
        <button type="button" className="br-go" disabled={locked || (intent==='return' && note.trim().length<3)} onClick={()=>void confirm()}>
          {locked?'Checking decision…':intent==='return'?'Confirm return of v'+run.source.version:'Confirm approval of v'+run.source.version}</button></> :
        <><button type="button" disabled={locked} onClick={()=>setIntent('return')}>Return with reason</button>
          <button type="button" className="br-go" disabled={locked} onClick={()=>setIntent('approve')}>Approve v{run.source.version}</button></>}
      </div>
    </div>
  </section>;
}
