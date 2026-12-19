import {supabase} from '../../services/supabaseClient';
import {readTracking} from './approvalTracking';
import type {Approval} from './approvals';
import {actionable,type Ticket,type Person} from './overviewModel';
import {loadApprovals,loadUnits} from './overviewRead';
import {validCutoff} from './workspace';
import {baseline,boardMember,boardStep,cents,compare,previousPeriod,sameVersion,selectionFor,snapshot,ticketFor,verifyDecision} from './boardModel';

async function detail(id:string,signal:AbortSignal):Promise<Approval>{
  if(signal.aborted)throw Error('Cancelled');
  const {data,error}=await supabase.rpc('get_payroll_approval',{p_run_id:id}).abortSignal(signal);
  if(error || signal.aborted || data?.id!==id)throw Error('Review unavailable');
  return data;
}

// Only ask for aggregate totals on a task card. Never fetch employee rows for the dashboard.
export async function boardTotal(t:Ticket,signal:AbortSignal){
  if(!boardStep(t)||!actionable(t))throw Error('Not a pending board review');
  const {run,name}=await readTracking(selectionFor(t),t,signal);
  if(!run?.active || !run.canAct || !run.employees || signal.aborted)throw Error('Review is no longer active');
  const net=cents(run.net);
  if(cents(run.gross)-cents(run.deductions)!==net)throw Error('Check saved amounts');
  return {name,net,count:run.employees};
}

async function verifyBoard(user:Person,run:Approval,signal:AbortSignal){
  const t=ticketFor(run);
  if(!boardMember(user)||!boardStep(t)||!actionable(t))throw Error('Review unavailable');
  const units=await loadUnits(user,signal);
  const unit=units.find(u=>u.id===t.scopeId && u.pilot && u.views.includes('BOD'));
  if(!unit || unit.finance?.mode!==t.mode || signal.aborted)throw Error('Check unit and approval access');
  const summary=await boardTotal(t,signal);
  const current=snapshot(run.source);
  if(!validCutoff(run.source.payDate,run.source.payDate) || summary.name!==unit.name || summary.count!==current.people.size || summary.net!==current.net ||
    run.actions.length!==t.step || !run.actions.every((a,i)=>a.step===i && a.action==='approve' && Number.isFinite(Date.parse(a.at))))
    throw Error('Refresh the selected version');
  return {name:unit.name,current};
}

export async function readBoard(user:Person,run:Approval,signal:AbortSignal){
  const {name,current}=await verifyBoard(user,run,signal);
  const t=ticketFor(run),period=previousPeriod(t);
  const base={name,current,period};
  let message='No matching standard cutoff is available.';
  if(period){
    try{
      const candidates=await loadApprovals(period,signal);
      const ticket=baseline(t,candidates);
      if(ticket){
        const priorRun=await detail(ticket.id,signal);
        if(!sameVersion(ticket,priorRun) || priorRun.actions.length!==6 ||
           !priorRun.actions.every((a,i)=>a.step===i && a.action==='approve'))
          throw Error('Previous version changed');
        const previous=snapshot(priorRun.source);
        return {...base,comparison:{previous,version:ticket.version},message:'',...compare(current,previous)};
      }
      message='No single approved, current version is available for this comparison.';
    }catch{
      if(signal.aborted)throw Error('Cancelled');
      message='The previous payroll could not be verified. Review the current figures separately.';
    }
  }
  return {...base,comparison:null,message,...compare(current)};
}

export type BoardData=Awaited<ReturnType<typeof readBoard>>;

// This is an extra read before the existing server-authorized action.
// A changed step must never advance to a different decision on a second click.
export async function recheckBoard(user:Person,run:Approval,signal:AbortSignal){
  if(!boardMember(user)||!boardStep(ticketFor(run))||!run.canAct)throw Error('Review unavailable');
  const fresh=await detail(run.id,signal);
  verifyDecision(run,fresh);
  await verifyBoard(user,fresh,signal);
  if(signal.aborted)throw Error('Cancelled');
}
