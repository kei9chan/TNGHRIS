import {PAYROLL_OVERVIEW_UNITS} from '../../constants';
import {supabase} from '../../services/supabaseClient';
import type {Period,Unit} from './overviewModel';
import {validCutoff} from './workspace';
import {processCodes} from './payments';

type Comparison={lines:number;differences:number;unresolved:number;ready:boolean;hr:boolean;finance:boolean};
type Run={version:number;step:number;current:boolean;returned:boolean;matches:boolean;comparison:Comparison|null};
type Cycle=Period&{run:Run|null};
type Snapshot={scope:string;mode:string;month:string;today:string;periods:Cycle[];linked:boolean|null;
  procedures:string[];proposal:{current:boolean;votes:number}|null};
const bool=(b:unknown)=>typeof b==='boolean';
const count=(n:number)=>Number.isSafeInteger(n)&&n>=0;
const validDate=(d:string)=>typeof d==='string'&&validCutoff(d,d);
const reject=():never=>{throw Error('Pilot checks unavailable');};
export const pilotEligible=(unit:Unit)=>unit.pilot===true && unit.canView===true && unit.finance?.canView===true &&
  unit.finance.id===unit.id && unit.name==='Gootopia - SM MOA' && PAYROLL_OVERVIEW_UNITS.includes(unit.name);

function validateRun(run:Run|null){
  if(run===null)return;
  if(!run || !count(run.version)||run.version===0 || !count(run.step)||run.step>6 ||
    ![run.current,run.returned,run.matches].every(bool))reject();
  const c=run.comparison;
  if(c===null)return;
  if(!c || ![c.ready,c.hr,c.finance].every(bool)||![c.lines,c.differences,c.unresolved].every(count)||
    !c.lines || c.unresolved>c.differences || c.differences>c.lines ||
    (c.ready && (run.step!==6 || run.returned || !run.current || c.unresolved>0)) ||
    (!c.ready && (c.hr||c.finance)))reject();
}
const stageOwners=['HR validation','HR endorsement','HR Manager','Finance authorization','First BOD approval','Second BOD approval'];
function describe(p:Cycle,today:string){
  const r=p.run, c=r?.comparison;
  if(p.to>today)return 'Cutoff still open';
  if(!r)return 'No test payroll submitted';
  if(r.returned)return 'Returned to Finance';
  if(!r.current)return 'Inputs changed';
  if(!r.matches)return 'Check pay date and cutoff';
  if(r.step!==6)return 'Waiting for '+stageOwners[r.step];
  if(!c)return 'Compare the full cutoff';
  if(c.unresolved)return 'Explain remaining differences';
  if(!c.ready)return 'Recheck comparison';
  if(!c.hr&&!c.finance)return 'HR and Finance review';
  if(!c.hr)return 'Waiting for HR acceptance';
  if(!c.finance)return 'Waiting for Finance acceptance';
  return 'Accepted';
}

export function pilotSummary(unit:Unit,selected:Period,calendar:Period[],data:Snapshot){
  const month=selected.releaseDate.slice(0,7)+'-01';
  if(!pilotEligible(unit)||!data || data.scope!==unit.id || data.month!==month || !validDate(data.today) ||
    !['off','shadow','live'].includes(data.mode) || data.mode!==unit.finance?.mode ||
    !Array.isArray(data.periods) || data.periods.length!==2 || !Array.isArray(data.procedures) ||
    data.procedures.some(code=>!processCodes.some(([key])=>key===code)) ||
    new Set(data.procedures).size!==data.procedures.length ||
    (data.proposal!==null && (!data.proposal||!bool(data.proposal.current)||!count(data.proposal.votes)||data.proposal.votes>2)))reject();
  const same=(p:Period,q:Period)=>p.from===q.from && p.to===q.to && p.releaseDate===q.releaseDate;
  const expected=calendar.filter(p=>p.releaseDate.slice(0,7)===month.slice(0,7)).sort((p,q)=>p.releaseDate.localeCompare(q.releaseDate));
  if(expected.length!==2||!expected.some(p=>same(p,selected)))reject();
  const cycles=data.periods.map((p,i)=>{
    if(!p||!validCutoff(p.from,p.to)||!validDate(p.releaseDate)||p.releaseDate<p.to||!same(p,expected[i]))reject();
    validateRun(p.run);
    const status=describe(p,data.today);
    return {period:expected[i],status,accepted:status==='Accepted',run:p.run};
  });
  const [a,b]=data.periods;
  if(Date.parse(b.from)-Date.parse(a.to)!==86400000 || a.releaseDate>=b.releaseDate ||
    (a.run && b.run ? !bool(data.linked) : data.linked!==null))reject();
  const accepted=cycles.filter(c=>c.accepted).length;
  const pair=accepted===2 && data.linked===true;
  const missing=processCodes.filter(([code])=>!data.procedures.includes(code));
  const proposal=data.proposal;
  const reviewed=pair && !missing.length && proposal?.current===true;
  const next= data.mode==='off'?'Processing is off. Review setup with the payroll access manager before running a test.':
    data.mode==='live'?'This unit is live. Check the first live payroll in Compare & Pilot. These cards cover test records only.':
    data.linked===false?'Finance should verify which first calculation the second cutoff used. These two runs do not link.':
    accepted<2?('Cutoff '+(cycles[0].accepted?2:1)+' · '+cycles.find(c=>!c.accepted)!.status):
    missing.length?'Assign active Finance owners to the remaining procedures.':
    !proposal?'Finance can review the handover evidence in Compare & Pilot.':
    !proposal.current?'Handover evidence changed. Finance must check the proposal again.':
    proposal.votes<2?'The handover still needs '+(2-proposal.votes)+' independent BOD decision'+(proposal.votes?'':'s')+'.':
    'Both board decisions are recorded. Any change to live processing needs separate authorization.';
  return {cycles,month,mode:data.mode,accepted,linked:data.linked,pair,missing,proposal,reviewed,next};
}
export async function readPilotProgress(unit:Unit,period:Period,calendar:Period[],signal:AbortSignal){
  if(signal.aborted||!pilotEligible(unit)||!validDate(period.releaseDate))reject();
  const {data,error}=await supabase.rpc('get_payroll_pilot_progress',{
    p_scope:unit.id,p_month:period.releaseDate.slice(0,7)+'-01'
  }).abortSignal(signal);
  if(error||signal.aborted)reject();
  return pilotSummary(unit,period,calendar,data);
}
