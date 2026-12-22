import {agencyName,registeredName,loanUnitName,suggestedEmployer} from './loanIdentity';
import React,{useEffect,useMemo,useRef,useState} from 'react';
import Button from '../../components/ui/Button';
import {supabase} from '../../services/supabaseClient';
import LoanImportTemplate from './LoanImportTemplate';
import {parseLoanCsv,previewLoan,type CsvRow,type LoanEmployee} from './loanImport';

const field='mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-600 dark:bg-slate-900';
function message(e:unknown){return e instanceof Error?e.message:String((e as any)?.message||'Could not save. Please retry.');}
type Saved={row:number;status:string};
export default function LoanCsvImport({scope,onClose,onSaved}:{scope:string;onClose:()=>void;onSaved:(acrossUnits:boolean)=>void}){
  const [rows,setRows]=useState<CsvRow[]>([]),[people,setPeople]=useState<LoanEmployee[]>([]);
  const [loadState,setLoadState]=useState<'loading'|'ready'|'error'>('loading'),[retry,setRetry]=useState(0);
  const [scopeFilter,setScopeFilter]=useState('all'),[choices,setChoices]=useState<Record<number,string>>({});
  const [picking,setPicking]=useState<number|null>(null);
  const [saved,setSaved]=useState<Record<number,string>>({}),[result,setResult]=useState(''),[error,setError]=useState('');
  const [busy,setBusy]=useState(false),[reading,setReading]=useState(false);
  const lock=useRef(false),fileRevision=useRef(0);
  useEffect(()=>{
    let active=true;setLoadState('loading');
    void Promise.resolve(supabase.rpc('get_loan_import_employees')).then(({data,error})=>{
      if(!active)return;if(error)throw error;setPeople(data||[]);setLoadState('ready');
    }).catch(e=>{if(active){setLoadState('error');setError(message(e));}});
    return()=>{active=false;};
  },[retry]);
  const roster=useMemo(()=>scopeFilter==='all'?people:people.filter(p=>p.scopeId===scope),[people,scope,scopeFilter]);
  const plan=useMemo(()=>rows.map((raw,i)=>({raw,row:i+2,...previewLoan(raw,roster,choices[i+2])})),[rows,roster,choices]);
  const remaining=plan.filter(p=>!saved[p.row]);
  const matched=remaining.filter(p=>p.employee),ready=matched.filter(p=>!p.review).length;
  const review=matched.length-ready,unmatched=remaining.length-matched.length;
  async function read(file?:File){
    const version=++fileRevision.current;setRows([]);setChoices({});setPicking(null);setSaved({});setResult('');setError('');setReading(!!file);
    if(!file)return;
    try{const data=parseLoanCsv(await file.text());if(version===fileRevision.current)setRows(data);}
    catch(e){if(version===fileRevision.current)setError(message(e));}finally{if(version===fileRevision.current)setReading(false);}
  }
  async function save(){
    if(lock.current||!matched.length||loadState!=='ready')return;
    lock.current=true;setBusy(true);setError('');
    try{
      const payload=matched.map(p=>({row:p.row,employeeId:p.employee!.id,manualMatch:!!choices[p.row],raw:p.raw,values:p.values,ready:!p.review}));
      const {data,error}=await supabase.rpc('import_loan_csv_drafts',{p_rows:payload});
      if(error)throw error;
      setSaved(prev=>({...prev,...Object.fromEntries((data.rows as Saved[]).map(r=>[r.row,r.status]))}));
      setResult(data.created+' payroll drafts created · '+data.review+' saved for review · '+data.skipped+' already saved.');
      onSaved(scopeFilter==='all');
    }catch(e){setError(message(e));}finally{lock.current=false;setBusy(false);}
  }
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-5" role="dialog" aria-modal="true" aria-labelledby="loan-import-heading">
    <section className="flex max-h-[92dvh] w-full max-w-4xl flex-col rounded-xl bg-white text-slate-900 shadow-xl dark:bg-slate-800 dark:text-slate-100">
      <h2 id="loan-import-heading" className="border-b p-4 text-xl font-semibold">Import existing records</h2>
      <div className="min-h-0 space-y-4 overflow-y-auto p-4">
        <LoanImportTemplate kind="loans"/>
        <label className="block">CSV file<input className={field} type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>void read(e.target.files?.[0])}/></label>
        {loadState==='loading'&&<p role="status">Loading eligible employees…</p>}{reading&&<p role="status">Reading CSV…</p>}
        {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
        {loadState==='error'&&<Button size="sm" onClick={()=>{setError('');setRetry(n=>n+1);}}>Retry employee lookup</Button>}
        {plan.length>0&&loadState==='ready'&&<>
          <label className="block">Match employees in<select className={field} disabled={busy} value={scopeFilter} onChange={e=>{setChoices({});setScopeFilter(e.target.value);}}>
            <option value="all">All business units I can manage</option>{scope&&<option value="selected">Selected payroll business unit</option>}
          </select></label>
          <p className="rounded-lg bg-slate-100 p-3 text-sm font-semibold dark:bg-slate-900" role="status">{plan.length} rows · {ready} ready for payroll drafts · {review} need loan details · {unmatched} need employee matching{Object.keys(saved).length>0&&' · '+Object.keys(saved).length+' saved'}</p>
          {review>0&&<p className="text-sm">Rows missing loan details can be saved under Needs correction. They enter the payroll draft register once HR completes the required fields.</p>}
          {unmatched>0&&<p className="text-sm">Select the correct employee for flagged rows, or save the matched rows now. Unmatched rows stay in this preview.</p>}
          <ol className="divide-y rounded-lg border px-3">{plan.map(p=><li key={p.row} className="py-2">
            <details open={(!saved[p.row]&&!p.employee)||undefined}>
              <summary className="cursor-pointer break-words text-sm"><strong>Row {p.row} · {p.raw.employee_id||'Missing code'}</strong> · {p.raw.name||p.raw.type} · {saved[p.row]||(p.employee?p.review?'Needs loan details':'Ready for payroll draft':'Match employee')}</summary>
              <div className="space-y-2 pb-2 pt-1 text-sm">
                <p>{p.raw.type} {p.employee?'· '+p.employee.name+' · '+loanUnitName(p.employee.unit):''}</p>
                {p.employee&&p.values.kind!=='external_nte_deduction'&&<p>Payroll employer · {registeredName(p.values.employer)||suggestedEmployer(p.employee.unit)||'To confirm'}<br/>Creditor · {agencyName(p.values.source)||registeredName(p.values.creditor)||'To confirm'} · Subject to review</p>}
                {!saved[p.row]&&<><p>{p.identity.issue||'Employee code matched.'}</p>
                {picking!==p.row?<Button variant="secondary" size="sm" disabled={busy} onClick={()=>setPicking(p.row)}>{p.employee?'Change employee':'Match employee'}</Button>:<label className="block">Employee for row {p.row}<select className={field} disabled={busy} value={choices[p.row]||p.identity.employee?.id||''} onChange={e=>{const chosen=e.target.value;setChoices(c=>({...c,[p.row]:chosen}));setPicking(null);}}>
                  <option value="">Select an eligible employee</option>
                  {p.identity.suggestions.length>0&&<optgroup label="Possible matches">{p.identity.suggestions.map(e=><option key={e.id} value={e.id}>{e.name} · {e.code||'No code'} · {loanUnitName(e.unit)}</option>)}</optgroup>}
                  <optgroup label="Eligible employees">{roster.filter(e=>!p.identity.suggestions.some(s=>s.id===e.id)).map(e=><option key={e.id} value={e.id}>{e.name} · {e.code||'No code'} · {loanUnitName(e.unit)}</option>)}</optgroup>
                </select></label>}</>}
                {p.issues.length>0&&<ul className="list-disc pl-5">{p.issues.map(issue=><li key={issue}>{issue}</li>)}</ul>}
              </div>
            </details>
          </li>)}</ol>
        </>}
        {result&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-900">{result}</p>}
      </div>
      <footer className="flex flex-wrap justify-end gap-2 border-t p-4"><Button variant="secondary" disabled={busy} onClick={onClose}>{Object.keys(saved).length?'Done':'Cancel'}</Button>
        <Button disabled={busy||reading||loadState!=='ready'||!matched.length} onClick={()=>void save()}>{busy?'Saving…':'Save '+matched.length+' matched '+(matched.length===1?'row':'rows')+' as drafts'}</Button></footer>
    </section>
  </div>;
}
