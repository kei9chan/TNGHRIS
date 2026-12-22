import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Route,Routes,Link} from 'react-router-dom';
import {ThemeProvider,useTheme} from '../../context/ThemeContext';
import Loans from '../../pages/payroll/Loans';
import Form from '../../modules/payroll/LoanAcknowledgmentForm';
import {workspaceKey} from '../../modules/payroll/workspace';
import {buttonClass} from '../../modules/operations/ui';

const root=document.getElementById('root')!;
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function Workspace(){
  const {toggleTheme}=useTheme();
  return <div className="mx-auto max-w-screen-2xl space-y-4">
    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-violet-100 p-4 text-sm text-violet-950">
      <strong>Phase 3 · Sample loan review</strong>
      <span className="flex-1">Sample records only. Changes stay in this tab until refresh. Use fictional details.</span>
      <Link to="/" className="font-semibold underline">Loan register</Link>
      <button className={buttonClass} onClick={toggleTheme}>Switch theme</button>
      <button className={buttonClass} onClick={()=>location.reload()}>Reset samples</button>
    </div>
    <details className="rounded-xl border bg-white p-4 text-sm dark:border-slate-700 dark:bg-slate-900">
      <summary className="cursor-pointer font-semibold">How to test the four examples</summary>
      <p className="mt-2">DEMO-01 has a term mismatch and a matching import in Needs correction. DEMO-02 shows the trade name. DEMO-03 has a deduction before its balance date. DEMO-04 is an agency loan.</p>
      <p className="mt-2">For DEMO-02, test verification with a December 1, 2026 release, ₱0 credited, January 5, 2027 start, 24 paydays, references SAMPLE-R and SAMPLE-L, and authority SAMPLE-3. These are fictional values.</p>
      <p className="mt-2">Uploads, external links, messages and actual payroll are unavailable in this preview.</p>
    </details>
    <Routes><Route path="/" element={<Loans/>}/><Route path="/loan-acknowledgments/:id" element={<Form/>}/></Routes>
  </div>;
}
async function preview(){
  const modulePath='/sql/index.js';
  const {PGlite}=await import(modulePath);
  const db=new PGlite();
  const setup=await (await fetch('/fixtures.json')).json();
  for(const sql of setup)await db.exec(sql);
  const allowed=new Set(['get_payroll_debt_context','company_loan_register','get_loan_import_employees','get_loan_csv_review',
    'count_loan_csv_review','update_loan_csv_review','import_loan_csv_drafts','loan_acknowledgment_list','loan_acknowledgment_form',
    'supplement_queue','get_supplement_review','act_on_supplement_review','get_company_supplement','save_company_supplement','review_loan_parties','create_payroll_debt_record','act_on_payroll_debt']);
  await db.exec('set role authenticated');
  (window as any).loanFixture=async(name:string,args:Record<string,unknown>={})=>{
    const keys=Object.keys(args);
    try{
      if(!allowed.has(name)||keys.some(k=>!/^p_[a-z_]+$/.test(k)))throw Error('This action is disabled in staging.');
      const values=Object.values(args).map(v=>typeof v==='object'&&v!==null?JSON.stringify(v):v);
      const r=await db.query('select public.'+name+'('+keys.map((k,i)=>k+'=> $'+(i+1)).join(',')+') result',values);
      return {data:r.rows[0].result,error:null};
    }catch(error){return {data:null,error};}
  };
  localStorage.setItem(workspaceKey('preview'),JSON.stringify({scope:id(10)}));
  document.addEventListener('click',e=>{
    if((e.target as HTMLElement).closest('a[href^="https:"]'))e.preventDefault();
  },true);
  createRoot(root).render(<ThemeProvider><MemoryRouter><Workspace/></MemoryRouter></ThemeProvider>);
}
preview().catch(e=>{root.textContent='Could not load the sample database. Refresh to retry.';console.error(e);});
