import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Evaluation } from '../../types';
import { supabase } from '../../services/supabaseClient';
import { evaluationDeadlineDay } from '../../utils/evaluationDeadline';
import { buildReviews, formatScore, matchesMetric, reviewBadge } from './reviewMonitorModel';
import type { Assignment, Cohort, Metric, Person, Review, Submission, Timeline } from './reviewMonitorModel';

const tiles: {id:Metric; label:string; caption:string; icon:string}[] = [
    {id:'all',label:'All evaluations',caption:'Scheduled employee reviews',icon:'≡'},
    {id:'overdue',label:'Overdue',caption:'Past deadline',icon:'!'},
    {id:'soon',label:'Due in 7 days',caption:'Includes today',icon:'◷'},
    {id:'month',label:'Completed this month',caption:'Completed in Manila time',icon:'✓'},
];
const cohorts:Cohort[]=['Probationary','Regular','Other'];
const prettyDay=(d:string)=>new Date(d+'T12:00:00Z').toLocaleDateString('en-PH',{month:'short',day:'numeric',timeZone:'UTC'});
const firstDue=(a:Review,b:Review)=>(a.due||'9999').localeCompare(b.due||'9999')||a.evaluation.name.localeCompare(b.evaluation.name);

async function batches<T>(ids:string[],read:(ids:string[],offset:number)=>PromiseLike<{data:any[]|null;error:any}>) {
    const result:T[]=[];
    for(let start=0;start<ids.length;start+=80){
        const group=ids.slice(start,start+80);
        for(let offset=0;;offset+=500){
            const {data,error}=await read(group,offset);
            if(error)throw error;
            result.push(...(data||[]));
            if(!data||data.length<500)break;
        }
    }
    return result;
}
async function loadMonitor(evaluations:Evaluation[],assignments:Assignment[],viewer:string){
    const visible=evaluations.filter(e=>!e.targetEmployeeIds.includes(viewer)||e.status==='Completed'&&e.isEmployeeVisible);
    const own=visible.filter(e=>e.targetEmployeeIds.includes(viewer)).map(e=>e.id);
    const other=visible.filter(e=>!e.targetEmployeeIds.includes(viewer)).map(e=>e.id);
    const readScores=(ids:string[],personal:boolean)=>batches<Submission>(ids,(group,offset)=>{
        let query=supabase.from('evaluation_submissions').select('evaluation_id,subject_employee_id,rater_id,submitted_at,scores').in('evaluation_id',group);
        if(personal)query=query.eq('subject_employee_id',viewer);
        return query.order('id').range(offset,offset+499);
    });
    const [theirs,mine,periods]=await Promise.all([readScores(other,false),readScores(own,true),
        batches<Timeline>([...new Set(visible.map(e=>e.timelineId).filter(Boolean))],(group,n)=>supabase.from('evaluation_timelines')
            .select('id,name,type,rollout_date').in('id',group).order('id').range(n,n+499))]);
    const scores=[...theirs,...mine];
    const peopleIds=new Set([...visible.flatMap(e=>own.includes(e.id)?[viewer]:e.targetEmployeeIds),...scores.map(s=>s.rater_id)]);
    const profiles=await batches<Person>([...peopleIds],(group,n)=>supabase.from('hris_users')
        .select('id,full_name,department,employment_status,business_unit_id,department_id').in('id',group).order('id').range(n,n+499));
    return buildReviews(visible,assignments,profiles,periods,scores,viewer);
}
type Props={
    controls?:React.ReactNode;
    evaluations:Evaluation[];assignments:Assignment[];viewer:string;
    onCompliance:(e:Evaluation)=>void;onExtend?:(e:Evaluation)=>void;
    canPerform:(id:string)=>boolean;
    removalControl?:(review:Review)=>React.ReactNode;
};
export default function ReviewMonitor({controls,evaluations,assignments,viewer,onCompliance,onExtend,canPerform,removalControl}:Props){
    const [data,setData]=useState<Review[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[retry,setRetry]=useState(0);
    const [chosen,setChosen]=useState<Cohort|null>(null),[metric,setMetric]=useState<Metric>('all');
    const [search,setSearch]=useState(''),[dept,setDept]=useState(''),[step,setStep]=useState('');
    const [expanded,setExpanded]=useState<{employee:string;period?:string}|null>(null);
    const [offset,setOffset]=useState<number|null>(null);
    const today=evaluationDeadlineDay(new Date());
    useEffect(()=>{
        let current=true;setLoading(true);setError('');setData([]);setExpanded(null);
        loadMonitor(evaluations,assignments,viewer).then(rows=>{if(current)setData(rows);})
            .catch(e=>{if(current)setError(e.message||'Unable to load review schedules.');})
            .finally(()=>{if(current)setLoading(false);});
        return ()=>{current=false;};
    },[evaluations,assignments,viewer,retry]);
    const active=chosen||cohorts.find(c=>data.some(r=>r.cohort===c))||'Probationary';
    const cohortRows=useMemo(()=>data.filter(r=>r.cohort===active),[data,active]);
    const departments=[...new Set(cohortRows.map(r=>r.department))].sort();
    const steps=[...new Set(cohortRows.map(r=>r.step))].sort();
    const departmentFilter=departments.includes(dept)?dept:'';
    const stepFilter=steps.includes(step)?step:'';
    const query=search.trim().toLowerCase();
    const base=cohortRows.filter(r=>(!departmentFilter||r.department===departmentFilter)&&(!stepFilter||r.step===stepFilter)&&
        (!query||[r.name,r.evaluation.name].some(s=>s.toLowerCase().includes(query))));
    const schedule=new Map<string,Review[]>();
    for(const r of cohortRows){const group=schedule.get(r.employeeId)||[];group.push(r);schedule.set(r.employeeId,group);}
    const matches=base.filter(r=>matchesMetric(r,metric,today));
    const grouped=new Map<string,Review[]>();
    for(const r of matches){const group=grouped.get(r.employeeId)||[];group.push(r);grouped.set(r.employeeId,group);}
    const periods=[...new Map(base.map(r=>[r.period.id,r.period])).values()].sort((a,b)=>a.day.localeCompare(b.day)||a.label.localeCompare(b.label));
    const earliest=matches.filter(r=>!r.done).sort(firstDue)[0];
    const maxOffset=Math.max(0,periods.length-5);
    const start=Math.max(0,Math.min(maxOffset,offset??(earliest?periods.findIndex(p=>p.id===earliest.period.id):maxOffset)));
    const shown=periods.slice(start,start+5);
    const pick=(employee:string,period?:string)=>setExpanded(prev=>prev?.employee===employee&&prev.period===period?null:{employee,period});
    if(error)return <div className="ev-feedback" role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>Retry</button></div>;
    return <div className="ev-monitor" aria-busy={loading}>
        <div className="ev-tiles" aria-label="Evaluation summaries">{tiles.map(t=><button key={t.id} type="button" className={'ev-tile ev-'+t.id}
            aria-pressed={metric===t.id} onClick={()=>{setMetric(t.id);setExpanded(null);setOffset(null);}}>
            <span aria-hidden="true" className="ev-icon">{t.icon}</span><span className="ev-label">{t.label}</span>
            <strong>{loading?'…':base.filter(r=>matchesMetric(r,t.id,today)).length}</strong><small>{t.caption}</small>
        </button>)}</div>
        {controls}
        <section className="ev-panel" aria-label="Employee evaluation schedule">
            <div className="ev-toolbar"><div className="ev-tabs" aria-label="Employment status">{cohorts.filter(c=>c!=='Other'||data.some(r=>r.cohort===c)).map(c=><button type="button" key={c}
                aria-pressed={active===c} onClick={()=>{setChosen(c);setDept('');setStep('');setOffset(null);setExpanded(null);}}>{c}</button>)}</div>
                <small>As of {new Date(today+'T12:00:00Z').toLocaleDateString('en-PH',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})}</small></div>
            <div className="ev-filters"><input aria-label="Search employees or evaluations" placeholder="Search employee or evaluation" type="search" value={search} onChange={e=>setSearch(e.target.value)}/>
                <select aria-label="Department" value={departmentFilter} onChange={e=>setDept(e.target.value)}><option value="">All departments</option>{departments.map(d=><option key={d}>{d}</option>)}</select>
                <select aria-label="Pending step" value={stepFilter} onChange={e=>setStep(e.target.value)}><option value="">All steps</option>{steps.map(s=><option key={s}>{s}</option>)}</select>
                {periods.length>5&&<div className="ev-period-nav"><button disabled={!start} aria-label="Earlier periods" onClick={()=>setOffset(start-1)}>‹</button><small>Periods {start+1}–{start+shown.length} of {periods.length}</small><button disabled={start>=maxOffset} aria-label="Later periods" onClick={()=>setOffset(start+1)}>›</button></div>}</div>
            {loading?<p className="ev-empty" role="status">Loading employee schedules…</p>:!grouped.size?<p className="ev-empty">No evaluations match this view.</p>:
            <div className="ev-scroll" tabIndex={0} aria-label="Employee review table"><table className="ev-table"><thead><tr><th scope="col">Employee</th>{shown.map(p=><th scope="col" key={p.id}>{p.label}</th>)}
                <th scope="col">Progress</th><th scope="col">Average</th><th scope="col">Needs attention</th></tr></thead><tbody>
            {[...grouped.entries()].sort((a,b)=>a[1][0].name.localeCompare(b[1][0].name)).map(([id,match])=>{
                const full=schedule.get(id)!;
                const finished=full.filter(r=>r.done),scores=finished.flatMap(r=>r.score===null?[]:[r.score]);
                const next=match.filter(r=>!r.done).sort(firstDue)[0],person=match[0];
                const open=expanded?.employee===id;
                const details=open?(expanded.period?full.filter(r=>r.period.id===expanded.period):full).slice().sort(firstDue):[];
                return <React.Fragment key={id}><tr><th scope="row"><button className="ev-person" onClick={()=>pick(id)} aria-expanded={open&&!expanded?.period}>
                    <span className="ev-avatar" aria-hidden="true">{person.name.split(/[ ,]+/).filter(Boolean).filter((_,i,a)=>i===0||i===a.length-1).map(v=>v[0]).join('')}</span>
                    <span>{person.name}<small>{person.department}</small></span></button></th>
                    {shown.map(p=>{const reviews=full.filter(r=>r.period.id===p.id).sort((a,b)=>Number(a.done)-Number(b.done)||firstDue(a,b));const r=reviews[0];
                        if(!r)return <td key={p.id}><span aria-label="No scheduled evaluation">—</span></td>;
                        const tone=r.done?'done':matchesMetric(r,'overdue',today)?'late':matchesMetric(r,'soon',today)?'soon':'pending';
                        return <td key={p.id}><button className={'ev-pill ev-pill-'+tone} onClick={()=>pick(id,p.id)} aria-expanded={open&&expanded?.period===p.id}
                            aria-label={person.name+', '+p.label+', '+reviewBadge(r,today)+', '+reviews.length+' review(s)'}>{r.done?'✓ ':''}{reviewBadge(r,today)}{reviews.length>1?' +'+(reviews.length-1):''}</button></td>;})}
                    <td><b>{finished.length}/{full.length}</b><progress aria-label={'Completed reviews for '+person.name} max={full.length} value={finished.length}/></td>
                    <td>{scores.length?<><b>{formatScore(scores.reduce((a,b)=>a+b,0)/scores.length)}</b><small>{finished.length===full.length?'Final':'Running'}</small></>:'—'}</td>
                    <td>{next?<button className="ev-attention" onClick={()=>pick(id,next.period.id)}><b>{next.period.label}{next.due?' · '+prettyDay(next.due):''}</b><small>{next.step}</small></button>:finished.length===full.length?'All complete':'See schedule'}</td></tr>
                    {open&&<tr><td colSpan={shown.length+4} className="ev-details"><div className="ev-detail-head"><b>{person.name} · Review details</b><button onClick={()=>setExpanded(null)}>Close</button></div>
                    {details.map(r=><div className="ev-detail" key={r.evaluation.id}><span><b>{r.evaluation.name}</b><small>{r.step}{r.due?' · Due '+prettyDay(r.due):''}</small></span>
                        <div>{canPerform(r.evaluation.id)&&!r.done&&<Link to={'/evaluation/perform/'+r.evaluation.id}>Evaluate</Link>}
                        <Link to={'/evaluation/report/'+r.evaluation.id}>View evaluation</Link>
                        {r.evaluation.status==='InProgress'&&r.evaluation.evaluators.length>0&&<button onClick={()=>onCompliance(r.evaluation)}>Compliance report</button>}
                        {onExtend&&r.evaluation.status==='InProgress'&&r.evaluation.dueDate&&<button onClick={()=>onExtend(r.evaluation)}>Extend deadline</button>}
                        {removalControl?.(r)}</div></div>)}</td></tr>}</React.Fragment>;
            })}</tbody></table></div>}
            {!loading&&<footer>{grouped.size} {grouped.size===1?'employee':'employees'}<span>Select a period to view details</span></footer>}
        </section>
    </div>;
}
