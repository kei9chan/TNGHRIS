import {supabase} from '../../services/supabaseClient';
import {issue,summarize,type Closeout,type Evidence,type Work} from './closeoutModel';
import {createPaymentBatch,completePaymentBatch,preparePaymentAttempt,recordPaymentOutcome} from './payments';

export async function readCloseout(id:string,signal:AbortSignal){
  if(!id || signal.aborted)throw Error('Select an approved version.');
  const {data,error}=await supabase.rpc('get_payroll_closeout',{p_run_id:id}).abortSignal(signal);
  if(signal.aborted || error || !data)throw Error('This payment review is unavailable. Refresh or check your payroll access.');
  const w:Closeout=data;
  return {w,s:summarize(w,id)};
}

// No automatic retry. Evidence and references must belong to the version the reviewer saw.
export async function submitEvidence(original:Closeout,work:Work,v:Evidence,signal:AbortSignal){
  const {w,s}=await readCloseout(original.id,signal);
  if(signal.aborted || JSON.stringify(original)!==JSON.stringify(w))
    throw Error('This version, payment evidence or your access changed. Refresh and review the latest record.');
  const problem=issue(w,s,work,v);
  if(problem)throw Error(problem);
  const ref=v.reference.trim();
  switch(work.kind){
    case 'open':
      await createPaymentBatch(w.id,ref);
      return 'Batch opened. No money was transferred.';
    case 'attempt':
      await preparePaymentAttempt(w.batch!.id,work.employee!,v.amount,ref,v.date,work.attempt||null);
      return 'Pending attempt recorded. The amount is reserved until Finance records the outcome.';
    case 'outcome':{
      const t=w.attempts.find(a=>a.id===work.attempt)!;
      await recordPaymentOutcome(t.id,t.lastEvent,v.outcome,v.date,ref,v.reason.trim(),v.request);
      return 'Payment evidence saved · '+v.outcome+'.';
    }
    case 'complete':
      await completePaymentBatch(w.batch!.id,ref);
      return 'Reconciliation recorded. Check the receipt and employee payslip status below.';
  }
}
