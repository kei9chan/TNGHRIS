import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

// Render the actual decision form with the shared Button. Its default is
// type=button, so a missing explicit submit type silently breaks approval.
const page=readFileSync('modules/payroll/ApprovalsPage.tsx','utf8');
const form=page.match(/<form[^>]*[\s\S]*?<\/form>/g)?.find(v=>v.includes("action('approve')"));
assert.ok(form);
const bundle=await build({
  stdin:{loader:'tsx',contents:`
    import React from 'react';
    import Button from './components/ui/Button';
    import {approvalStages} from './modules/payroll/approvals';
    export * from './modules/payroll/approvalTracking';
    export {TrackingCard} from './modules/payroll/ApprovalTracker';
    export function Decision({run,busy,reason}){
      const input='',action=()=>{},setReason=()=>{};
      return (${form});
    }
  `,resolveDir:process.cwd()},
  bundle:true,format:'cjs',platform:'node',write:false,packages:'external',loader:{'.css':'empty'},
  plugins:[{name:'fixture',setup(b){
    b.onResolve({filter:/services\/supabaseClient$|hooks\/useAuth$/},()=>({path:'fixture',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const useAuth=()=>({}),supabase={rpc:(...args)=>globalThis.rpc(...args)}'}));
  }}]
});
const mod={exports:{}};
Function('module','exports','require',bundle.outputFiles[0].text)(mod,mod.exports,createRequire(import.meta.url));
const m=mod.exports;
const s={scope:'pilot',from:'2026-11-26',to:'2026-12-10'};
const t={scopeId:s.scope,from:s.from,to:s.to,kind:'regular',id:'v',step:3,stage:'Finance authorization',
  current:true,returned:false,paid:false,mode:'shadow',version:2,canAct:true};
const older={...t,id:'prior',version:1,returned:true,canAct:false};
assert.equal(m.chooseVersion([older,t],'shadow'),t);
assert.equal(m.chooseVersion([older,t],'shadow','prior'),older);
assert.equal(m.chooseVersion([t],'shadow','denied'),undefined);
assert.equal(m.chooseVersion([{...t,kind:'special'}],'shadow'),undefined);
const now=Date.parse('2026-12-16T07:10:00Z');
const ago=n=>new Date(now-n*60000).toISOString();
const action=step=>({at:ago(127-step),step,actor:'Person '+step,action:'approve',reason:''});
const data={...s,mode:'shadow',name:'Gootopia - SM MOA',checkedAt:ago(0),coverage:[3,1,1,2],reviewers:{count:1,names:['Sample Reviewer']},
  run:{...t,active:true,submittedBy:'Finance',submittedAt:ago(300),actions:[0,1,2].map(action),employees:12,
    gross:'240000',deductions:'30000',net:'210000'}};
const render=(d)=>renderToStaticMarkup(React.createElement(m.TrackingCard,{data:d,now,userId:'user',open:()=>{}}));
const test=m.checkTracking(s,t,data);
assert.equal(m.elapsed(m.waitingSince(test.run),now),'2h 5m');
assert.equal(m.elapsed(ago(0),now),'less than a minute');
assert.equal(m.elapsed(ago(1500),now),'1d 1h');
assert.deepEqual(m.warnings(test),[]);
assert.equal(m.warnings({...test,coverage:[3,1,1,1]})[0],'second board member');
for(const update of [{scope:'other'},{from:'2026-11-27'},{to:'2026-12-11'},{name:'Other'},{coverage:[1]}, {run:null}]){
  assert.throws(()=>m.checkTracking(s,t,{...data,...update}));
}
for(const patch of [{id:'x'},{step:4},{canAct:false},{mode:'live'},{current:false},{version:3},{returned:true},{paid:true},
  {actions:[action(0),action(0),action(2)]},{actions:[]},{submittedAt:'invalid'}]){
  assert.throws(()=>m.checkTracking(s,t,{...data,run:{...data.run,...patch}}));
}
for(let step=0;step<6;step++){
  const run={...data.run,step,actions:Array.from({length:step},(_,i)=>action(i))};
  const html=render(m.checkTracking(s,{...t,step},{...test,run}));
  const buttons=(busy,reason)=>renderToStaticMarkup(React.createElement(m.Decision,{run,busy,reason})).match(/<button[^>]*>/g);
  const [approve,back]=buttons(false,'');
  assert.match(approve,/type="submit"/);
  assert.doesNotMatch(approve,/ disabled=/);
  assert.match(back,/type="button"/);
  assert.match(back,/ disabled=/);
  assert.doesNotMatch(buttons(false,'Review leave')[1],/ disabled=/);
  assert.ok(buttons(true,'Review leave').every(b=>b.includes(' disabled=')));
  assert.ok(html.includes('Step '+(step+1)+' of 6'));
  assert.equal(html.match(/aria-current="step"/g).length,1);
  assert.ok(html.includes('In 15 min') && html.includes('Your decision') && html.includes('210,000.00'));
  assert.equal(m.waitingSince(run),step?ago(128-step):ago(300));
}
assert.ok(!render({...data,run:{...data.run,canAct:false}}).includes('Remind me'));
const setup=m.checkTracking(s,undefined,{...data,run:null,coverage:[0,0,0,1]});
assert.equal(m.warnings(setup).length,4);
assert.match(render(setup),/Before submission/);
assert.doesNotMatch(render(setup),/210,000|Sample Reviewer|Remind me/);
for(const [patch,title] of [
  [{current:false},'Inputs changed'],
  [{returned:true,actions:[...data.run.actions,{...action(3),action:'return',reason:'Check leave &amp; <script>'}]},'Returned by Person 3'],
  [{step:6,actions:[0,1,2,3,4,5].map(action)},'All six approvals recorded'],
  [{step:6,actions:[0,1,2,3,4,5].map(action),paid:true},'Payment recorded']
]){
  const run={...data.run,...patch,active:false,canAct:false};
  const html=render(m.checkTracking(s,{...t,...patch,canAct:false},{...data,run}));
  assert.ok(html.includes(title));
  assert.doesNotMatch(html,/Your decision|In 15 min|Waiting |<script>/);
  if(run.returned)assert.match(html,/Check leave/);
}
const values=new Map();
globalThis.localStorage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
const key=m.reminderKey('reviewer',t);
assert.equal(m.saveDue(key,now),true);
assert.equal(m.readDue(key),now);
assert.equal(m.readDue(m.reminderKey('other',t)),0);
assert.equal(m.readDue(m.reminderKey('reviewer',{...t,step:4})),0);
assert.equal(m.readDue(m.reminderKey('reviewer',older)),0);
assert.equal(m.saveDue(key,0),true);
assert.equal(values.size,0);
globalThis.localStorage={setItem:()=>{throw Error('blocked')}};
assert.equal(m.saveDue(key,now),false);
const ctrl=new AbortController();
let count=0;
globalThis.rpc=(name,args)=>{
  count++;
  assert.equal(name,'get_payroll_review_tracker');
  assert.deepEqual(args,{p_scope:s.scope,p_from:s.from,p_to:s.to,p_run_id:t.id});
  return {abortSignal:async signal=>{assert.equal(signal,ctrl.signal);return {data}}};
};
assert.equal(await m.readTracking(s,t,ctrl.signal),data);
await assert.rejects(m.readTracking(s,older,AbortSignal.abort()));
await assert.rejects(m.readTracking({...s,to:'invalid'},t,ctrl.signal));
await assert.rejects(m.readTracking(s,{...t,scopeId:'other'},ctrl.signal));
assert.equal(count,1);
globalThis.rpc=()=>({abortSignal:async()=>{ctrl.abort();return {data}}});
await assert.rejects(m.readTracking(s,t,ctrl.signal));
console.log('PASS scoped approval reads, revision selection, six stages, history, elapsed time, missing assignments, restrictions and isolated reminders');
