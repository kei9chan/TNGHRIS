import {agencyName,registeredName} from './loanIdentity';
import {csvRows} from '../inventory/model';
import {loanStartDate,validateLoanStartDate} from './loanDates';

export type CsvRow=Record<string,string>;
export type LoanEmployee={id:string;code:string|null;name:string;unit:string;scopeId:string};
export type LoanDraft=Record<string,string>;
export const repaymentOptions:Record<string,string>={
  fixed_per_cutoff:'Fixed amount per cutoff',fixed_per_month:'Fixed monthly amount',
  remaining_cutoffs:'Remaining cutoffs',remaining_months:'Remaining months',
};
const types:Record<string,string>={'company loan':'Company Loan','sss salary loan':'SSS Salary Loan','sss calamity loan':'SSS Calamity Loan','sss emergency loan':'SSS Emergency Loan','hdmf salary loan':'HDMF Salary Loan','hdmf calamity loan':'HDMF Calamity Loan','pag-ibig salary loan':'Pag-IBIG Salary Loan','pag-ibig calamity loan':'Pag-IBIG Calamity Loan'};
const kindNames:Record<string,string>={existing_loan:'Loan',previous_debt:'Previous debt',external_nte_deduction:'Authorized NTE deduction'};
export const fieldLabels:Record<string,string>={kind:'Record type',source:'Loan description',originalAmount:'Original amount',openingBalance:'Current balance',amountPaid:'Amount paid',installmentsPaid:'Installments paid',deductionBasis:'Repayment option',installment:'Deduction amount',term:'Remaining term',firstDate:'Deduction start date',issuedOn:'Original loan date',authorityReference:'Authority reference',signedOn:'Signed date',balanceAsOf:'Balance as of',lastDeductionDate:'Last deduction date',lastDeductionAmount:'Last deduction amount',notes:'Notes'};
export {kindNames};
export function parseLoanCsv(text:string):CsvRow[]{
  const [head,...rows]=csvRows(text.replace(/^\uFEFF/,''));
  if(!head||!rows.length)throw Error('Choose a CSV with a header and at least one loan.');
  const headers=head.map(h=>h.trim().toLowerCase());
  if(headers.some(h=>!h)||new Set(headers).size!==headers.length)throw Error('Each CSV column needs a unique header.');
  const missing=['employee_id','type','name','original_amount','current_balance','deduction_amount'].filter(h=>!headers.includes(h));
  if(missing.length)throw Error('Missing CSV columns: '+missing.join(', '));
  return rows.map((cells,i)=>{
    if(cells.length!==headers.length)throw Error('CSV record '+(i+2)+' has '+cells.length+' cells for '+headers.length+' columns. Quote amounts containing commas.');
    return Object.fromEntries(headers.map((h,j)=>[h,cells[j].trim()]));
  });
}
const blank=(s:string|undefined)=>/^(?:[-–—]|n\/a)?$/i.test((s||'').trim())?'':(s||'').trim();
export function loanNumber(value:string|undefined){
  const s=blank(value).replace(/^(?:₱|PHP)\s*/i,'');
  if(/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s))return s.replace(/,/g,'');
  return s;
}
function whole(raw:string|undefined){const s=loanNumber(raw);return /^\d+\.0+$/.test(s)?s.split('.')[0]:s;}
export const employeeCode=(s:string|null|undefined)=>(s||'').normalize('NFKC').trim().toUpperCase().replace(/[‐‑‒–—]/g,'-').replace(/\s*-\s*/g,'-');
function tokens(s:string){return (s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().split(/[^a-z0-9]+/).filter(t=>t.length>1);}
function namesAgree(recorded:string,given:string){const words=tokens(given),official=new Set(tokens(recorded));return words.length>=2&&words.every(t=>official.has(t));}
function readableKind(row:CsvRow){return types[(row.type||'').trim().toLowerCase()];}
export function matchLoanEmployee(row:CsvRow,people:LoanEmployee[]){
  const code=employeeCode(row.employee_id);
  const byCode=code?people.filter(p=>employeeCode(p.code)===code):[];
  const personName=row.employee_name||(readableKind(row)?row.name:'');
  const suggestions=personName?people.filter(p=>namesAgree(p.name,personName)):[];
  const match=byCode.length===1?byCode[0]:undefined;
  const issue=!code?'Employee code missing':!byCode.length?'No eligible match for this employee code':byCode.length>1?'Several employees use this code':personName&&!namesAgree(match!.name,personName)?'Employee name and code need confirmation':'';
  return {employee:issue?undefined:match,issue,suggestions:[...new Map([...byCode,...suggestions].map(p=>[p.id,p])).values()]};
}
export function loanDraftFromCsv(r:CsvRow):LoanDraft{
  const humanType=readableKind(r);
  let start=blank(r.deduction_start_date)||blank(r.release_date);
  try{start=loanStartDate(r);}catch{/* Both original date cells remain available for review. */}
  return {kind:humanType?'existing_loan':blank(r.type)||'existing_loan',source:humanType||blank(r.name),
    employer:blank(r.payroll_employer),creditor:blank(r.creditor),
    originalAmount:loanNumber(r.original_amount),openingBalance:loanNumber(r.current_balance),amountPaid:loanNumber(r.amount_paid),
    installmentsPaid:whole(r.installments_paid),deductionBasis:blank(r.repayment_option)||(humanType?'':'remaining_cutoffs'),
    installment:loanNumber(r.deduction_amount),term:whole(r.remaining_term),firstDate:start,issuedOn:blank(r.original_date),
    authorityReference:blank(r.authority_reference),signedOn:blank(r.signed_date),notes:r.notes||'',balanceAsOf:blank(r.balance_as_of),
    lastDeductionDate:blank(r.last_deduction_date),lastDeductionAmount:loanNumber(r.last_deduction_amount)};
}
const validDate=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const cents=(v:string)=>/^\d{1,12}(?:\.\d{1,2})?$/.test(v)?Math.round(Number(v)*100):null;
export function loanDraftIssues(v:LoanDraft){
  const out:string[]=[];
  if(v.kind!=='external_nte_deduction'){
    if(v.employer&&!registeredName(v.employer))out.push('Choose a registered payroll employer.');
    if(v.creditor&&!registeredName(v.creditor)&&v.creditor!==agencyName(v.source))out.push('Choose a registered creditor.');
    if(agencyName(v.source)&&v.creditor&&v.creditor!==agencyName(v.source))out.push('The creditor differs from the agency loan type.');
  }
  if(!Object.hasOwn(kindNames,v.kind))out.push('Choose a loan or debt type.');
  if(!v.source?.trim())out.push('Enter a loan description.');
  const original=cents(v.originalAmount),balance=cents(v.openingBalance),paid=cents(v.amountPaid),payment=cents(v.installment);
  if(original===null||original<=0)out.push('Enter the original amount.');
  if(balance===null||balance<=0)out.push('Enter a positive current balance.');
  if(paid===null)out.push('Enter the amount already paid, including zero when known.');
  if(original!==null&&balance!==null&&paid!==null&&(balance>original||Math.abs(original-balance-paid)>1))out.push('Current balance plus amount paid must equal the original amount.');
  if(payment===null||payment<=0)out.push('Enter a positive deduction amount.');
  if(!Object.hasOwn(repaymentOptions,v.deductionBasis))out.push('Choose how repayments are calculated.');
  if(v.installmentsPaid&&!/^\d{1,6}$/.test(v.installmentsPaid))out.push('Installments paid must be a whole number.');
  if(v.deductionBasis?.startsWith('remaining_')&&(!/^\d{1,3}$/.test(v.term)||Number(v.term)<1||Number(v.term)>120))out.push('Enter 1–120 remaining cutoffs or months.');
  if(!validDate(v.issuedOn))out.push('Enter the original loan date.');
  try{validateLoanStartDate(v.firstDate,v.issuedOn);}catch(e){out.push((e as Error).message);}
  if(v.signedOn&&!validDate(v.signedOn))out.push('Enter a valid signed date.');
  if(v.balanceAsOf&&!validDate(v.balanceAsOf))out.push('Enter a valid balance-as-of date.');
  if(v.lastDeductionDate&&!validDate(v.lastDeductionDate))out.push('Enter a valid last deduction date.');
  if(!!v.lastDeductionDate!==!!v.lastDeductionAmount||(v.lastDeductionAmount&&(cents(v.lastDeductionAmount)??0)<=0))out.push('Enter both prior deduction fields or leave both blank.');
  const prior=cents(v.lastDeductionAmount);
  if(prior!==null&&paid!==null&&prior>paid)out.push('Last deduction amount exceeds the amount already paid.');
  if(v.lastDeductionDate&&validDate(v.lastDeductionDate)){
    const asOf=v.balanceAsOf||new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    if(validDate(asOf)&&v.lastDeductionDate>asOf)out.push('Last deduction date must be on or before the balance-as-of date.');
  }
  if(v.kind==='external_nte_deduction'&&(v.authorityReference||'').trim().length<3)out.push('Enter the signed authority-to-deduct reference.');
  return out;
}
export function previewLoan(row:CsvRow,people:LoanEmployee[],choice?:string){
  const identity=matchLoanEmployee(row,people);
  const employee=choice?people.find(p=>p.id===choice):identity.employee;
  const values=loanDraftFromCsv(row),issues=loanDraftIssues(values);
  const bothDates=blank(row.deduction_start_date)&&blank(row.release_date)&&row.deduction_start_date!==row.release_date;
  if(bothDates)issues.push('The two deduction start dates differ. Confirm the intended date.');
  return {employee,identity,values,issues,review:issues.length>0};
}
