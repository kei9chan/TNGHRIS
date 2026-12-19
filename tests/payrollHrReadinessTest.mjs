import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
const bundle=await build({entryPoints:['modules/payroll/hrReadiness.ts'],bundle:true,platform:'node',format:'cjs',write:false,
  plugins:[{name:'isolated',setup(b){
    b.onResolve({filter:/supabaseClient$/},()=>({namespace:'fixture',path:'test'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const supabase={rpc:(...args)=>globalThis.read(...args)}'}));
  }}]});
const m={exports:{}};
Function('module','exports','require',bundle.outputFiles[0].text)(m,m.exports,createRequire(import.meta.url));
const {buildChecklist,destination,loadChecklist,classify}=m.exports;
const unit={id:'u',name:'Test & demo',canView:true,canFinalize:true,pilot:true,views:['HR']};
const period={from:'2026-12-09',to:'2026-12-10',releaseDate:'2026-12-20'};
const a=period.from,b=period.to;
const day=(date,issues=[])=>({id:'a/b',name:'Example',date,ready:!issues.length,issues,schedule:'published'});
const data={scope:'u',from:a,to:b,payday:period.releaseDate,
  days:[day(a),day(b)],summary:{employees:1,blockedDays:0,totalDays:2,publishedDays:2,submittedVersions:0,payVisible:true,reviewedPayEmployees:1,canFinalize:true},
  sent:false,packages:[{id:'a/b',from:a,to:b,packageId:'approved',errors:[]}],conflicts:[],loans:[]};
const check=(d={},s={},u={})=>buildChecklist({...data,...d,summary:{...data.summary,...s}},{...unit,...u},period);
assert.equal(check().list.filter(c=>c.clear).length,8);
assert.equal(check({sent:true},{submittedVersions:1}).sent,true);
assert.equal(check({},{canFinalize:false}).finalizer,false);
assert.equal(check({},{},{canFinalize:false}).finalizer,false);
for(const u of [{pilot:false},{canView:false},{views:['Finance']},{id:'other'}])assert.throws(()=>check({},{},u));
for(const changes of [{sent:true},{to:a},{payday:a},{days:[day(a)]},{days:[day(b),day(b)]},
  {days:[day(a),day(b,['Missing punch'])]},{packages:[]},{packages:[{...data.packages[0],to:a}]},
  {packages:[{...data.packages[0],id:'other'}]},{conflicts:[{employeeId:'other',code:'pan_daily_rate'}]},
  {loans:[{id:'other',status:'Active',excess:false,record:'x'}]}])assert.throws(()=>check(changes));
const restricted=check({packages:null,conflicts:null,loans:null},{payVisible:false,reviewedPayEmployees:null});
assert.equal(restricted.list.filter(c=>c.restricted).length,4);
const empty=check({days:[],packages:null,conflicts:null,loans:null},{employees:0,totalDays:0,publishedDays:0,payVisible:false});
assert(!empty.list.some(c=>c.clear));
const issues=['Missing clock-out','OT approval incomplete','Missing or unpublished schedule','Employment start date missing','Approved salary source missing'];
const blocked=check({days:[day(a,issues),day(b,issues)]},{blockedDays:2,publishedDays:0});
assert.equal(blocked.affected,1);assert.equal(blocked.tasks.length,5);assert(blocked.tasks.every(t=>t.blocking&&t.dates.length===2));
assert.equal(classify('Punches missing — do not mark absent'),'attendance');
assert.equal(classify('Multiple leave records'),'leave');
const link=(category,items=blocked.tasks,date=b)=>destination(items.find(i=>i.category===category),date,unit,period);
assert.equal(link('attendance').state.day,b);assert.equal(link('leave').state.issue,1);
assert.equal(link('profile').path,'/employees/view/a%2Fb');
assert.equal(link('schedule').path,'/payroll/timekeeping?source=payroll&businessUnit=Test%20%26%20demo&employee=a%2Fb&week='+b);
assert.equal(link('pay').path,'/payroll/pay-packages?view=builder&employee=a%2Fb');
assert.throws(()=>link('attendance',blocked.tasks,'2026-12-07'));
const follow=check({packages:[{id:'a/b',from:a,to:a,packageId:null,future:b},{id:'a/b',from:b,to:b,packageId:'p',errors:['Choose tax treatment']}],
  conflicts:[{employeeId:'a/b',code:'pan_daily_rate'}],
  loans:[{id:'a/b',record:'loan',status:'Pending Finance approval',excess:false},{id:'a/b',record:'ok',status:'Active',excess:false}]});
assert.deepEqual(follow.tasks.map(t=>t.category).sort(),['benefits','dates','loans','pay']);
assert.equal(link('loans',follow.tasks,period.releaseDate).state.debt,'loan');
assert(follow.tasks.every(i=>!i.blocking));assert.equal(follow.r.blockedDays,0);
let calls=0;
globalThis.read=(name,params)=>({abortSignal:async signal=>{
  calls++;assert.equal(name,'get_payroll_hr_overview');
  assert.deepEqual(params,{p_scope:'u',p_from:a,p_to:b,p_payday:period.releaseDate});
  return {data};
}});
await loadChecklist(unit,period,new AbortController().signal);
await assert.rejects(loadChecklist({...unit,pilot:false},period,new AbortController().signal));
assert.equal(calls,1);
await assert.rejects(loadChecklist(unit,period,AbortSignal.abort()));
globalThis.read=()=>({abortSignal:async()=>({error:{message:'private payroll error'}})});
await assert.rejects(loadChecklist(unit,period,new AbortController().signal),/Incomplete payroll checks/);
delete globalThis.read;
console.log('PASS: eight checks, scope, access, grouped dates, correction links, incomplete responses, current handoff and read-only RPC');

