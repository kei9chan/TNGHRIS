import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {createRequire} from 'node:module';

const result=await build({stdin:{contents:"export * from './modules/payroll/overviewModel'; export * from './modules/payroll/overviewRead'; export {Role} from './types'; export {NAV_LINKS, PAYROLL_OVERVIEW_UNITS} from './constants';",resolveDir:process.cwd()},
 bundle:true,platform:'node',format:'cjs',write:false,plugins:[{name:'isolated-data',setup(b){
   b.onResolve({filter:/services\/supabaseClient$/},()=>({path:'stub',namespace:'stub'}));
   b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:'export const supabase={rpc:(...args)=>globalThis.rpc(...args)}'}));
 }}]});
const mod={exports:{}};
Function('module','exports','require',result.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url));
const m=mod.exports, R=m.Role;
const links=m.NAV_LINKS.find(l=>l.name==='Payroll').children;
const [pilot]=m.PAYROLL_OVERVIEW_UNITS;
assert.equal(links[0].path,pilot?'/payroll/overview':'/payroll/access');
assert(links.some(l=>l.path==='/payroll/access'));
if(!pilot){
  assert(!m.inAudience({role:R.BOD}));
  assert(!links.some(l=>l.path==='/payroll/overview'));
  console.log('PASS: disabled pilot restores classic navigation.');
  process.exit(0);
}
const person={role:R.HRManager,roles:[R.FinanceStaff,R.BOD]};
const time=[{id:'a',canView:true,name:pilot,canFinalize:true},{id:'b',canView:true,name:'Other'},{id:'c',canView:false,name:'Not accessible'}];
const gross=[{id:'a',canView:true,canPrepare:true}];
const access={isSelf:true,scopes:[{id:'org',kind:'organization'}],myGrants:[{scopeId:'org',permission:'approve_bod'}]};
const check=(who=person,t=time,g=gross,a=access)=>m.availableUnits(who,t,g,a);
assert.deepEqual(check().map(s=>s.id),['a','b']);
assert.deepEqual(check().map(s=>s.pilot),[true,false]);
assert.deepEqual(check()[0].views,['HR','BOD','Finance']);
assert.deepEqual(check({role:R.Employee}),[]);
assert.deepEqual(check(person,time,[],access)[0].views,['HR']);
assert.deepEqual(check(person,time,[],{...access,isSelf:false}),[]);
assert.deepEqual(check(person,time,gross,{...access,myGrants:[{scopeId:'group',permission:'approve_bod'}]})[0].views,['HR','Finance']);
assert.equal(check(person,[...time,{...time[0],id:'copy'}])[0].pilot,false);
assert.deepEqual([0,1,2,3,4,5,6,-1].map(m.reviewer),['HR','HR','HR','Finance','BOD','BOD',null,null]);
const s={scope:'a',from:'2026-10-11',to:'2026-10-25'};
const ticket={id:'example',scopeId:'a',from:s.from,to:s.to,current:true,paid:false,returned:false,canAct:true,mode:'shadow',step:3};
assert(m.actionable(ticket));
for(const change of [{step:6},{paid:true},{mode:'off'},{current:false},{returned:true},{canAct:false},{canAct:undefined}]){
 assert.equal(m.actionable({...ticket,...change}),false);
}
assert(!m.sameCutoff({...ticket,scopeId:'b'},s));
assert(!m.sameCutoff({...ticket,from:'2026-10-12'},s));
const r={employees:2,totalDays:30,publishedDays:30,blockedDays:0,submittedVersions:0,issues:[]};
assert.match(m.attendanceSummary(r).title,/Ready/);
assert.match(m.attendanceSummary({...r,submittedVersions:1}).title,/Sent/);
assert.match(m.attendanceSummary({...r,blockedDays:1,submittedVersions:1}).title,/attention/);
assert.match(m.financeSummary({},0,false).title,/Waiting/);
assert.match(m.financeSummary({packageId:'t'},0,true).title,/recheck/);
assert.match(m.financeSummary({packageId:'t',grossId:'g'},1,true).title,/Gross/);
assert.match(m.financeSummary({packageId:'t',netId:'n'},1,false).detail,/unavailable/);
const storage=new Map();storage.getItem=storage.get.bind(storage);storage.setItem=storage.set.bind(storage);
assert(m.commitSelection(storage,'1',s));assert.equal(storage.size,1);
assert(!m.commitSelection(storage,'2',{...s,to:'2026-11-31'}));
assert(!m.commitSelection({setItem:()=>{throw Error()}},'2',s));
storage.set(m.preferenceKey('1'),JSON.stringify({...s,classic:true}));
assert(m.readPreference(storage,'1').classic);assert(!m.readPreference(storage,'2').classic);
const signal=new AbortController().signal;
const db={get_payroll_time_context:{scopes:time},get_payroll_gross_context:{scopes:gross},get_payroll_access_context:access,
 get_normal_payroll_periods:[{...s,releaseDate:'2026-11-05'}],get_payroll_home_readiness:r,
 get_payroll_handover_queue:[{scopeId:'b',packageId:'other'},{scopeId:'a',packageId:null}]};
const calls=[];
globalThis.rpc=(name,args)=>({abortSignal:async sig=>{
  assert.equal(signal,sig);calls.push(name);
  if(name==='get_payroll_workspace_approvals')return {data:args.p_offset===0?
    {items:[{...ticket,scopeId:'b'}],hasMore:true,nextOffset:50}:{items:[{...ticket,actions:['private']}],hasMore:false}};
  assert(Object.hasOwn(db,name),'unexpected call '+name);
  return {data:db[name]};
}});
assert.deepEqual(await m.loadUnits(person,signal),check());
assert.equal((await m.loadHandoff(s,signal)).packageId,null);
assert.equal((await m.loadReadiness(s,signal)).employees,2);
assert.equal((await m.loadPeriods('a',2026,signal)).length,1);
const items=await m.loadApprovals(s,signal);assert.equal(items.length,1);
assert.equal(items[0].scopeId,'a');assert(!('actions' in items[0]));
assert.equal(calls.length,8);
db.get_payroll_home_readiness={};await assert.rejects(m.loadReadiness(s,signal));
db.get_payroll_handover_queue=[];await assert.rejects(m.loadHandoff(s,signal));
globalThis.rpc=()=>({abortSignal:async()=>({error:{message:'private diagnostic'}})});
await assert.rejects(m.loadUnits(person,signal),/Payroll check unavailable/);
delete globalThis.rpc;
const app=readFileSync('App.tsx','utf8');
for(const path of ['overview','access','run','ready','approvals','payments','pay-packages','attendance-readiness']){
 assert(app.includes('path="'+path+'" element={<ProtectedRoute>'),path);
}
console.log('PASS: scoped duties, pilot isolation, six stages, cutoff and handoff states, classic fallback, read-only calls, pagination, failed checks and existing routes.');
