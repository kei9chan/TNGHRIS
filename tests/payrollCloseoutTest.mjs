import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const bundle=await build({
  stdin:{contents:"export * from './modules/payroll/closeoutModel';export * from './modules/payroll/closeoutApi';",resolveDir:process.cwd()},
  bundle:true,format:'cjs',platform:'node',write:false,packages:'external',
  plugins:[{name:'fixture',setup(b){
    b.onResolve({filter:/services\/supabaseClient$/},()=>({path:'fixture',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const supabase={rpc:(...args)=>globalThis.rpc(...args)}'}));
  }}]
});
const mod={exports:{}};
Function('module','exports','require',bundle.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url));
const {summarize,permitted,submitEvidence,readCloseout,issue}=mod.exports;
const money=n=>(n/100).toFixed(2);
const day='2020-06-05',stamp='2020-06-05T02:00:00Z';
function fixture(due=100000,c=40000,p=30000){
  const row={employeeId:'e',employeeName:'Example',due:money(due),confirmed:money(c),pending:money(p),
    unpaid:money(due-c),available:money(due-c-p),complete:due===c};
  const attempt={employee_id:'e',bankChanged:false,scheduled_on:day,reissue_of:null};
  const attempts=[];
  if(c)attempts.push({...attempt,id:'ok',reference:'first',amount:money(c),status:'confirmed',lastEvent:1,events:[{id:1,status:'confirmed',occurred_on:day}]});
  if(p)attempts.push({...attempt,id:'wait',reference:'second',amount:money(p),status:'pending',lastEvent:0,events:[]});
  return {id:'v',scopeId:'u',name:'Gootopia - SM MOA',mode:'live',unitMode:'live',current:true,
    step:6,returned:false,version:2,from:'2020-05-11',to:'2020-05-25',payDate:day,loanPending:false,
    receipt:null,rows:[row],batch:{id:'b',closed:false,reference:'batch'},attempts,
    totals:{net:row.due,confirmed:row.confirmed,pending:row.pending,unpaid:row.unpaid},
    slips:[{employeeId:'e',visible:false,issuedAt:stamp}],canRelease:true,canRecordOutcome:true};
}
const s=w=>summarize(w,'v');
for(let i=0;i<=300;i++){
  const gross=101*i,paid=i%2?70*i:0,reserved=i%3?15*i:0;
  const r=s(fixture(gross,paid,reserved));
  assert.equal(r.net,r.available+r.pending+r.confirmed);
  assert.equal(r.available,gross-paid-reserved);
  assert.equal(r.ready,i===0);
}
const w=fixture(),partial=s(w);
assert.deepEqual([partial.net,partial.confirmed,partial.pending,partial.available],[100000,40000,30000,30000]);
assert(!partial.canComplete);assert.equal(partial.visible,0);assert.equal(partial.issued,1);
for(const patch of [{mode:'off'},{id:'wrong'},{name:'Other'},{rows:[]},{step:5},{returned:true},
  {version:null},{totals:{...w.totals,confirmed:'400.01'}},{totals:{...w.totals,unpaid:'300'}},
  {rows:[w.rows[0],w.rows[0]]},{rows:[{...w.rows[0],complete:true}]},{attempts:[]},
  {attempts:[w.attempts[0],{...w.attempts[1],employee_id:'other'}]},
  {slips:[{...w.slips[0],employeeId:'other'}]},{batch:null},{loanPending:true}]){
  assert.throws(()=>s({...w,...patch}));
}
const work={kind:'outcome',employee:'e',attempt:'wait'};
const v={reference:'stub',reason:'receipt checked',date:day,outcome:'confirmed',request:'test-request',amount:'300'};
assert.equal(issue(w,partial,work,v),'');
for(const change of [{date:'2099-12-01'},{date:'2020-05-01'},{reference:' a '},{reason:''},{outcome:'returned'},{request:''}]){
  assert(issue(w,partial,work,{...v,...change}));
}
const available={kind:'attempt',employee:'e'};
assert.equal(issue(w,partial,available,v),'');
for(const n of ['','-1','0','0.001','300.01','4000.00','3x','300.000','1e2']){
  assert(issue(w,partial,available,{...v,amount:n}));
}
const received=fixture(10000,10000,0);
assert(s(received).canComplete);assert(!s(received).done);
assert(s(fixture(0,0,0)).canComplete);
received.receipt={paidOn:day,recordedAt:stamp,amount:'100'};
assert(s(received).done);assert(!s(received).canComplete);
assert(s({...received,loanPending:true}).canComplete);
const returned=fixture(10000,0,0);
returned.attempts=[{...received.attempts[0],status:'returned',lastEvent:2,events:[...received.attempts[0].events,{id:2,status:'returned',occurred_on:day}]}];
returned.receipt=received.receipt;
assert(!s(returned).done);assert(!permitted(returned,s(returned),available));
const linked={...available,attempt:'ok'};
assert.equal(issue(returned,s(returned),linked,{...v,amount:'100'}),'');
const retry=fixture(10000,0,6000);
retry.attempts[0].reissue_of='ok';retry.attempts.push(returned.attempts[0]);
assert.equal(s(retry).rows[0].links[0].limit,4000);
assert(issue(retry,s(retry),linked,{...v,amount:'40.01'}));
for(const patch of [{mode:'shadow'},{unitMode:'off'},{canRelease:false,canRecordOutcome:false},{batch:{...w.batch,closed:true}}]){
  const bad={...w,...patch};
  for(const candidate of [work,available,{kind:'complete'},{kind:'open'}])assert(!permitted(bad,s(bad),candidate));
}
const stale={...w,current:false,canRelease:false};
assert(permitted(stale,s(stale),work));assert(!permitted(stale,s(stale),available));
let data,mutations=[],cancel=false,deny=false;
const ctrl=new AbortController();
globalThis.rpc=(name,args)=>{
  if(name==='get_payroll_closeout')return {abortSignal:async signal=>{
    assert.equal(args.p_run_id,'v');if(cancel)ctrl.abort();
    if(deny)return {error:{message:'sensitive failure'}};
    return {data:structuredClone(data)};
  }};
  mutations.push([name,args]);return Promise.resolve({data:'ok'});
};
const save=(source,task,value=v)=>submitEvidence(source,task,value,ctrl.signal);
for(const patch of [{version:3},{canRecordOutcome:false},{current:false},{scopeId:'new'}, {batch:{...w.batch,id:'next'}}]){
  data={...w,...patch};await assert.rejects(save(w,work));
}
deny=true;await assert.rejects(readCloseout('v',ctrl.signal),/unavailable/);deny=false;
data=w;await assert.rejects(save(w,{kind:'complete'}));assert.equal(mutations.length,0);
await save(w,work);
assert.deepEqual(mutations.pop(),['record_payroll_payment_outcome',{p_attempt_id:'wait',p_expected_event:0,p_status:'confirmed',
  p_occurred_on:day,p_reference:'stub',p_reason:'receipt checked',p_request_id:'test-request'}]);
const blank={...fixture(10000,0,0),batch:null};
data=blank;await save(blank,{kind:'open'});assert.deepEqual(mutations.pop(),['create_payroll_payment_batch',{p_run_id:'v',p_reference:'stub'}]);
data=returned;await save(returned,linked,{...v,amount:'100'});
assert.deepEqual(mutations.pop(),['prepare_payroll_payment_attempt',{p_batch_id:'b',p_employee_id:'e',p_amount:'100',p_reference:'stub',p_scheduled_on:day,p_reissue_of:'ok'}]);
data=fixture(10000,10000,0);await save(data,{kind:'complete'});
assert.deepEqual(mutations.pop(),['complete_payroll_payment_batch',{p_batch_id:'b',p_reference:'stub'}]);
data=w;cancel=true;await assert.rejects(save(w,work));assert.equal(mutations.length,0);
console.log('PASS 301 centavo balances, reserved funds, mixed and blocked states, receipt and slip independence, linked reissues, authorization and exact RPC payloads');
