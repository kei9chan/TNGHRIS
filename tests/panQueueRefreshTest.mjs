import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source=readFileSync(new URL('../hooks/useAdditionalApprovals.ts',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const states=[];let id='first',taskError=false,panError=false,nteError=false,unexpected=false,delay;
const empty={data:[],error:null};
const boardTypes={PANRole:{BOD:'Board of Director'},PANStepStatus:{Approved:'Approved'}};
const boardModule={exports:{}};
const boardSource=readFileSync(new URL('../utils/panBoardApproval.ts',import.meta.url),'utf8');
vm.runInNewContext(ts.transpileModule(boardSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:boardModule.exports,require:()=>boardTypes});
const deps={
 react:{useRef:v=>({current:v}),useState:v=>{const i=states.length;states.push(v);return [v,x=>{states[i]=x;}];},useCallback:f=>f,useEffect(){}},
 '../types':boardTypes,
 '../utils/panBoardApproval':boardModule.exports,
 '../services/changeApprovalBatch':{fetchApprovalChangePreviews:async()=>[]},
 '../services/payPackageApprovalService':{fetchPendingPayPackageApprovals:async()=>[]},
 '../services/emailAccountDeletionService':{fetchEmailAccountDeletionWorkspace:async()=>({requests:[]})},
 '../services/offerApprovalService':{fetchPendingOfferApprovalIds:async()=>[]},
 '../services/assetApprovalService':{fetchMyAssetApprovalQueue:async()=>[]},
 '../services/benefitApprovalService':{fetchMyPendingBenefitApprovals:async()=>[]},
 '../services/actionableApprovalService':{fetchActionableApprovalTasks:async()=>{
  const value=id;if(taskError)throw new Error('Task refresh failed');
  if(delay){const promise=delay;delay=null;await promise;}
  return [{request_type:'pan',request_id:value},{request_type:'nte',request_id:'nte-test'}];
 }},
 '../services/supabaseClient':{supabase:{rpc:async()=>{if(unexpected)throw new Error('Network interrupted');return {data:[{id:'nte-test',recipient_name:'Test',created_at:'2026-09-14'}],error:nteError?{message:'NTE refresh failed'}:null};},from:table=>({
  select(){return this;},eq(){return this;},in(){return this;},order:async()=>table==='pans'?{data:[{id,employee_name:'Test',routing_steps:[{userId:'signer',role:'Board of Director',status:'Approved',timestamp:'2026-12-01T01:00:00Z'},{userId:'viewer',role:'Board of Director',status:'Pending'}]}],error:panError?{message:'PAN refresh failed'}:null}:empty,
 })}},
};
const exports={};vm.runInNewContext(code,{exports,require:name=>{assert.ok(name in deps);return deps[name];}});
const hook=exports.useAdditionalApprovals({id:'viewer'});
await hook.refreshAdditionalApprovals();assert.equal(states[1][0].id,'first');assert.equal(states[1][0].currentStep,'BOD approvals · 1 of 2');
taskError=true;await hook.refreshAdditionalApprovals();assert.equal(states[1][0].id,'first');assert.match(states[9],/Task refresh failed/);
taskError=false;panError=true;await hook.refreshAdditionalApprovals();assert.equal(states[1][0].id,'first');assert.match(states[9],/PAN refresh failed/);
panError=false;let release;delay=new Promise(resolve=>{release=resolve;});id='slow-old';
const old=hook.refreshAdditionalApprovals();id='newest';await hook.refreshAdditionalApprovals();release();await old;
assert.equal(states[1][0].id,'newest','Older response must not overwrite newer PAN queue');
assert.equal(states[9],null);assert.equal(states[10],false);
assert.equal(states[0][0].id,'nte-test');
nteError=true;await hook.refreshAdditionalApprovals();assert.equal(states[0][0].id,'nte-test');assert.match(states[9],/NTE refresh failed/);
nteError=false;unexpected=true;await hook.refreshAdditionalApprovals();assert.equal(states[1][0].id,'newest');assert.match(states[9],/Network interrupted/);assert.equal(states[10],false);
unexpected=false;await hook.refreshAdditionalApprovals();assert.equal(states[9],null);
console.log('PASS: PAN/NTE queues retained on errors; thrown network failure handled; loading completes; out-of-order refresh ignored.');
