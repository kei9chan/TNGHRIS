import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const code=ts.transpileModule(fs.readFileSync('modules/payroll/RunPayroll.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText;
const net={id:'net-fixture',current:true,payDate:'2026-09-20',result:{gross:'40000.00',deductions:'2141.99',net:'37858.01',employer:'2000.00',employerTotalCost:'42000.00',employees:[{employeeId:'fixture',employeeName:'Fixture Employee',gross:'40000.00',deductions:'2141.99',net:'37858.01',employer:'2000.00',contributions:[],loans:[],otherDeductions:[]}]}};
for(const testCase of [0,1,2,'failed','tax','blocked']){
 const step=testCase==='failed'?0:testCase==='tax'||testCase==='blocked'?1:testCase;
 let index=0;const overrides={6:step?{id:'gross',result:{gross:'40000.00',employees:[]}}:null,2:testCase==='tax'?{automaticIssues:[{employeeName:'Fixture Employee',employeeId:'fixture',items:[{code:'benefit_tax',message:'Classification required'}]}]}:null,7:step&&testCase!=='tax'?net:null,9:step,18:step===2?{id:'approved',current:true,step:6}:null,...(testCase==='failed'?{12:'Readiness timed out'}:{})};
 if(testCase==='blocked'){
   overrides[1]=[{code:'pan_daily_rate',employeeId:'rate',employeeName:'Rate Fixture',message:'Rate conflict on approved PAN'}]
   overrides[6]={id:'gross',current:false,result:{gross:'40000.00',employees:[{employeeId:'fixture',employeeName:'Fixture Employee',gross:'20000.00',lines:[{label:'Benefit X',component:{tax:'unreviewed'}},{label:'Benefit X',component:{tax:'unreviewed'}}]},{employeeId:'rate',employeeName:'Rate Fixture',gross:'20000.00',lines:[]}]}}
   overrides[7]=null
 }
 const dependencies={
  './FinanceDraft':{__esModule:true,default:()=>{throw Error('Classic review should not mount the Finance pilot');}},
  './financePilot':{},'./overviewModel':{},'./access':{},
  react:{...React,useEffect:()=>{},useState:initial=>{const n=index++;return [n in overrides?overrides[n]:typeof initial==='function'?initial():initial,()=>{}];}},
  'react-router-dom':{useNavigate:()=>()=>{},useSearchParams:()=>[new URLSearchParams()],Link:({to,children,...props})=>React.createElement('a',{href:to,...props},children)},
  '../../hooks/useAuth':{useAuth:()=>({user:{id:'fixture-user',role:'Manager',roles:['Manager','Finance Staff']}})},
  '../../types':{Role:{FinanceStaff:'Finance Staff'}},'./NetPayPage':{},'./PayrollBreakdown':{},
  './ReimbursementReceipts':{__esModule:true,default:()=>null},'./automaticPayroll':{},'./approvals':{},
  '../../components/ui/Modal':{},'./RecordedBreakApprovals':{__esModule:true,default:()=>null},
  './scheduleScope':{canImportActualAttendance:()=>true},
  './usePayrollSelection':{usePayrollField:field=>[{scope:'fixture-scope',from:'2026-08-26',to:'2026-09-10'}[field],()=>{}]},
  './useCalculationSelection':{useCalculationSelection:()=>[{},()=>{}]},
  './attendanceReadiness':{},'./grossPay':{},'./netPay':{},'../../services/supabaseClient':{},'./workspace':{validCutoff:()=>true},
  './NormalPayrollPeriodSelector':{__esModule:true,default:()=>React.createElement('span',null,'September 20, 2026 · August 26–September 10')},
  './AttendanceImportApprovals':{__esModule:true,default:()=>null},
  './PreviousPaymentCard':{__esModule:true,default:()=>React.createElement('span',null,'Record previous payment')},
  './payrollCycle':{},'./actualAttendanceImport':{},
 };
 const exports={};vm.runInNewContext(code,{exports,require:name=>{if(!(name in dependencies))throw new Error(name);return dependencies[name];}},{filename:'RunPayroll.tsx'});
 const html=renderToStaticMarkup(React.createElement(exports.default));
 assert.match(html,/Save draft/);assert.match(html,/Review &amp; submit/);assert.doesNotMatch(html,/Historical Payroll Reconciliation/);
 if(testCase==='blocked'){
   assert.match(html,/Rate conflict on approved PAN/)
   assert.match(html,/pay-packages\?employee=rate&amp;view=builder/)
   assert.match(html,/pay-packages\?employee=fixture&amp;view=builder/)
   assert.equal(html.match(/Benefit X/g)?.length,1)
   assert.match(html,/Do not use it for approval/)
   assert.doesNotMatch(html,/Calculation pending|Submit payroll for approval|Review payroll &amp; calculate/)
   continue
 }
 if(testCase==='tax'){
   assert.match(html,/Classification required/);assert.match(html,/pay-packages\?employee=fixture&amp;view=builder/);
   assert.doesNotMatch(html,/Submit payroll for approval/);continue;
 }
 if(step===0){assert.match(html,/Run Payroll/);assert.match(html,/Import attendance/);assert.match(html,/Additional records, if needed/);}
 else{assert.match(html,/₱40,000.00/);assert.match(html,/₱37,858.01/);assert.match(html,/Fixture Employee/);assert.match(html,/Download employee payroll breakdown/);}
 if(testCase==='failed'){assert.match(html,/Schedule check could not finish/);assert.match(html,/Pay-package readiness not checked/);assert.doesNotMatch(html,/Checking schedules|requires compensation access/);}
 if(step===1){assert.match(html,/Submit payroll for approval/);assert.doesNotMatch(html,/Approved payslips/);}
 if(step===2){assert.match(html,/View approved outputs/);assert.match(html,/Approved payslips/);}
}
console.log('PASS: actual Prepare, Review and Generate components render; amounts, draft controls and preserved approval link are present. Auth/network are isolated fixtures.');
