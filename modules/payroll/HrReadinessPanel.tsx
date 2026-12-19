import React,{useState} from 'react';
import {usePermissions} from '../../hooks/usePermissions';
import {Permission} from '../../types';
import type {Period,Unit} from './overviewModel';
import {checks,destination,type buildChecklist,type Task,type Target} from './hrReadiness';
import {formatPayrollDate} from './payrollCycle';

type Props={unit:Unit;period:Period;open:(url:string,state?:Target['state'])=>void};
const review='/payroll/attendance-readiness';

function Issue({item,unit,period,open}:Props&{key?:string;item:Task}){
  const [date,select]=useState(item.dates[0]);
  const {can}=usePermissions();
  const allowed=item.category==='profile'?can('Employees',Permission.View):
    item.category==='loans'?can('Loans',Permission.View):
    item.category==='schedule'?can('Timekeeping',Permission.View):true;
  const target=destination(item,date,unit,period);
  return <article className="po-row po-item hr-issue">
    <div className="po-copy"><div className="po-actions">
      <strong>{item.name}</strong>
      <span className={'po-badge '+(item.blocking?'warn':'')}>{item.blocking?'Blocks attendance':'Follow-up'}</span>
    </div>
    <p>{item.reason}</p><span className="po-muted">{checks[item.category]} · {item.owner}</span></div>
    {item.dates.length>1?<label>{item.dates.length} affected dates
      <select aria-label={'Affected date for '+item.name} value={date} onChange={e=>select(e.target.value)}>
        {item.dates.map(d=><option key={d}>{d}</option>)}
      </select></label>:<span className="po-muted">{date}</span>}
    {allowed?<button type="button" onClick={()=>open(target.path,target.state)}>{item.action} →</button>:<span className="po-muted">Contact {item.owner}</span>}
  </article>;
}

export default function HrReadinessPanel({unit,period,open,result}:Props&{result:ReturnType<typeof buildChecklist>}){
  const {r,list,tasks,affected,finalizer,sent}=result;
  const [filter,setFilter]=useState('');
  const [query,setQuery]=useState('');
  const [limit,more]=useState(6);
  const grouped=list.filter(c=>!c.clear), complete=list.filter(c=>c.clear);
  const active=list.find(c=>c.category===filter);
  const visible=tasks.filter(t=>(!filter||t.category===filter)&&
    [t.name,t.reason,t.owner,...t.dates].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const empty=!r.totalDays;
  const title=empty?'No attendance days':r.blockedDays?'Attendance needs attention':
    sent?'Sent to Finance':'Ready for attendance review';
  const next=empty?'Check the roster and the selected cutoff.':r.blockedDays?
    r.blockedDays+' blocked employee-days. Resolve the attendance issues before handoff.':
    sent?'The current attendance version is on file. Payroll approval is separate.':
    finalizer?'Review the full cutoff before confirming submission in Attendance Readiness.':'An authorized HR finalizer handles submission.';
  const filterBy=(value:string)=>{setFilter(value);more(6);};
  return <>
    <section className={'po-panel hr-summary '+(r.blockedDays||empty?'warn':sent?'ok':'')}>
      <div className="po-row">
        <div className="po-copy"><h2>{title}</h2><p>{next}</p></div>
        <button type="button" className="po-go" onClick={()=>open(review)}>
          {!sent&&!empty&&!r.blockedDays&&finalizer?'Review before sending to Finance':'Review attendance'} →</button>
      </div>
      <dl>
        <div><dt>Schedules published</dt><dd>{r.publishedDays} / {r.totalDays}</dd></div>
        <div><dt>Attendance days clear</dt><dd>{r.totalDays-r.blockedDays} / {r.totalDays}</dd></div>
        <div><dt>Approved base pay</dt><dd>{r.payVisible?r.reviewedPayEmployees+' / '+r.employees:'Restricted'}</dd></div>
      </dl>
    </section>
    <section className="po-panel">
      <div className="po-row"><h2>{affected?affected+' of '+r.employees+' employees need review':'HR checklist'}</h2>
        <span className="po-muted">{complete.length} of {list.length} checks clear</span>
      </div>
      <p>Only rows marked “Blocks attendance” hold the handoff. Follow-ups help prepare for Finance.</p>
      <div className="hr-filters">
        {grouped.map(c=><button key={c.category} type="button" aria-pressed={c.category===filter}
          onClick={()=>filterBy(c.category===filter?'':c.category)}>
          {c.label} <span>{c.detail}</span></button>)}
      </div>
      {complete.length>0&&<details className="hr-complete"><summary>{complete.length} completed checks</summary>
        {complete.map(c=><div key={c.category} className="po-row"><strong>{c.label}</strong><span>{c.detail}</span></div>)}
        <p>Checks cover employees in this attendance snapshot, applicable approved packages and scheduled deductions for {formatPayrollDate(period.releaseDate)}. Finance verifies the final payroll inputs.</p>
      </details>}
      {(!!tasks.length||active)&&<div className="po-row hr-find">
        <input type="search" placeholder="Find employee, issue or date" aria-label="Find employee, issue or date"
          value={query} onChange={e=>{setQuery(e.target.value);more(6);}}/>
        <span>{visible.length} {visible.length===1?'issue':'issues'}</span>
        {(filter||query)&&<button type="button" onClick={()=>{filterBy('');setQuery('');}}>Show all</button>}
      </div>}
      {active?.restricted?<p role="status">Ask an authorized reviewer to check {active.label.toLowerCase()} for this cutoff.</p>:
        active&&!active.count?<div className="po-row po-item"><p>{active.detail}</p>
          {!empty&&<button type="button" onClick={()=>open(active.category==='schedule'?review:'/payroll/pay-packages')}>Review source →</button>}
        </div>:!!tasks.length&&!visible.length&&<p role="status">No issues match this filter.</p>}
      {visible.slice(0,limit).map(t=><Issue key={JSON.stringify([t.id,t.category,t.reason,t.record,t.issue])}
        item={t} unit={unit} period={period} open={open}/>)}
      {visible.length>limit&&<button type="button" className="hr-more" onClick={()=>more(n=>n+10)}>Show more · {visible.length-limit} left</button>}
    </section>
  </>;
}
