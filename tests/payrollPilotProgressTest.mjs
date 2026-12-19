// In-memory payroll overview. No network, real accounts or production writes.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const code=await build({
 stdin:{contents:"export * from './modules/payroll/pilotProgressModel';export {payrollCycleForRelease} from './modules/payroll/payrollCycle';",resolveDir:process.cwd()},
 bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'fixture',setup(b){
   b.onResolve({filter:/services\/supabaseClient$/},()=>({path:'fixture',namespace:'fixture'}));
   b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const supabase={rpc:(...args)=>globalThis.rpc(...args)}'}));
 }}]});
const mod={exports:{}};
Function('module','exports','require',code.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url));
const {pilotSummary,pilotEligible,readPilotProgress,payrollCycleForRelease}=mod.exports;
const unit={id:'pilot',name:'Gootopia - SM MOA',canView:true,pilot:true,finance:{id:'pilot',mode:'shadow',canView:true}};
const procedures=['sss','philhealth','pagibig','bank','special_pay','1601_c','1604_c','2316'];
const pair=month=>['05','20'].map(day=>payrollCycleForRelease(month+'-'+day));
const fixture=month=>({scope:'pilot',mode:'shadow',today:'2031-05-12',month:month+'-01',procedures,proposal:null,linked:true,
  periods:pair(month).map(period=>({...period,run:{step:6,current:true,returned:false,version:1,matches:true,
    comparison:{lines:800,unresolved:0,differences:1,ready:true,hr:true,finance:true}}}))});
const month='2026-12',periods=pair(month),data=fixture(month);
const check=(d,u=unit)=>pilotSummary(u,periods[1],periods,d);
for(let year=2020;year<=2030;year++)for(let month=1;month<=12;month++){
 const key=year+'-'+String(month).padStart(2,'0');
 const cycles=pair(key);
 for(const picked of cycles){
   const check=pilotSummary(unit,picked,[cycles[1],cycles[0]],fixture(key));
   assert(check.pair);assert.equal(check.accepted,2);assert.deepEqual(check.cycles.map(c=>c.period),cycles);
 }
}
for(const u of [{...unit,id:'wrong'},{...unit,canView:false},{...unit,finance:null},{...unit,name:'Other'},{...unit,pilot:false}]){
 assert(!pilotEligible(u));assert.throws(()=>check(data,u));
}
for(const patch of [{scope:'other'},{mode:'live'},{month:'2026-01-01'},{periods:[]},{procedures:['bank','bank']},
 {procedures:['unsupported']},{linked:null},{proposal:{current:true,votes:3}},{today:'2026-02-29'},
 {periods:[data.periods[1],data.periods[0]]},{periods:[data.periods[0],data.periods[0]]}]){
 assert.throws(()=>check({...data,...patch}));
}
const base=data.periods[1].run;
const change=(patch)=>check({...data,periods:[data.periods[0],{...data.periods[1],run:{...base,...patch}}]});
for(const patch of [{step:7},{step:-1},{version:0},{comparison:undefined},{current:'true'},
 {returned:true},{comparison:{...base.comparison,unresolved:1}},{comparison:{...base.comparison,ready:false}}]){
 assert.throws(()=>change(patch));
}
for(const patch of [{current:false},{returned:true},...Array.from({length:6},(_,step)=>({step}))]){
 const out=change({...patch,comparison:null});assert.equal(out.accepted,1);assert(!out.pair);
}
for(const duty of ['finance','hr']){
 const out=change({comparison:{...base.comparison,[duty]:false}});assert.equal(out.accepted,1);
 assert.match(out.next,/acceptance/i);
}
assert(!change({matches:false}).pair);assert(!check({...data,linked:false}).pair);
assert.equal(check({...data,today:'2026-12-09'}).accepted,1);
assert.equal(check({...data,procedures:[]}).missing.length,8);
assert(!check({...data,proposal:{current:false,votes:2}}).reviewed);
assert(!check({...data,proposal:{current:true,votes:2},procedures:['sss']}).reviewed);
assert.match(check({...data,proposal:{current:true,votes:2}}).next,/separate authorization/);
for(const mode of ['off','live']){
 const out=check({...data,mode},{...unit,finance:{...unit.finance,mode}});
 assert.match(out.next,mode==='off'?/off/:/unit is live/);
}
const calls=[];let reply={data};
globalThis.rpc=(name,args)=>({abortSignal:async()=>{calls.push([name,args]);return reply;}});
const c=new AbortController();const read=()=>readPilotProgress(unit,periods[0],periods,c.signal);
assert((await read()).pair);
reply={error:{message:'private payroll diagnostic'}};await assert.rejects(read(),/Pilot checks unavailable/);
c.abort();await assert.rejects(read());
assert.equal(calls.length,2);
for(const row of calls)assert.deepEqual(row,['get_payroll_pilot_progress',{p_scope:'pilot',p_month:'2026-12-01'}]);
console.log('PASS 264 month selections, cross-year and leap dates, stale evidence, wrong unit or role, missing checks, blocked modes and read-only requests');
