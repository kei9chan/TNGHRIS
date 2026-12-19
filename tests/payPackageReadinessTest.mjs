import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';
const {outputFiles}=await build({stdin:{contents:"export * from './modules/payroll/payPackageReadiness'; export * from './modules/payroll/payPackageBuilderModel'; export * from './modules/payroll/payPackageImport';",resolveDir:process.cwd()},bundle:true,format:'esm',platform:'node',write:false});
const {componentReadiness,basicTaxReadiness,validatePayPackage,prepareImport,simpleImportRows}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
const basic={tax:'rule_defined',payBasis:'gross'};
const benefit={name:'Rice allowance',amount:'500',category:'de_minimis',recurrence:'recurring',frequency:'Per cutoff',taxTreatment:'non_taxable',tax:'excluded',policyRef:'Approved rice allowance policy',sss:'excluded',philhealth:'excluded',pagibig:'excluded',thirteenthMonth:'excluded',proration:'rule_defined'};
assert.deepEqual(componentReadiness(benefit),[]);
assert.deepEqual(validatePayPackage({baseAmount:'15000',components:[benefit],treatment:basic}),[]);
for(const k of ['taxTreatment','sss','philhealth','pagibig','thirteenthMonth','proration','policyRef']){
 assert.ok(componentReadiness({...benefit,[k]:''}).length,k);
}
assert.ok(componentReadiness({...benefit,name:'De minimis'}).length);
assert.ok(componentReadiness({...benefit,taxTreatment:'reimbursable'}).length);
assert.ok(basicTaxReadiness({tax:'excluded'}).length);
assert.deepEqual(basicTaxReadiness({tax:'excluded',taxBasisRef:'Reviewed exemption reference'}),[]);
const raw={row:2,values:{'Employee code':'TEST-01','Business unit':'Fixture unit','Pay type':'Employee salary','Effective date':'2026-10-01','Amount unit':'Monthly','Approved basic pay / fee':'15000','Salary arrangement':'Gross salary','Salary source':'Direct entry','Source document / note':'Fixture policy','Reason for this record':'Fixture test','Component type':'De minimis benefits','Component name':'Rice allowance','Amount':'500','Frequency':'Per cutoff','Tax treatment detail':'non_taxable','Policy reference':'Reviewed policy','SSS base':'excluded','PhilHealth base':'excluded','Pag-IBIG base':'excluded','13th-month base':'excluded','Proration':'rule_defined'}};
const context={employeeId:'test',sourceHash:'hash',scopes:[{id:'scope',name:'Fixture unit',canEdit:true}],packages:[],sources:[{id:null,label:'Current HRIS record',baseAmount:'15000',rateType:'Monthly'}]};
let row=simpleImportRows([raw])[0];delete row.values['Salary source'];row.values['Source reference']='Fixture policy';
assert.equal(prepareImport(row,context).payload.components[0].tax,'excluded');
for(const k of ['Tax treatment detail','SSS base','Policy reference']){
 const r={...row,components:[{...row.components[0],[k]:''}]};
 assert.throws(()=>prepareImport(r,context),/Needs review/);
}
const db=new PGlite();
await db.exec(`create schema private;create role anon;create role authenticated;
create table public.payroll_pay_packages(id integer primary key,stream text,source_kind text,status text,approval_state text,treatment jsonb,components jsonb);`);
const json=x=>"'"+JSON.stringify(x).replaceAll("'","''")+"'::jsonb";
const insert=(id,state,t,c,source='direct_entry')=>db.exec(`insert into payroll_pay_packages values(${id},'employee_payroll','${source}','draft','${state}',${json(t)},${json(c)})`);
await insert(1,'pending',{tax:'unreviewed'},[]);
await insert(2,'pending',basic,[{...benefit,tax:'unreviewed',taxTreatment:'pending'}]);
await db.exec(await readFile('supabase/migrations/20261219071500_require_pay_package_readiness.sql','utf8'));
await assert.rejects(insert(3,'pending',basic,[{...benefit,tax:'unreviewed'}]),/Complete pay package/);
await insert(4,'draft',basic,[{...benefit,taxTreatment:'pending',tax:'unreviewed'}]);
await assert.rejects(db.exec("update payroll_pay_packages set approval_state='pending' where id=4"),/income tax/);
await db.exec(`update payroll_pay_packages set components=${json([benefit])} where id=4`);
await db.exec("update payroll_pay_packages set approval_state='pending' where id=4");
await db.exec("update payroll_pay_packages set status='approved',approval_state='approved' where id=4");
await assert.rejects(db.exec("update payroll_pay_packages set status='approved',approval_state='approved' where id=2"),/income tax/);
await db.exec("update payroll_pay_packages set status='approved',approval_state='approved' where id=1");
await assert.rejects(insert(5,'pending',{tax:'excluded'},[]),/documented income tax exemption/);
await insert(6,'pending',basic,[{...benefit,category:'reimbursable_allowance',taxTreatment:'reimbursable',receiptRequired:true}]);
await assert.rejects(insert(7,'pending',basic,[{...benefit,category:'reimbursable_allowance',taxTreatment:'reimbursable',receiptRequired:false}]),/receipt rule/);
await db.exec("set role anon");
await assert.rejects(db.exec("select private.pay_package_readiness_errors('{}','[]',false)"),/permission denied/);
await db.close();
console.log('PASS: manual form, explicit import, draft submission, final approval, receipt rules, pending legacy basic salary, and private DB validation.');
