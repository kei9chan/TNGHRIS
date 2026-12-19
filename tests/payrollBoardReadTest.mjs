import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';

const bundle=await build({
  stdin:{contents:"export * from './modules/payroll/boardRead';export {Role} from './types';export {ticketFor} from './modules/payroll/boardModel'",resolveDir:process.cwd()},
  bundle:true,format:'cjs',platform:'node',write:false,packages:'external',
  plugins:[{name:'fixture',setup(b){
    b.onResolve({filter:/services\/supabaseClient$/},()=>({path:'fixture',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const supabase={rpc:(...args)=>globalThis.rpc(...args)}'}));
  }}]
});
const mod={exports:{}};
Function('module','exports','require',bundle.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url));
const m=mod.exports;
const bod={role:m.Role.BOD};
const unit={id:'u',canView:true,name:'Gootopia - SM MOA'};
const t={id:'current',mode:'shadow',step:5,scopeId:'u',current:true,canAct:true,paid:false,returned:false,stage:'BOD approval 2 of 2'};
const now='2026-11-01T00:00:00Z';
const actions=n=>Array.from({length:n},(_,step)=>({at:now,action:'approve',actor:'Reviewer '+step,step}));
const source={kind:'regular',version:2,from:'2026-10-11',to:'2026-10-25',payDate:'2026-11-05',net:'99.75',deductions:'0.25',gross:'100',
  employees:[{employeeId:'employee',employeeName:'Example',net:'99.75',deductions:'0.25',gross:'100'}]};
const run={...t,source,actions:actions(5)};
const last={...t,id:'prior',canAct:false,step:6,stage:'Approved',actions:actions(6),source:{...source,version:1,
  from:'2026-09-11',to:'2026-09-25',payDate:'2026-10-05'}};
const tracker={name:unit.name,scope:'u',mode:'shadow',from:source.from,to:source.to,checkedAt:now,
  coverage:[1,1,1,2],reviewers:{count:1,names:['Test']},
  run:{...t,version:2,employees:1,submittedAt:now,net:source.net,gross:'100',deductions:'0.25',active:true,actions:run.actions}};
const fixture={
  get_payroll_time_context:{scopes:[unit]},
  get_payroll_gross_context:{scopes:[{...unit,mode:'shadow'}]},
  get_payroll_access_context:{isSelf:true,scopes:[],myGrants:[{scopeId:'u',permission:'approve_bod'}]},
  get_payroll_review_tracker:tracker,
  get_payroll_workspace_approvals:{items:[m.ticketFor(last)],hasMore:false},
};
const log=[];
let db,abort;
function reset(){
  db=structuredClone({...fixture,prior:last,current:run});
  log.length=0;abort=new AbortController();
}
globalThis.rpc=(name,args)=>({abortSignal:async(signal)=>{
  log.push(name);
  assert.equal(signal,abort.signal);
  if(name==='get_payroll_approval'){
    if(args.p_run_id==='prior'&&db.deny)return {error:{message:'Sensitive failure'}};
    if(db.cancel)abort.abort();
    return {data:db[args.p_run_id]};
  }
  if(name==='get_payroll_workspace_approvals'){
    assert.deepEqual(args,{p_scope:'u',p_from:'2026-09-11',p_to:'2026-09-25',p_offset:0});
    if(db.failPrior)return {error:{message:'Sensitive error'}};
  }
  if(name==='get_payroll_review_tracker')assert.deepEqual(args,{p_scope:'u',p_from:source.from,p_to:source.to,p_run_id:run.id});
  assert.ok(Object.hasOwn(fixture,name),'Unexpected RPC '+name);
  return {data:db[name]};
}});
const read=()=>m.readBoard(bod,run,abort.signal);
const confirm=()=>m.recheckBoard(bod,run,abort.signal);
reset();
assert.deepEqual(await m.boardTotal(m.ticketFor(run),abort.signal),{name:unit.name,count:1,net:9975});
assert.deepEqual(log,['get_payroll_review_tracker']);
reset();
const result=await read();
assert.equal(result.comparison.version,1);assert.equal(result.delta,0);
assert.ok(!JSON.stringify(result).includes('sourceRef'));
reset();
await confirm();
assert.equal(log[0],'get_payroll_approval');
assert.ok(log.every(name=>name.startsWith('get_')));
for(const patch of [{kind:'special'},{scopeId:'x'},{step:4},{current:false},{returned:true},{mode:'live'}]){
  reset();Object.assign(db.get_payroll_workspace_approvals.items[0],patch);
  assert.equal((await read()).comparison,null);
  assert.ok(!log.includes('get_payroll_approval'));
}
for(const change of [
  ()=>{db.prior.actions.pop()},()=>{db.prior.id='wrong'},()=>{db.prior.source.net='0.00'},
  ()=>{db.prior.source.version=2},()=>{db.prior.source.from='2026-09-12'},()=>{db.deny=true},
  ()=>{db.failPrior=true},()=>{db.get_payroll_workspace_approvals.items.push({...m.ticketFor(last),id:'duplicate'})}
]){
  reset();change();
  const r=await read();assert.equal(r.comparison,null);
  assert.equal(r.current.net,9975);assert.equal(r.delta,null);
  assert.doesNotMatch(r.message,/Sensitive/);
}
for(const change of [
  ()=>{db.get_payroll_access_context.isSelf=false},()=>{db.get_payroll_access_context.myGrants=[]},
  ()=>{db.get_payroll_time_context.scopes.push({...unit,id:'duplicate'})},
  ()=>{db.get_payroll_gross_context.scopes[0].mode='live'},()=>{db.get_payroll_time_context.scopes[0].canView=false},
  ()=>{db.get_payroll_review_tracker.run.active=false},()=>{db.get_payroll_review_tracker.run.canAct=false},
  ()=>{db.get_payroll_review_tracker.run.employees=2},()=>{db.get_payroll_review_tracker.scope='other'},
  ()=>{db.get_payroll_review_tracker.run.net='99.74'}
]){
  reset();change();await assert.rejects(read());await assert.rejects(confirm());
}
for(const patch of [{source:{...source,net:'98'}},{step:6},{canAct:false},{paid:true},{returned:true},{current:false},{actions:[]}]){
  reset();Object.assign(db.current,patch);await assert.rejects(confirm());
}
reset();db.cancel=true;await assert.rejects(confirm());
reset();db.cancel=true;await assert.rejects(read());
reset();
for(const user of [{role:m.Role.FinanceStaff},{role:m.Role.HRManager},{role:m.Role.Admin}]){
  await assert.rejects(m.readBoard(user,run,abort.signal));
  await assert.rejects(m.recheckBoard(user,run,abort.signal));
}
assert.equal(log.length,0);
console.log('PASS board-only scope, summary-only inbox, authorized previous approval, access loss, source changes, stale decisions, cancellations and no writes');
