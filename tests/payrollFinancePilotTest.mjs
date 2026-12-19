import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';

const bundle=await build({
  stdin:{contents:"export * from './modules/payroll/financePilot';export {default as Draft} from './modules/payroll/FinanceDraft';export {default as Inbox} from './modules/payroll/FinanceInbox';",resolveDir:process.cwd()},
  bundle:true,format:'cjs',platform:'node',write:false,packages:'external',
  plugins:[{name:'fixture',setup(b){
    b.onResolve({filter:/services\/supabaseClient$/},()=>({path:'fixture',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const supabase={rpc:(...args)=>globalThis.rpc(...args)}'}));
  }}]
});
const mod={exports:{}};
Function('module','exports','require',bundle.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url));
const m=mod.exports;
const p={from:'2026-11-26',to:'2026-12-10',releaseDate:'2026-12-20'};
const t={...p,id:'t',version:1};
const unit={id:'u',name:'Pilot',views:['Finance'],pilot:true,finance:{id:'u',mode:'shadow',canView:true,canCalculate:true,timePackages:[t]}};
const r={mode:'shadow',totalDays:15,publishedDays:15,blockedDays:0,employees:1,submittedVersions:1,payVisible:true};
const h={scopeId:'u',version:1,packageId:'t',grossId:'g',netId:'n',submittedAt:'2026-12-11T01:15:00Z'};
const employee={employeeId:'e',employeeName:'Fixture',lines:[]};
const g={...p,id:'g',current:true,timePackageId:'t',version:1,result:{gross:'15000.00',employees:[employee]}};
const n={...p,id:'n',current:true,grossId:'g',payDate:p.releaseDate,version:2,
  result:{employees:[employee],gross:'15000',net:'12771.30',deductions:'2228.70',employer:'1800',employerTotalCost:'16800'}};
const approval={scopeId:'u',id:'a',stage:'HR validation',current:true,mode:'shadow',returned:false,source:{...p,payDate:p.releaseDate,version:2}};
const db={get_payroll_calculation_preflight:{issues:[]},get_payroll_gross_run:g,get_payroll_net_run:n,get_normal_payroll_approval:null,
  get_automatic_payroll_inputs:{issues:[{...employee,items:[{code:'benefit_tax',message:'Confirm meal allowance tax'}]}]}};
const controller=new AbortController();
const calls=[];
let fail='';
globalThis.rpc=(name,args)=>({abortSignal:async signal=>{
  assert.equal(signal,controller.signal);
  assert(Object.hasOwn(db,name));
  calls.push(name);
  if(name==='get_payroll_calculation_preflight')assert.deepEqual(args,{p_scope:'u',p_from:p.from,p_to:p.to});
  else assert.equal(args.p_run_id||args.p_net_id||args.p_gross_id,name.includes('gross')||name.includes('automatic')?'g':'n');
  return name===fail?{error:{message:'Private diagnostic'}}:{data:db[name]};
}});
const load=(row=h,ready=r,u=unit)=>m.financeSnapshot(u,p,row,ready,controller.signal);
const url=new URL(m.financePath('u',p,h),'https://example.org').searchParams;
assert(m.matchesRoute(url,'u',p,t));
for(const key of ['unit','from','to','payday','attendance','version']){
  const bad=new URLSearchParams(url);bad.set(key,'other');assert(!m.matchesRoute(bad,'u',p,t));
}
for(const change of [{scopeId:'other'},{version:2},{packageId:'other'},{grossId:null}])await assert.rejects(load({...h,...change}));
for(const change of [{mode:'live'},{blockedDays:1},{submittedVersions:0},{publishedDays:14},{payVisible:false}])await assert.rejects(load(h,{...r,...change}));
for(const change of [{pilot:false},{views:['HR']},{finance:{...unit.finance,canView:false}},{finance:{...unit.finance,timePackages:[t,{...t,id:'next',version:2}]}}])
  await assert.rejects(load(h,r,{...unit,...change}));
assert.equal(calls.length,0);
const result=await load();
assert.equal(result.net.total,'12771.30');
assert.equal(result.gross.version,1);
assert(!JSON.stringify(result).includes('Fixture'));
assert.deepEqual(calls.sort(),['get_normal_payroll_approval','get_payroll_calculation_preflight','get_payroll_gross_run','get_payroll_net_run']);
for(const change of [{current:false},{id:'other'},{timePackageId:'old'},{to:p.from}]){
  db.get_payroll_gross_run={...g,...change};const d=await load();assert(d.stale && !d.net && !d.gross);
}
db.get_payroll_gross_run=g;
for(const change of [{id:'other'},{current:false},{grossId:'old'},{payDate:p.to},{from:p.to},{result:{...n.result,net:null}},{result:{...n.result,gross:'15001'}}]){
  db.get_payroll_net_run={...n,...change};const d=await load();assert(d.stale && !d.net);
}
db.get_payroll_net_run=n;
db.get_normal_payroll_approval=approval;assert.equal((await load()).approval.id,'a');
db.get_normal_payroll_approval={...approval,scopeId:'other'};assert(!(await load()).net);
db.get_normal_payroll_approval={...approval,returned:true};assert((await load()).stale);
db.get_normal_payroll_approval=null;
const blocked=await load({...h,netId:null});
assert.equal(blocked.issues[0].code,'benefit_tax');
assert.equal(m.issueAction(blocked.issues[0]).url,'/payroll/pay-packages?employee=e&view=builder');
assert.equal(m.issueAction({code:'attendance_details'}).owner,'HR');
const render=(component,props)=>renderToStaticMarkup(React.createElement(MemoryRouter,null,React.createElement(component,props)));
const inbox=render(m.Inbox,{unit,period:p,h:{...h,netId:null},r,check:{value:blocked}});
assert.match(inbox,/Net pay is on hold/);assert.match(inbox,/Pay package reviewer/);assert.match(inbox,/9:15/);
const props={unit:'Pilot',period:p,mode:'shadow',attendance:1,gross:g,net:n,issues:[],finance:true};
const draft=render(m.Draft,props);
assert.match(draft,/12,771.30/);assert.match(draft,/Review submission/);assert.match(draft,/HR validation/);
assert.doesNotMatch(draft,/Send v2/);
for(const change of [{approval},{hold:'Receipts'},{wait:true},{issues:blocked.issues}])
  assert.doesNotMatch(render(m.Draft,{...props,...change}),/Review submission/);
fail='get_payroll_gross_run';await assert.rejects(load(),/Finance check unavailable/);
controller.abort();await assert.rejects(load(),/Cancelled/);
delete globalThis.rpc;
console.log('PASS Finance inbox and review, read-only calls, restricted access, handoff and draft identity, stale and returned versions, blocked inputs, recipients and cancellation.');

