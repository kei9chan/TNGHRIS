import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {transform} from 'esbuild';
const db=new PGlite();
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
let passed=0;
async function scenario(name,run){await run();passed++;console.log('✓ '+name);}
const row=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
const actor=async n=>db.exec(`set test.actor='${n?id(n):''}';set role authenticated;`);
const action=async(name,report,version,payload={},request=randomUUID())=>(await row('select public.inventory_recon_action($1,$2,$3,$4,$5::jsonb) value',[name,report,version,request,JSON.stringify(payload)])).value;
const detail=async report=>(await row('select public.inventory_recon_detail($1) value',[report])).value;
const workspace=async(unit=null)=>(await row("select public.inventory_recon_workspace($1,'2026-11-01','2026-12-31') value",[unit])).value;
const access=async()=>(await row('select public.inventory_recon_access() value')).value;
const inbox=async()=>(await row('select public.inventory_recon_inbox() value')).value;
const fixture={unit:id(11),entity:'Fixture Entity',location:'Bar stockroom',period_start:'2026-11-01',period_end:'2026-11-07',count_date:'2026-11-07',due_date:'2026-11-08',explanation:'Fixture reconciliation only. Invoice cost and counted sealed units checked.',company_absorbed:'12000',
 items:[{code:'B1',name:'Sealed bottle',uom:'bottle',book:'100',counted:'3',cost:'500',correction:'6500',reason:'Documented transfer correction'}, {code:'B2',name:'Overage item',uom:'bottle',book:'1',counted:'3',cost:'500',correction:'0',reason:''}],
 charges:[{employee_id:id(2),amount:'30000',basis:'Documented custody evidence for investigation, fixture only',item_codes:['B1']}]};
