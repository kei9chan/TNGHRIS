// Exercise the production SQL and both projections without a live HRIS session.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {monitorFixture,id,as,rpc} from './fixtures/nteMonitor.mjs'

const built=await build({stdin:{contents:"export * from './modules/nte/casePipeline'; export {pipelineRows,filtered,matchIncidents,blank} from './components/dashboard/nte/model'",resolveDir:process.cwd()},write:false,platform:'node',format:'esm',bundle:true,
  plugins:[{name:'isolate',setup(b){
    b.onResolve({filter:/services\/supabaseClient$/},()=>({path:'stub',namespace:'fixture'}))
    b.onLoad({namespace:'fixture',filter:/.*/},()=>({contents:'export const supabase={};'}))
  }}]})
const {pipeline,bucketFor,projectCases,pipelineRows,filtered,matchIncidents,blank}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].contents).toString('base64'))
assert.deepEqual(pipeline.map(([,name])=>name),[
 'Incident Report','NTE for Approval','NTE Served','HR Review (Response)','Scheduled Hearing',
 'BOD/GM Approval','NOD Drafted (On Hold)','Pending Resolution','Resolution Acknowledgement','Closed'
])
const dates='2026-12-17T09:00:00+08:00'
const scenarios=[
 ['nte-for-approval',{status:'PendingApproval'}],['nte-for-approval',{status:'Draft'}],
 ['awaiting-service',{status:'Approved'}],['awaiting-service',{status:'Issued'}],
 ['awaiting-service',{personal:true,limited:true}],['nte-sent',{served:dates}],
 ['nte-sent',{receipt_recorded_at:dates}],['hr-review-response',{reply:dates,served:dates}],
 ['hr-review-response',{status:'Waiver'}],['hr-review-response',{stage:'evidence',window_closed:dates}],
 ['scheduled-hearing',{status:'Hearing Scheduled',reply:dates,window_closed:dates,nod_status:'Draft'}],
 ['bod-gm-approval',{nod_status:'Pending Approval',prepared:dates}],
 ['nod-drafted-on-hold',{nod_status:'Draft',prepared:dates}],
 ['pending-resolution',{nod_status:'Draft',ready:dates}],['pending-resolution',{nod_status:'Approved'}],
 ['resolution',{nod_status:'Pending Acknowledgement'}],['resolution',{decision_sent:dates}],
 ['pending-resolution',{decision_sent:dates,delivered:dates}],['closed',{status:'Closed',delivered:dates}]
]
const report=(i,people)=>({id:id(i),status:'Submitted',involvedEmployeeIds:people.map(id),involvedEmployeeNames:[],nteIds:[]})
const notices=scenarios.map(([lane,overrides],index)=>{
 const item={id:id(100+index),status:'Issued',stage:lane==='closed'?'closed':'check',ref:'Fixture '+index,unit:'Test BU',bu:id(10),...overrides}
 assert.equal(bucketFor(item),lane,item.ref)
 return item
})
const multi=report(21,scenarios.map((_,i)=>101+i))
const ntes=notices.map((n,i)=>({id:n.id,incidentReportId:multi.id,employeeId:multi.involvedEmployeeIds[i],status:n.status}))
function reconcile(list,board){
 const rows=pipelineRows(list)
 assert.equal(rows.length,board.length)
 for(const lane of [...pipeline.map(([key])=>key),'awaiting-service','']){
   const f={...blank,lane,category:lane==='closed'?'closed':'pipelineOpen'}
   const count=items=>items.filter(k=>lane?k===lane:k!=='closed').length
   const expected=count(board.map(r=>r.caseBucket))
   assert.equal(count(rows.map(r=>r.lane)),expected,lane)
   assert.equal(filtered(list.cases,f,list.today,false).length+matchIncidents(list,f).length,expected,lane)
 }
}
reconcile({today:'2026-12-18',cases:notices,incidents:[{id:id(22),status:'Submitted'}]},
 projectCases([multi,report(22,[3,4])],ntes,[],{mode:'head',cases:notices}))
const rework=report(21,[3])
const revised=[{id:id(30),employeeId:id(3),status:'Rejected',incidentReportId:rework.id}]
assert.deepEqual(projectCases([rework],revised,[],{mode:'board'}).map(r=>r.caseBucket),['closed','ir-review'])
revised.push({...revised[0],id:id(31),status:'Issued'})
const decisions=[{employeeId:id(3),incidentReportId:rework.id,status:'Draft'},{nteId:id(31),status:'Issued'}]
const pair=projectCases([rework],revised,decisions,{mode:'board'})
assert.deepEqual(pair.map(r=>r.caseBucket),['closed','resolution'])
assert.equal(pair[0].decision,undefined)
assert.equal(pair[1].notice.id,id(31))
assert.equal(pair[1].decision.nteId,id(31))
assert.equal(projectCases([{...rework,nteIds:[id(31)]}],[],[],{mode:'staff'}).length,0)

const db=await monitorFixture()
const api=(user=5,action='list',data={})=>as(db,user,()=>rpc(db,'nte_monitor',{p_action:action,p_data:data}))
try{
 const metadata=await db.query('select code,name from pipeline_stages order by sort_order')
 assert.deepEqual(metadata.rows.map(r=>[r.code,r.name]),pipeline)
 for(const [i,num,bu,status,handler,person] of [
  [24,501,10,'Submitted',2,3],[25,999,10,'Submitted',2,3],[26,503,10,'Closed',7,3],
  [27,504,12,'Submitted',7,4],[28,505,10,'Submitted',7,5]
 ])await db.query('insert into incident_reports (id,case_number,business_unit_id,status,assigned_to_id,involved_employee_ids) values ($1,$2,$3,$4,$5,$6)',[id(i),num,id(bu),status,id(handler),[id(person)]])
 await db.query('update incident_reports set involved_employee_ids=array_append(involved_employee_ids,$1::uuid) where id=$2',[id(6),id(21)])
 const full=await api(),compact=await api(5,'pipeline')
 assert.deepEqual(full.incidents.map(i=>i.id).sort(),[id(21),id(24),id(26)])
 assert.equal(full.incidents.find(i=>i.id===id(21)).slot,3)
 assert.equal(compact.cases.length,6)
 assert.equal(compact.incidents,undefined)
 for(const x of compact.cases){
  assert.equal(bucketFor(x),bucketFor(full.cases.find(y=>y.id===x.id)))
  for(const k of ['employee','update_body','blocker','body','incident','subject','ref'])assert.ok(!(k in x))
 }
 const reports=[report(21,[3,4,6]),report(22,[3,4]),report(23,[3,4]),report(24,[3]),{...report(26,[3]),status:'Closed'}]
 const links=[31,32,33,34,35,36].map((i,k)=>({id:id(i),incidentReportId:id(21+k%3),employeeId:id(k<3?3:4),status:'Issued'}))
 reconcile(full,projectCases(reports,links,[],compact))
 assert.equal((await api(3)).mode,'none')
 await assert.rejects(api(null,'pipeline'))
 await api(5,'assign',{items:full.cases.slice(0,1),person:id(2),scope:'service'})
 const staff=await api(2)
 assert.deepEqual(staff.incidents.map(i=>i.id),[id(24)])
 assert.equal((await api(2,'pipeline')).cases.length,1)
 assert.equal((await api(2,'pipeline')).cases[0].limited,true)
 console.log('PASS ten stages, workflow transitions, private access, incident coverage, staff restrictions, per-employee links and matching counts')
} finally {await db.close()}
