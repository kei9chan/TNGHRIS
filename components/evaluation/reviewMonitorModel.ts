import type { Evaluation } from '../../types';
import { evaluationDeadlineDay } from '../../utils/evaluationDeadline';

export type Metric = 'all' | 'overdue' | 'soon' | 'month';
export type Cohort = 'Probationary' | 'Regular' | 'Other';
export interface Assignment {
    evaluationId: string; employeeId: string; evaluatorUserIds: string[];
    status: string; completedAt?: string; dueDate?: string;
}
export interface Person {
    id: string; full_name: string; department: string; employment_status: string;
    business_unit_id: string; department_id: string;
}
export interface Submission {
    evaluation_id: string; subject_employee_id: string; rater_id: string; submitted_at: string;
    scores: { score?: number }[];
}
export interface Timeline { id: string; name: string; type: string; rollout_date: string }
export interface Period { id: string; label: string; day: string }
export interface Review {
    evaluation: Evaluation; employeeId: string; name: string; department: string; cohort: Cohort;
    period: Period; due: string; done: boolean; completed: string; step: string; score: number | null;
}
export const cutoffDay = (day: string, days: number) =>
    new Date(Date.parse(day+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
export function matchesMetric(r: Review, metric: Metric, today: string) {
    switch(metric){
        case 'overdue': return !r.done && !!r.due && r.due < today;
        case 'soon': return !r.done && r.due >= today && r.due <= cutoffDay(today,6);
        case 'month': return r.done && !!r.completed && r.completed.slice(0,7)===today.slice(0,7) && r.completed<=today;
        default: return true;
    }
}
function scorePercent(evaluation:Evaluation, employeeId:string, submissions:Submission[], people:Map<string,Person>) {
    const totals=new Map<string,{sum:number;count:number;weight:number}>();
    for(const s of submissions){
        const ratings=(s.scores||[]).flatMap(v=>typeof v.score==='number'?[v.score]:[]);
        if(!ratings.length)continue;
        const person=people.get(s.rater_id);
        const config=evaluation.evaluators.find(c=>c.type==='INDIVIDUAL'&&c.userId===s.rater_id)
            || evaluation.evaluators.find(c=>c.type==='GROUP' && c.groupFilter && person && !(c.excludeSubject&&s.rater_id===employeeId)
                && (!c.groupFilter.businessUnitId||person.business_unit_id===c.groupFilter.businessUnitId)
                && (!c.groupFilter.departmentId||person.department_id===c.groupFilter.departmentId));
        if(!config||!config.weight)continue;
        const bucket=totals.get(config.id)||{sum:0,count:0,weight:config.weight};
        bucket.sum+=ratings.reduce((a,b)=>a+b,0)/ratings.length;
        bucket.count++;totals.set(config.id,bucket);
    }
    const values=[...totals.values()], weight=values.reduce((n,b)=>n+b.weight,0);
    return weight?20*values.reduce((n,b)=>n+b.weight*b.sum/b.count,0)/weight:null;
}
export function buildReviews(evaluations:Evaluation[], assignments:Assignment[], profiles:Person[], periods:Timeline[], submissions:Submission[], viewer:string):Review[]{
    const people=new Map(profiles.map(p=>[p.id,p])), timelines=new Map(periods.map(t=>[t.id,t]));
    const byPair=new Map(assignments.map(a=>[a.evaluationId+':'+a.employeeId,a]));
    const ratings=new Map<string,Submission[]>();
    for(const s of submissions){const key=s.evaluation_id+':'+s.subject_employee_id;const group=ratings.get(key)||[];group.push(s);ratings.set(key,group);}
    const rows:Review[]=[];
    for(const evaluation of evaluations){
        const self=evaluation.targetEmployeeIds.includes(viewer);
        const timeline=timelines.get(evaluation.timelineId);
        const started=timeline?.rollout_date || evaluationDeadlineDay(evaluation.createdAt);
        const period={id:timeline?.id||evaluation.id,day:started,label:timeline?.type==='Monthly'
            ? new Date(started+'T12:00:00Z').toLocaleDateString('en-PH',{month:'short',year:'numeric',timeZone:'UTC'})
            : timeline?.name||evaluation.name};
        for(const employeeId of new Set(evaluation.targetEmployeeIds)){
            if(self&&(employeeId!==viewer||evaluation.status!=='Completed'||!evaluation.isEmployeeVisible))continue;
            const key=evaluation.id+':'+employeeId, assignment=byPair.get(key), person=people.get(employeeId);
            if(assignment?.status==='Cancelled')continue;
            const replies=ratings.get(key)||[];
            const submitted=new Set(replies.map(s=>s.rater_id));
            const required=assignment?.evaluatorUserIds||[];
            const missing=required.filter(id=>!submitted.has(id));
            const done=assignment?.status==='Completed'||(!assignment&&evaluation.status==='Completed')||(required.length>0&&!missing.length);
            const stamp=assignment?.completedAt||(done?replies.map(s=>s.submitted_at).filter(Boolean).sort().at(-1):undefined);
            const cohort=person?.employment_status;
            const step=done?'Complete':missing.includes(employeeId)&&missing.length===1?'Waiting on employee':
                missing.includes(employeeId)?'Employee and evaluator pending':missing.length?'Waiting on evaluator':
                !evaluation.evaluators.length?'Assign evaluator':'Submission pending';
            rows.push({evaluation,employeeId,name:person?.full_name||'Employee profile unavailable',department:person?.department||'Unspecified',
                cohort:cohort==='Regular'||cohort==='Probationary'?cohort:'Other',period,done,
                due:assignment?.dueDate?.slice(0,10)||(evaluation.dueDate?evaluationDeadlineDay(evaluation.dueDate):''),
                completed:stamp?evaluationDeadlineDay(new Date(stamp)):'',step,score:scorePercent(evaluation,employeeId,replies,people)});
        }
    }
    return rows;
}
export function reviewBadge(r:Review,today:string){
    if(r.done)return r.score===null?'Complete':formatScore(r.score);
    if(matchesMetric(r,'overdue',today))return 'Overdue';
    if(matchesMetric(r,'soon',today))return 'Due soon';
    return r.due?'Upcoming':'Pending';
}
export function formatScore(value:number){return Number(value.toFixed(1))+'%';}
