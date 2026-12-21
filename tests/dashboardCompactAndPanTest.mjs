import assert from 'node:assert/strict';
import {build} from 'esbuild';
import Module,{createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {createClient} from '@supabase/supabase-js';
const root=fileURLToPath(new URL('../',import.meta.url));
globalThis.dashboardHarness={state:[],index:0,effects:[],deps:[]};
const h=globalThis.dashboardHarness;
let requestUrl;
globalThis.testClient=createClient('https://example.test','test-key',{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async(url)=>{requestUrl=String(url);return new Response(JSON.stringify([{id:'assigned-pan'}]),{status:200,headers:{'Content-Type':'application/json'}});}}});
const result=await build({stdin:{contents:"export * from './components/dashboard/AttendancePulse';export {ScheduleTask} from './modules/scheduleCompliance';export {default as Access} from './components/auth/AssignedPanAccess';",resolveDir:root,loader:'tsx'},bundle:true,jsx:'transform',tsconfigRaw:{compilerOptions:{jsx:'react'}},platform:'node',format:'cjs',write:false,plugins:[{name:'isolated-hooks',setup(b){
 b.onResolve({filter:/hooks\/useAuth$/},()=>({path:'auth',namespace:'session'}));
 b.onLoad({filter:/.*/,namespace:'session'},()=>({contents:"export const useAuth=()=>({user:{id:'manager-id'}});"}));
 b.onResolve({filter:/^react$|react-router-dom$|supabaseClient$|attendancePulse$/},a=>({path:a.path,namespace:'mock'}));
 b.onLoad({filter:/.*/,namespace:'mock'},a=>({loader:'js',contents:a.path==='react'?`
 const h=globalThis.dashboardHarness;
 export const useState=v=>{const i=h.index++;if(!(i in h.state))h.state[i]=v;return[h.state[i],v=>h.state[i]=typeof v==='function'?v(h.state[i]):v]};
 export const useEffect=(f,deps)=>{const i=h.index++;if(!h.deps[i]||deps.some((v,j)=>v!==h.deps[i][j])){h.deps[i]=deps;h.effects.push(f);}};
 export default {createElement:(type,props,...children)=>({type,props:{...props,children}})};
 `:a.path==='react-router-dom'?`export const Link='a';`:a.path.endsWith('supabaseClient')?`export const supabase=globalThis.testClient;export const retryTransientSupabaseRead=f=>f();`:`export const useAttendancePulse=()=>({});export const impactedSchedule=d=>'/schedule?date='+d;export const pulsePath=d=>'/pulse?date='+d;export const pulseLevel={normal:'Normal',attention:'Needs attention',critical:'Critical staffing risk'};export const pulseTone={normal:'green',attention:'amber',critical:'red'};`}));
}}]});
const mod=new Module(root+'compact-dashboard.cjs');mod.filename=root+'compact-dashboard.cjs';mod.paths=Module._nodeModulePaths(root);mod.require=createRequire(mod.filename);mod._compile(result.outputFiles[0].text,mod.filename);
const {PulseAccordion,ScheduleTask,Access}=mod.exports;
const reset=()=>{h.state=[];h.deps=[];h.effects=[];};
const render=(View,props)=>{h.index=0;return View(props);};
const effects=()=>{for(const f of h.effects.splice(0))f();};
const nodes=t=>!t||typeof t!=='object'?[]:[t,...Object.values(t.props||{}).flatMap(v=>Array.isArray(v)?v.flatMap(nodes):nodes(v))];
const data={pending:0,attention:0,severity:'normal',concerns:[],rows:[],scope:'Company-wide',date:'2026-09-10'};
let tree=render(PulseAccordion,{data});effects();assert.equal(nodes(tree).find(n=>n.type==='button').props['aria-expanded'],false);assert.ok(!nodes(tree).some(n=>n.props?.id==='dashboard-pulse-details'));
nodes(tree).find(n=>n.type==='button').props.onClick();tree=render(PulseAccordion,{data});assert.equal(nodes(tree).find(n=>n.type==='button').props['aria-expanded'],true);
const issue={...data,pending:1};render(PulseAccordion,{data:issue});effects();tree=render(PulseAccordion,{data:issue});assert.equal(nodes(tree).find(n=>n.type==='button').props['aria-expanded'],true);
nodes(tree).find(n=>n.type==='button').props.onClick();assert.equal(nodes(render(PulseAccordion,{data:issue})).find(n=>n.type==='button').props['aria-expanded'],false);
render(PulseAccordion,{data});effects();assert.equal(nodes(render(PulseAccordion,{data})).find(n=>n.type==='button').props['aria-expanded'],false);
reset();assert.equal(nodes(render(PulseAccordion,{data:issue})).find(n=>n.type==='button').props['aria-expanded'],true,'Refresh with pending reports opens details');
// The scoped loader passes the selected week to ScheduleTaskCard. Exercise both.
const selected={managerId:'manager-id',required:1,remaining:1,completed:0,percentage:0,exempt:0,week:'2026-09-14',deadline:'2026-09-12T15:59:00Z',status:'Due Tomorrow',hr:true,employees:[]};
const originalRpc=globalThis.testClient.rpc;
const listeners=new Map();
globalThis.window={addEventListener:(event,fn)=>listeners.set(event,fn),removeEventListener:event=>listeners.delete(event)};
async function schedule(task){
  reset();
  let request;
  globalThis.testClient.rpc=async(name,args)=>{request={name,args};return {data:task,error:null};};
  const props={week:task.week,manager:task.managerId};
  assert.equal(render(ScheduleTask,props).props.role,'status');
  const cleanup=h.effects[0]();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(request,{name:'get_schedule_compliance',args:{p_week:task.week,p_manager:task.managerId}});
  const card=render(ScheduleTask,props);
  cleanup();
  assert.equal(listeners.size,0);
  return nodes(card.type(card.props));
}
const urgent=await schedule(selected);
assert.match(urgent.find(n=>n.props?.id==='schedule-task').props.className,/border-red-/);
assert.ok(urgent.some(n=>n.props?.children?.includes('Due Tomorrow')));
const action=urgent.find(n=>n.props?.children?.includes('Complete this week’s schedules'));
assert.match(action.props.className,/bg-violet-600/);
assert.equal(action.props.to,'/payroll/timekeeping?week=2026-09-14&manager=manager-id');
for(const hr of [true,false]){
  const completed={...selected,hr,remaining:0,completed:1,percentage:100,status:'Completed'};
  for(const publication of ['Draft','Published']){
    const view=await schedule({...completed,employees:[{id:'sample',complete:true,exempt:false,publication}]});
    assert.ok(!view.some(n=>n.props?.children?.includes('Complete this week’s schedules')));
    assert.equal(view.some(n=>n.props?.children?.includes('Review & publish this week')),publication==='Draft');
    assert.equal(view.some(n=>n.props?.children?.includes('Published')),publication==='Published');
    assert.equal(view.some(n=>n.props?.children?.includes('Schedule Compliance')),hr);
  }
}
globalThis.testClient.rpc=originalRpc;
delete globalThis.window;
reset();render(Access,{userId:'manager-id',requestId:null,children:{type:'authorized'}});effects();await new Promise(r=>setImmediate(r));
assert.equal(new URL(requestUrl).searchParams.get('or'),'(employee_id.eq.manager-id,routing_steps.cs.[{"userId":"manager-id"}])','JSONB filter must not serialize as PostgreSQL object array');
assert.equal(render(Access,{userId:'manager-id',requestId:null,children:{type:'authorized'}}).type,'authorized');
console.log('PASS: normal/pending accordion defaults, manual toggles, refresh defaults, urgent schedule styling, purple action, real Supabase JSONB request serialization');
