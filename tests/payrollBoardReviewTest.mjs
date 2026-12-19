import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';

const bundle=await build({entryPoints:['modules/payroll/boardModel.ts'],bundle:true,
  platform:'node',format:'cjs',write:false,packages:'external'});
const mod={exports:{}};
Function('module','exports','require',bundle.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url));
const {previousPeriod,baseline,compare,snapshot,cents,percent,signed,verifyDecision}=mod.exports;
const step={from:'2026-10-11',to:'2026-10-25',kind:'regular',id:'v',scopeId:'unit',mode:'live',current:true,
  step:5,stage:'BOD approval 2 of 2',version:2,returned:false,paid:false,canAct:true};
for(const [from,to,start,end] of [
  ['2026-10-11','2026-10-25','2026-09-11','2026-09-25'],
  ['2025-12-26','2026-01-10','2025-11-26','2025-12-10'],
  ['2026-01-11','2026-01-25','2025-12-11','2025-12-25'],
  ['2024-02-26','2024-03-10','2024-01-26','2024-02-10'],
  ['2024-03-26','2024-04-10','2024-02-26','2024-03-10']
]){
  assert.deepEqual(previousPeriod({...step,from,to}),{scope:'unit',from:start,to:end});
}
assert.equal(previousPeriod({...step,from:'2026-10-12'}),null);
assert.equal(previousPeriod({...step,kind:'special'}),null);
const old={...step,from:'2026-09-11',to:'2026-09-25',step:6,id:'old',canAct:false,paid:true};
assert.equal(baseline(step,[old]),old);
assert.equal(baseline(step,[old,{...old,id:'ambiguous'}]),undefined);
for(const patch of [{scopeId:'other'},{kind:'special'},{mode:'shadow'},{current:false},{returned:true},{step:5},
  {to:'2026-09-24'},{from:'2026-09-10'},{id:'v'}])assert.equal(baseline(step,[{...old,...patch}]),undefined);

for(const bad of [null,undefined,'',' ','1.001','1e3',true,NaN,'-','1,000.00','₱100','900719925474099.01'])assert.throws(()=>cents(bad));
assert.equal(cents('1.23000'),123);
assert.equal(cents('-0.05'),-5);
assert.equal(cents(0.29),29);
assert.equal(percent(21360000,20790000),'+2.7%');
assert.equal(percent(1900,2000),'-5.0%');
assert.equal(percent(100,0),null);
assert.match(signed(-515),/−.*5.15/);
const employee=(id,gross,deductions,lines=[])=>({employeeId:id,employeeName:'Sample '+id,gross,deductions,
  net:((cents(gross)-cents(deductions))/100).toFixed(2),lines});
const totals=employees=>Object.fromEntries([['employees',employees],...['gross','net','deductions'].map(k=>
  [k,(employees.reduce((sum,p)=>sum+cents(p[k]),0)/100).toFixed(2)])]);
const one=(g,d,l)=>snapshot(totals([employee('A',g,d,l)]));
const prior=one(233700,25800,[{label:'Basic pay',amount:'233700'}]);
const current=one(240000,26400,[{label:'Basic pay',amount:'233700'},
  {label:'Approved actual overtime',amount:'4800'},{label:'Transport allowance',amount:'1500'}]);
const diff=compare(current,prior);
assert.deepEqual(diff.drivers,[{label:'Overtime',change:480000},{label:'Allowances',change:150000},
  {label:'Employee deductions',change:-60000}]);
assert.equal(diff.delta,570000);
assert.deepEqual(compare(current).drivers,[]);
assert.equal(compare(current).delta,null);
assert.equal(compare(current,current).delta,0);
assert.equal(compare(current,current).drivers.length,0);
assert.equal(compare(one(119.99,0),one(100,0)).watch.length,0);
assert.match(compare(one(120,0),one(100,0)).watch[0].reason,/20%/);
assert.match(compare(one(80,0),one(100,0)).watch[0].reason,/20%/);
assert.match(compare(one(0,0)).watch[0].reason,/Zero/);
assert.match(compare(one(100,0),one(100,100)).watch[0].reason,/Prior net/);
const deferred={...employee('B',30,8),loans:[{deferred:'0.25'}]};
const roster=compare(snapshot(totals([deferred])),prior);
assert.equal(roster.watch.length,2);
assert.match(roster.watch[0].reason,/Deferred deduction.*Only on this/);
assert.match(roster.watch[1].reason,/Only on the previous/);
const varied=compare(one(150,9,[{label:'Night premium',amount:20},{label:'Reviewed unpaid minutes',amount:-10},
  {label:'Worked-day premium above base',amount:60}]),one(118,16));
assert.equal(varied.drivers.reduce((v,d)=>v+d.change,0),3900);
assert.ok(varied.drivers.some(d=>d.label==='Employee deductions'&&d.change===700));
const e=employee('1',92,1);
const valid=totals([e]);
for(const s of [{...valid,gross:'92.01'},{...valid,employees:[e,e]},{...valid,net:null},{...valid,employees:[]},
  {...valid,employees:[{...e,employeeId:''}]},{...valid,employees:[{...e,net:'91.01'}]},
  {...valid,employees:[{...e,lines:[{label:'Overtime'}]}]}])assert.throws(()=>snapshot(s));
// Exercise gains, losses, centavo rounding and balancing residuals across many totals.
for(let i=0;i<250;i++){
  const pay=k=>one(((4001+k*17)/100).toFixed(2),((k*13%137)/100).toFixed(2),[
    {label:'Approved actual overtime',amount:((k*19%111)/100).toFixed(2)}]);
  const d=compare(pay(i),pay(250-i));
  assert.equal(d.drivers.reduce((n,row)=>n+row.change,0),d.delta);
}
const run={...step,source:{...step,...valid},actions:[{step:0,actor:'Sample'}]};
verifyDecision(run,structuredClone(run));
for(const patch of [{canAct:false},{step:4},{id:'other'},{mode:'shadow'},{scopeId:'other'},{current:false},
  {actions:[]},{source:{...run.source,version:3}},{source:{...run.source,net:90}}])
  assert.throws(()=>verifyDecision(run,{...run,...patch}));
console.log('PASS comparable cutoffs, version isolation, 250 centavo reconciliations, drivers, roster and decision guards');
