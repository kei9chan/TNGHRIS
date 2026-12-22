import {PartyInputs} from './LoanParties';
import {loanUnitName,registeredName,suggestedEmployer} from './loanIdentity';
import React,{useEffect,useRef,useState} from 'react';
import Button from '../../components/ui/Button';
import {supabase} from '../../services/supabaseClient';
import {fieldLabels,kindNames,loanDraftIssues,loanNumber,repaymentOptions,type CsvRow,type LoanDraft} from './loanImport';

type Intake={possibleDuplicate?:boolean;id:string;revision:number;employee:string;code:string|null;unit:string;raw:CsvRow;values:LoanDraft};
const field='mt-1 min-h-10 w-full rounded-lg border px-2 dark:border-slate-600 dark:bg-slate-900';
const money=new Set(['originalAmount','openingBalance','amountPaid','installment','lastDeductionAmount']);
const dates=new Set(['firstDate','issuedOn','signedOn','balanceAsOf','lastDeductionDate']);
function Editor({row,onClose,onSaved}:{row:Intake;onClose:()=>void;onSaved:()=>void}){
  const [v,setV]=useState<LoanDraft>({...row.values}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const lock=useRef(false),issues=loanDraftIssues(v);
  const change=(key:string,value:string)=>setV(prev=>({...prev,[key]:money.has(key)?loanNumber(value):value}));
  async function save(finish:boolean){
    if(lock.current||finish&&issues.length)return;
    lock.current=true;setBusy(true);setError('');
    try{const {error}=await supabase.rpc('update_loan_csv_review',{p_id:row.id,p_revision:row.revision,p_values:v,p_finish:finish});if(error)throw error;onSaved();}
    catch(e){setError((e as Error).message);}finally{lock.current=false;setBusy(false);}
  }
  return <div role="dialog" aria-modal="true" aria-label="Complete imported loan" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3">
    <section className="flex max-h-[92dvh] w-full max-w-3xl flex-col rounded-xl bg-white shadow-xl dark:bg-slate-800">
      <header className="border-b p-4"><h2 className="text-xl font-bold">Complete imported loan</h2><p>{row.employee} · {row.code||'No HRIS code'} · {loanUnitName(row.unit)}</p></header>
      <div className="min-h-0 space-y-3 overflow-y-auto p-4">
        {row.possibleDuplicate&&<p role="alert">A matching loan already exists. Verify the original source row. Save any corrections before trying to create a draft.</p>}
        {v.kind!=='external_nte_deduction'&&<PartyInputs unit={row.unit} source={v.source} values={{employer:registeredName(v.employer)||suggestedEmployer(row.unit),creditor:registeredName(v.creditor)}} onChange={values=>setV(prev=>({...prev,...values} as LoanDraft))}/>}
        <details><summary className="cursor-pointer">Original CSV row</summary><dl className="grid grid-cols-2 gap-1 text-sm">{Object.entries(row.raw).map(([k,val])=><React.Fragment key={k}><dt>{k}</dt><dd className="break-words">{val||'Blank'}</dd></React.Fragment>)}</dl></details>
        <div className="grid gap-3 sm:grid-cols-2">{Object.entries(fieldLabels).map(([key,label])=>{
          const options=key==='kind'?kindNames:key==='deductionBasis'?repaymentOptions:null;
          return <label key={key} className="block text-sm">{label}{options?
            <select className={field} value={v[key]||''} onChange={e=>change(key,e.target.value)}><option value="">Select…</option>{Object.entries(options).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>:
            <input className={field} type={dates.has(key)?'date':'text'} inputMode={money.has(key)?'decimal':key==='term'||key==='installmentsPaid'?'numeric':undefined} value={v[key]||''} onChange={e=>change(key,e.target.value)}/>}</label>;
        })}</div>
        {issues.length>0&&<ul className="list-disc rounded-lg bg-amber-50 py-2 pl-7 text-sm text-amber-900">{issues.map(x=><li key={x}>{x}</li>)}</ul>}
        {error&&<p role="alert" className="text-red-700">{error}</p>}
      </div>
      <footer className="flex flex-wrap justify-end gap-2 border-t p-3"><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button variant="secondary" disabled={busy} onClick={()=>void save(false)}>Save corrections</Button><Button disabled={busy||issues.length>0||!!row.possibleDuplicate} onClick={()=>void save(true)}>Create payroll draft</Button></footer>
    </section>
  </div>;
}
export function useLoanCsvReviewCount(scope:string|null,revision:number,enabled:boolean){
  const [count,setCount]=useState<number|null>(null);
  useEffect(()=>{
    let current=true;
    setCount(null);
    if(enabled){
      void Promise.resolve(supabase.rpc('count_loan_csv_review',{p_scope:scope})).then(({data,error})=>{
        if(current&&!error)setCount(data);
      }).catch(()=>{ /* The review panel exposes a retry for a failed lookup. */ });
    }
    return()=>{current=false;};
  },[scope,revision,enabled]);
  return count;
}

export default function LoanCsvReview({scope,all,onAll,revision,onChanged}:{scope:string;all:boolean;onAll:(value:boolean)=>void;revision:number;onChanged:()=>void}){
  const [rows,setRows]=useState<Intake[]>([]),[active,setActive]=useState<Intake|null>(null),[error,setError]=useState(''),[retry,setRetry]=useState(0),[loading,setLoading]=useState(true);
  useEffect(()=>{
    let mounted=true;setLoading(true);setError('');setRows([]);setActive(null);
    void Promise.resolve(supabase.rpc('get_loan_csv_review',{p_scope:all?null:scope||null})).then(({data,error})=>{
      if(!mounted)return;if(error)throw error;setRows(data||[]);
    }).catch(e=>{if(mounted)setError((e as Error).message);}).finally(()=>{if(mounted)setLoading(false);});return()=>{mounted=false;};
  },[scope,all,revision,retry]);
  return <section className="space-y-3 rounded-xl border p-4"><h3 className="text-lg font-bold">Imported drafts to complete</h3>
    <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={e=>onAll(e.target.checked)}/>Show all business units I can manage</label>
    {loading?<p role="status" className="text-sm">Loading imported drafts…</p>:error?<p role="alert">{error} <button className="underline" onClick={()=>setRetry(n=>n+1)}>Reload drafts</button></p>:!rows.length?<p className="text-sm">No imported drafts awaiting details in this view.</p>:
    <ul className="divide-y">{rows.map(r=><li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><div><strong>{r.employee}</strong> · {r.values.source||r.raw.type}{r.possibleDuplicate&&<strong className="ml-2 text-amber-800 dark:text-amber-200">Possible duplicate · Check existing loan</strong>}<p className="text-sm">{r.code||r.raw.employee_id} · {loanUnitName(r.unit)}</p></div><Button size="sm" onClick={()=>setActive(r)}>Review loan details</Button></li>)}</ul>}
    {active&&<Editor key={active.id} row={active} onClose={()=>setActive(null)} onSaved={()=>{setActive(null);onChanged();}}/>}
  </section>;
}