const r1=id(101);
try{
 await db.exec(`create schema auth;create schema private;create schema operations_private;create schema storage;
 create role authenticated;create role anon;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
 create function public.current_hris_user_id() returns uuid language sql stable as $$select auth.uid()$$;
 create table public.business_units(id uuid primary key,name text);
 create table public.hris_users(id uuid primary key,auth_user_id uuid,employee_id text,full_name text,status text,business_unit_id uuid,role text);
 create table public.roles(id text primary key,is_active boolean default true);
 create table public.user_roles(user_id uuid,role_id text,is_active boolean default true,scope_type text,allowed_business_unit_ids uuid[]);
 create function private.workflow_user_has_role(a uuid,r text) returns boolean language sql stable security definer as $$select exists(select 1 from public.hris_users h where h.id=a and (h.role=r or exists(select 1 from public.user_roles u join public.roles rr on rr.id=u.role_id and rr.is_active where u.user_id=a and u.is_active and u.role_id=r)))$$;
 create function operations_private.role_unit(p_actor uuid,p_unit uuid,p_roles text[]) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.user_roles r join public.roles rr on rr.id=r.role_id and rr.is_active join public.hris_users h on h.id=r.user_id and lower(h.status)='active'
 where r.user_id=p_actor and r.is_active and r.role_id=any(p_roles) and (r.scope_type='GLOBAL' or (p_unit is not null and ((r.scope_type='SPECIFIC' and p_unit=any(r.allowed_business_unit_ids)) or (r.scope_type='HOME_ONLY' and h.business_unit_id=p_unit)))))$$;
 create function operations_private.member(p_actor uuid,p_unit uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.hris_users h where h.id=p_actor and lower(h.status)='active' and (h.business_unit_id=p_unit or exists(select 1 from public.user_roles r join public.roles rr on rr.id=r.role_id and rr.is_active where r.user_id=h.id and r.is_active and r.scope_type='SPECIFIC' and p_unit=any(r.allowed_business_unit_ids))))$$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text,metadata jsonb,unique(bucket_id,name));
 alter table storage.objects enable row level security;
 grant usage on schema public,auth,storage to authenticated,anon;grant select,insert,update,delete on storage.objects to authenticated,anon;
 insert into public.business_units values('${id(11)}','Fixture A'),('${id(12)}','Fixture B'),('${id(13)}','Fixture Corp');
 insert into public.roles(id) values('Business Unit Manager'),('Board of Director'),('Finance Staff'),('Employee'),('Admin');
 insert into public.hris_users values
 ('${id(1)}','${id(1)}','M1','Fixture Manager','Active','${id(11)}','Business Unit Manager'),
 ('${id(2)}','${id(2)}','E1','Fixture Employee','Active','${id(11)}','Employee'),
 ('${id(3)}','${id(3)}','TNG-067','Casas, Lenny Rose','Active','${id(13)}','Finance Staff'),
 ('${id(4)}','${id(4)}','000','Regine Que','Active','${id(13)}','Board of Director'),
 ('${id(5)}','${id(5)}','M2','Other Manager','Active','${id(12)}','Business Unit Manager'),
 ('${id(6)}','${id(6)}','B2','Other BOD','Active','${id(13)}','Board of Director'),
 ('${id(7)}','${id(7)}','F2','Other Finance','Active','${id(13)}','Finance Staff'),
 ('${id(8)}','${id(8)}','TNG-067','Inactive duplicate','Inactive','${id(13)}','Finance Staff');
 insert into public.user_roles(user_id,role_id,scope_type) select id,role,case when role='Board of Director' then 'GLOBAL' else 'HOME_ONLY' end from public.hris_users;
 `);
 const migration=fs.readFileSync('supabase/migrations/20261202102933_inventory_reconciliation_phase1.sql','utf8');
 await db.exec(migration);
 await scenario('Routing selects active Lenny and Regine without changing roles',async()=>{
  const routes=(await db.query('select * from inventory_recon.routing')).rows;assert.equal(routes.length,3);assert.ok(routes.every(x=>x.finance_id===id(3)&&x.bod_id===id(4)));
  assert.doesNotMatch(migration,/(insert into|update|delete from) public\.(payroll_|ntes|user_roles|roles)/i);
 });
 await scenario('Anonymous, unassigned employees and inactive accounts cannot read or write',async()=>{
  await actor(2);assert.equal((await access()).units.length,0);await assert.rejects(action('save',r1,0,fixture),/upload access/);await assert.rejects(db.query('select * from inventory_recon.reports'),/permission denied/);
  await actor(8);await assert.rejects(access(),/Active HRIS/);await actor(null);await assert.rejects(access(),/Active HRIS/);
  await db.exec('set role anon');await assert.rejects(access(),/permission denied/);
 });
 await scenario('Scoped manager creates a draft with exact shortage, correction and separate overage',async()=>{
  await actor(1);assert.equal((await access()).units.length,1);await action('save',r1,0,fixture);const r=await detail(r1);assert.deepEqual([r.reported,r.corrections,r.confirmed,r.overages,r.proposed,r.company_absorbed],[48500,6500,42000,1000,30000,12000]);assert.equal(r.version,1);
  await assert.rejects(action('save',id(102),0,fixture),/unique constraint/);
 });
 await scenario('Cross-unit crafted RPCs, unassigned Finance and non-Regine BOD cannot approve',async()=>{
  await actor(5);await assert.rejects(detail(r1),/unavailable/);assert.equal((await workspace()).reports.length,0);await assert.rejects(action('save',id(103),0,fixture),/upload access/);
  await actor(7);assert.equal((await access()).units.length,0);await assert.rejects(detail(r1),/unavailable/);
  await actor(6);assert.equal((await detail(r1)).can_bod,false);await assert.rejects(action('approve_charges',r1,1,{reason:'Unauthorized approval attempt'}),/assigned BOD/);
 });
 await scenario('Idempotent retries, stale versions and per-item excessive allocation are rejected safely',async()=>{
  await actor(1);const req=randomUUID();const a=await action('save',r1,1,fixture,req);assert.deepEqual(await action('save',r1,1,fixture,req),a);assert.equal((await detail(r1)).version,2);
  await assert.rejects(action('save',r1,1,fixture),/Report changed/);await assert.rejects(action('save',r1,1,{...fixture,location:'Changed'},req),/reused/);
  const wrong={...fixture,company_absorbed:'0',charges:[{...fixture.charges[0],amount:'100',item_codes:['B2']}]};await assert.rejects(action('save',r1,2,wrong),/exceed the loss for item/);
  await assert.rejects(action('save',r1,2,{...fixture,charges:[...fixture.charges,...fixture.charges]}),/one proposal/);
  await assert.rejects(action('save',r1,2,{...fixture,items:[{...fixture.items[0],cost:'1.001'}]}),/two decimal/);
  await assert.rejects(action('save',r1,2,{...fixture,company_absorbed:'12000.01'}),/Allocations exceed/);
 });
 let evidence;
 await scenario('Report upload must exist, be scoped and immutable; failed uploads resume',async()=>{
  await assert.rejects(action('submit',r1,2),/Upload the report/);
  const file={kind:'report',name:'fixture.pdf',mime:'application/pdf',bytes:12,sha256:'a'.repeat(64)};
  evidence=await action('reserve_file',r1,2,file);const resumed=await action('reserve_file',r1,2,file);assert.equal(resumed.id,evidence.id);
  await assert.rejects(action('finish_file',r1,2,{evidence_id:evidence.id}),/missing/);
  await actor(5);await assert.rejects(db.query("insert into storage.objects(bucket_id,name,metadata) values('inventory-recon-private',$1,'{\"size\":12}')",[evidence.path]),/row-level security/);
  await actor(1);await db.query("insert into storage.objects(bucket_id,name,metadata) values('inventory-recon-private',$1,'{\"size\":12}')",[evidence.path]);
  await action('finish_file',r1,2,{evidence_id:evidence.id});assert.equal((await detail(r1)).evidence.length,1);
  await assert.rejects(action('reserve_file',r1,2,file),/already attached/);
  // Deliberately permissive legacy policy must not bypass the new bucket boundary.
  await db.exec('reset role;create policy fixture_broad_storage on storage.objects for all to authenticated,anon using(true) with check(true);set role authenticated;');
  assert.equal((await db.query('select * from storage.objects')).rows.length,1);
  assert.equal((await db.query("delete from storage.objects where name=$1 returning id",[evidence.path])).rows.length,0);
  assert.equal((await db.query("update storage.objects set metadata='{}' where name=$1 returning id",[evidence.path])).rows.length,0);
  await actor(5);assert.equal((await db.query('select * from storage.objects')).rows.length,0);
  await db.exec('set role anon');assert.equal((await db.query('select * from storage.objects')).rows.length,0);
 });
 await scenario('Operations review precedes explicit independent Finance verification',async()=>{
  await actor(1);await action('submit',r1,2);assert.equal((await detail(r1)).submission,1);await assert.rejects(action('save',r1,3,fixture),/Only editable drafts/);
  await actor(3);await assert.rejects(action('finance_verify',r1,3,{reason:'Checked all evidence',reference:'FP-001',checked:true}),/Independent assigned Finance/);
  await actor(1);await action('operations_review',r1,3,{reason:'Count and transfer records reviewed'});
  await actor(3);assert.equal((await inbox()).total,1);await assert.rejects(action('finance_verify',r1,4,{reason:'Checked all evidence',reference:'FP-001'}),/Confirm the count/);
  await action('finance_verify',r1,4,{reason:'Counts, purchase costs and transfers checked manually',reference:'FP-001',checked:true});const r=await detail(r1);assert.equal(r.status,'Finance verified');assert.equal(r.charge_status,'Awaiting Regine');assert.equal(r.finance_id,id(3));assert.equal(r.finance_reference,'FP-001');assert.equal((await inbox()).total,0);
 });
 await scenario('Only Regine can approve the exact Finance-verified proposal; no deduction is produced',async()=>{
  await actor(6);await assert.rejects(action('approve_charges',r1,5,{reason:'Other BOD cannot substitute'}),/assigned BOD/);
  await actor(4);assert.equal((await inbox()).total,1);await assert.rejects(action('approve_charges',r1,5,{reason:'ok'}),/decision reason/);
  await action('approve_charges',r1,5,{reason:'Evidence supports this proposed charge allocation'});const r=await detail(r1);assert.equal(r.charge_status,'Approved');assert.equal(r.bod_id,id(4));assert.equal((await inbox()).total,0);
  assert.ok(r.history.some(h=>h.action==='approve_charges'&&h.snapshot.proposed===30000));
 });
 await scenario('Revising resets both approvals, preserves audit snapshots and requires a new report attachment',async()=>{
  await actor(1);await action('revise',r1,6,{reason:'New transfer evidence requires a corrected revision'});const r=await detail(r1);assert.equal(r.finance_id,null);assert.equal(r.bod_id,null);assert.equal(r.charge_status,'Proposed');assert.equal(r.history.find(h=>h.action==='approve_charges').snapshot.charge_status,'Approved');
  await assert.rejects(action('submit',r1,7),/Upload the report/);
  await db.exec('reset role');await assert.rejects(db.query("update inventory_recon.events set reason='altered'"),/immutable/);await db.exec('set role authenticated');
 });
 await scenario('Uploader grants expose only own reports and revocation takes effect immediately',async()=>{
  await actor(6);await action('delegate',id(11),0,{user_id:id(2),enabled:true,reason:'Assigned inventory count preparer'});
  await actor(2);assert.equal((await access()).units.length,1);assert.equal((await workspace()).reports.length,0);await action('save',id(104),0,{...fixture,location:'Second stockroom',charges:[],company_absorbed:'0'});assert.equal((await workspace()).reports.length,1);await assert.rejects(action('operations_review',id(104),1,{reason:'Uploader cannot approve review'}),/manager review/);
  await actor(6);await action('delegate',id(11),0,{user_id:id(2),enabled:false,reason:'Inventory upload assignment ended'});await actor(2);await assert.rejects(detail(id(104)),/unavailable/);
 });
 await scenario('Approval creators or preparers cannot verify their own case through another role',async()=>{
  await db.exec(`reset role;insert into public.user_roles(user_id,role_id,scope_type) values('${id(3)}','Business Unit Manager','GLOBAL');set role authenticated;`);
  await actor(3);await action('save',id(105),0,{...fixture,location:'Finance-created fixture'});
  // Reach the state through owner setup only; the production mutation still must reject Finance.
  await db.exec(`reset role;update inventory_recon.reports set status='Operations reviewed',submitted_by='${id(3)}' where id='${id(105)}';set role authenticated;`);
  await assert.rejects(action('finance_verify',id(105),1,{reason:'Self check must be rejected',reference:'SELF',checked:true}),/Independent assigned Finance/);
 });
 const code=(await transform(fs.readFileSync('modules/inventory/model.ts','utf8'),{loader:'ts',format:'esm',target:'es2022'})).code;
 const model=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 await scenario('CSV import handles quotes, precision, duplicate codes and hostile spreadsheet formulas',async()=>{
  assert.deepEqual(model.csvRows('code,name\r\nB1,"Sealed, bottle"\r\nB2,"two ""quotes"""'),[['code','name'],['B1','Sealed, bottle'],['B2','two "quotes"']]);
  assert.throws(()=>model.csvRows('a,"unterminated'),/unclosed/);
  assert.deepEqual(model.itemAmounts({...fixture.items[0],book:'1.005',counted:'0',cost:'1',correction:'0'}),{reported:1.01,corrections:0,confirmed:1.01,overages:0});
  assert.throws(()=>model.validateItems([fixture.items[0],fixture.items[0]]),/Duplicate/);
  assert.throws(()=>model.mapRows([['code'],['B1']],Object.fromEntries(model.importFields.map(x=>[x,-1]))),/Map all required/);
  assert.equal(model.csvCell(' =1+1'),'"\' =1+1"');assert.equal(model.csvCell('@SUM(A1)'),'"\'@SUM(A1)"');
 });
 await scenario('Dashboard excludes draft/unverified loss and does not count proposals as recovery',async()=>{
  const base={reported:48500,confirmed:42000,proposed:30000,company_absorbed:12000,due_date:'2999-01-01'};
  let totals=model.dashboard([{...base,status:'Submitted',charge_status:'Proposed'}]);assert.equal(totals.reported,48500);assert.equal(totals.confirmed,0);assert.equal(totals.approved,0);
  totals=model.dashboard([{...base,status:'Finance verified',charge_status:'Awaiting Regine'}]);assert.equal(totals.confirmed,42000);assert.equal(totals.approved,0);assert.equal(totals.allocationPending,30000);
  totals=model.dashboard([{...base,status:'Finance verified',charge_status:'Approved'}]);assert.equal(totals.approved,30000);assert.equal(totals.allocationPending,0);assert.equal(totals.recovered,undefined);
 });
 console.log(`${passed} inventory recon Phase 1 integration scenarios passed.`);
}catch(e){console.error('FAIL:',e.message);process.exitCode=1;}finally{await db.close();}
