import {signingSetup} from './signingFixture.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const f=await signingSetup(),{db,login,worker,hr,board,outsider,scalar,a,b,entity}=f;
const q=(s,...args)=>db.query(s,args);
const rpc=(action,args={})=>scalar('select public.pan_document_review($1,$2)',[action,JSON.stringify(args)]);
const pan=randomUUID(),options={risk:'ordinary',form:'notice',material:false,reference:'Original signed agreement, 2024',duties:'Supervise the shift, coordinate staffing and maintain the equipment log.'};
const from={position:'Assistant',businessUnitId:a,businessUnit:'Park',department:'Sales',employmentStatus:'Regular',salary:{basic:20000,deminimis:1000,reimbursable:0,payBasis:'gross'}};
const raise={...from,salary:{...from.salary,basic:23500}};
const input=async(to=raise,action={salaryIncrease:true},old=from)=>q('update pans set action_taken=$1,particulars=$2,salary_from=$3 where id=$4',action,{from:old,to},old.salary,pan);
const preview=(opts={})=>rpc('preview',{pan,options:{...options,...opts}});
const check=async (msg,fn)=>{await fn();console.log('PASS',msg)};
try{
 for(const file of ['193000_contract_protection','201000_contract_presidents'])
  await db.exec(readFileSync('supabase/migrations/20270101'+file+'.sql','utf8'));
 await db.exec(`alter table hris_users add column department text default 'Sales',add column employment_status text default 'Regular',add column position text default 'Assistant',add column salary_basic numeric default 20000,add column salary_deminimis numeric default 1000,add column salary_reimbursable numeric default 0,add column rate_type text default 'Monthly';
 create function private.pan_actor_can_create() returns boolean language sql as $$select true$$;
 create table pans(id uuid primary key,status text default 'Draft',employee_id uuid,business_unit_id uuid,created_by_user_id uuid,effective_date date,particulars jsonb,action_taken jsonb,salary_from jsonb,accepted_at timestamptz,signed_at timestamptz,applied_at timestamptz,approval_completed_at timestamptz,notes text);
 insert into pans(id,employee_id,business_unit_id,created_by_user_id,effective_date,notes) values('${pan}','${worker}','${a}','${hr}','2027-02-01','CONFIDENTIAL comment');`);
 await input();
 const fingerprint=()=>Promise.all(['hris_users','payroll_pay_packages','doc_copies','doc_sign_requests','doc_batches','doc_sign_permits','contract_terms','telegram_private.jobs','pans'].map(t=>scalar('select md5(coalesce(json_agg(t order by t::text)::text,\'[]\')) from '+(['hris_users','payroll_pay_packages','pans','telegram_private.jobs'].includes(t)?'':'private.')+t+' t')));
 const start=await fingerprint();
 const core=async()=> (await fingerprint()).filter((_,i)=>i!==2&&i!==4);
 await db.exec(readFileSync('supabase/migrations/20270102090000_pan_documents.sql','utf8'));
 assert.deepEqual(await fingerprint(),start);
 assert.match((await preview()).hold,/Confirm/);await f.confirmEmployer();
 await check('role, ownership and unconfirmed employer controls',async()=>{
 for(const role of ['anon','authenticated','service_role'])assert.equal(await scalar("select has_table_privilege($1,'private.pan_documents','SELECT,INSERT,UPDATE,DELETE')",[role]),false);
 for(const u of [worker,board,outsider]){await login(u);await assert.rejects(preview())} await login(hr);
 });
 await check('raise, optional addendum, statutory receipt and isolation of notes',async()=>{
 const v=await preview();assert.equal(v.kind,'salary_notice');assert(!v.body.includes('CONFIDENTIAL'));assert.match(v.body,/23500.00/);
 assert.equal((await preview({form:'agreement'})).kind,'salary_addendum');
 assert.match((await preview({risk:'statutory',form:'agreement'})).body,/regardless/);
 assert((await preview({risk:'review'})).hold);
 });
 await check('promotion with and without raise, role changes and Annex A',async()=>{
 await input({...raise,position:'Supervisor'},{promotion:true,salaryIncrease:true});
 const v=await preview();assert.equal(v.kind,'promotion_addendum');assert(v.body.includes(options.duties));assert(v.body.includes('Supervisor'));assert((await preview({duties:''})).hold);
 assert((await preview({risk:'statutory'})).hold);
 await input({...from,position:'Supervisor'},{promotion:true});assert((await preview()).body.includes('ANNEX A'));
 await input({...from,position:'Associate'},{changeOfJobTitle:true});assert.equal((await preview()).kind,'promotion_addendum');
 await input(from,{});assert((await preview()).hold);assert.equal((await preview({material:true})).kind,'promotion_addendum');
 });
 await check('cross-employer, unknown and same-employer transfers',async()=>{
 await input({...from,businessUnitId:b,businessUnit:'Beach'},{transfer:true});assert((await preview()).hold);
 const branch=randomUUID();await q("insert into business_units values ($1,'Annex')",branch);
 await input({...from,businessUnitId:branch,businessUnit:'Annex'},{transfer:true});assert((await preview()).hold);
 await q("insert into private.employer_units(unit_id,entity,evidence) values($1,$2,'Test branch')",branch,entity);
 assert.equal((await preview()).kind,'assignment');
 await input({...raise,otherBusinessUnits:['Affiliate']});assert((await preview()).hold);
 });
 await check('reductions, allowances, bad input, status and flag conflicts',async()=>{
 for(const delta of [{basic:19000},{basic:'2.567'},{basic:-1},{basic:null},{deminimis:0},{reimbursable:400},{payBasis:'net_tax'}]){
 await input({...raise,salary:{...raise.salary,...delta}});assert((await preview()).hold)}
 await input(raise,{});assert((await preview()).hold);await input({...raise,employmentStatus:'Other'});assert((await preview()).hold);
 await input(raise,{salaryIncrease:true},{...from,position:'Wrong'});assert((await preview()).hold);
 });
 await input();
 await db.exec('begin');
 await check('direct bypass and forged preapproval',async()=>{
 for(const stmt of ["update pans set status='Pending Approval'","update pans set status='Pending Employee',approval_completed_at=now()","update pans set applied_at=now()","insert into pans(id,status) values(gen_random_uuid(),'Completed')"]){
  await db.exec('savepoint attack');await assert.rejects(db.exec(stmt));await db.exec('rollback to attack')
 }
 });
 await db.exec('rollback');
 await input();const v=await preview(),args={pan,options,digest:v.digest,reviewer:board,checked:true};
 await check('stale, duplicate, tampered and self-review attempts',async()=>{
 for(const delta of [{digest:'fake'},{checked:false},{reviewer:hr},{reviewer:worker},{options:{...options,form:'agreement'}}])await assert.rejects(rpc('hold',{...args,...delta}));
 const {id}=await rpc('hold',args);assert(id);const [item]=await rpc('queue');assert.equal(item.title,v.title);assert.equal(item.employer,v.employer);await assert.rejects(rpc('hold',args));await assert.rejects(input());
 await assert.rejects(db.exec("update pans set approval_completed_at=now()"));await assert.rejects(db.exec("delete from pans"));
 const review={id,digest:v.digest,checked:true};
 await assert.rejects(rpc('review',review));await login(outsider);assert.deepEqual(await rpc('queue'),[]);await assert.rejects(rpc('open',{id}));
 await login(board);assert.equal((await rpc('open',{id})).digest,v.digest);await assert.rejects(rpc('review',{...review,digest:'old'}));
 await rpc('review',review);await assert.rejects(rpc('review',review));await assert.rejects(rpc('withdraw',{id}));await login(hr);await rpc('withdraw',{id});assert.deepEqual(await rpc('queue'),[]);
 });
 assert.deepEqual(await core(),start.filter((_,i)=>i!==2&&i!==4));
 for(const risk of ['ordinary','statutory'])await check(risk+' board route and compensation gate',async()=>{
  await db.exec('begin');
  const spec={...options,risk},s=await preview(spec);const {id}=await rpc('hold',{...args,options:spec,digest:s.digest});
  await login(board);await rpc('review',{id,digest:s.digest,checked:true});await login(hr);
  const fails=async(sql,re)=>{await db.exec('savepoint deny');await assert.rejects(db.exec(sql),re);await db.exec('rollback to deny')};
  const submit="update pans set status='Pending Approval'",final="update pans set status='Pending Employee',approval_completed_at=now()";
  await fails(submit,/disabled/);
  await db.exec('update private.pan_documents set authorized_digest=digest where withdrawn is null');
  await fails(final,/transition/);await db.exec(submit);
  await fails("update pans set notes='edit'",/transition/);
  if(risk==='ordinary')await fails(final,/exact reviewed/);
  else {await db.exec(final);await db.exec("update pans set status='Completed',accepted_at=now()");await fails("update pans set approval_completed_at=null",/locked/)}
  await db.exec('rollback');
 });
 await check('private contract copy is protected, with no signing request',async()=>{
  await db.exec('begin');await input({...raise,position:'Supervisor'},{promotion:true,salaryIncrease:true});
  const s=await preview(),{id}=await rpc('hold',{...args,digest:s.digest});
  await login(board);await rpc('review',{id,digest:s.digest,checked:true});
  assert.equal(await scalar('select c.body from private.pan_documents d join private.doc_copies c on c.id=d.copy_id join private.contract_batches b on b.batch=c.batch where d.id=$1',[id]),s.body);
  await db.exec('rollback')
 });
 assert.deepEqual(await core(),start.filter((_,i)=>i!==2&&i!==4));console.log('PASS protected records and no outbound work');
} finally {await db.close()}
