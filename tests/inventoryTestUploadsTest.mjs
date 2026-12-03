import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const row=async(sql,args=[])=>(await db.query(sql,args)).rows[0];
const actor=async n=>db.exec(`set test.actor='${n?id(n):''}';set role authenticated;`);
const rpc=async(name,args=[])=>(await row(`select public.${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) value`,args)).value;
const detail=async cid=>rpc('inventory_charge_detail',[cid]);
const act=async(action,cid,payload={},request=randomUUID(),version=null)=>rpc('inventory_charge_action',[action,cid,version??(action==='create_case'?0:(await detail(cid)).version),request,payload]);
const recon=async(action,rid,payload={})=>rpc('inventory_recon_action',[action,rid,(await rpc('inventory_recon_detail',[rid])).version,randomUUID(),payload]);
let passed=0;const test=async(name,fn)=>{await fn();passed++;console.log('✓ '+name);};
let cid=id(201);const rid=id(101);let claim=id(301);let seq=0;
async function upload(purpose,claim_id=null,hash=null){const data={purpose,claim_id,name:'fixture.pdf',mime:'application/pdf',bytes:12,sha256:hash||createHash('sha256').update('fixture'+(++seq)).digest('hex')};const reserved=await act('reserve_file',cid,data);await db.query("insert into storage.objects(bucket_id,name,metadata) values('inventory-charge-private',$1,'{\"size\":12}')",[reserved.path]);await act('finish_file',cid,{file_id:reserved.id});return reserved;}
async function authority(amount=30000){await actor(9);await act('terms',cid,{signed_on:'2026-11-01',reference:'SIGNED-001',basis:'Fixture signed authority following employee response review',terms:[{date:amount===30000?'2026-11-05':'2026-11-20',amount}]});await upload('Notice');await upload('Signed authority');await act('authority_submit',cid,{reason:'Signed notice and authority submitted'});await act('authority_hr',cid,{reason:'HR checked the employee response and authority',checked:true});await actor(3);await act('authority_finance',cid,{reason:'Independent finance reviewed signed terms',checked:true});}
try{
 const phase1=fs.readFileSync('tests/inventoryReconPhase1Test.mjs','utf8');const start=phase1.indexOf('await db.exec(`create schema');const end=phase1.indexOf('\n const migration=',start);await new Function('db','id','return (async()=>{'+phase1.slice(start,end)+'})()')(db,id);
 await db.exec(`insert into public.roles(id) values('HR Manager');insert into public.hris_users values('${id(9)}','${id(9)}','TNG-117','Jed fixture','Active','${id(13)}','HR Manager'),('${id(10)}','${id(10)}','TNG-001','Kay fixture','Active','${id(13)}','Board of Director');insert into public.user_roles(user_id,role_id,scope_type) select id,role,'GLOBAL' from public.hris_users where id in('${id(9)}','${id(10)}');
 create table public.payroll_access_scopes(id uuid primary key,kind text,business_unit_id uuid,name text);insert into public.payroll_access_scopes select id,'business_unit',id,name from public.business_units;
 create function private.payroll_audit_immutable() returns trigger language plpgsql as $$begin raise exception 'immutable';end$$;create table public.payroll_approval_runs(id uuid primary key);create table public.resolutions(id uuid primary key,nte_id uuid);
 `);
 const debts=fs.readFileSync('supabase/migrations/20260920183000_employee_loans_debt_phase1.sql','utf8');await db.exec(debts.slice(debts.indexOf('create table public.payroll_debts'),debts.indexOf('create function private.')));
 const nte=fs.readFileSync('supabase/migrations/20260920210000_payroll_nte_deductions_phase2.sql','utf8');await db.exec(nte.slice(nte.indexOf('alter table public.payroll_debts'),nte.indexOf('create table public.payroll_nte_atd_versions')));
 const finance=fs.readFileSync('supabase/migrations/20260920223000_loans_debt_finance_workspace.sql','utf8');await db.exec(finance.slice(finance.indexOf('alter table public.payroll_debts'),finance.indexOf('create table public.payroll_debt_documents')));
 await db.exec(`create function public.act_on_payroll_debt(p_id uuid,p_action text,p_reason text,p_payload jsonb default '{}') returns jsonb language sql as $$select '{}'::jsonb$$;
 create function public.generate_nte_authority_to_deduct(p_nte_id uuid,p_method text,p_term integer,p_first date,p_reason text) returns jsonb language sql as $$select '{}'::jsonb$$;
 create function public.act_on_nte_deduction(p_nte_id uuid,p_action text,p_reason text default null,p_payload jsonb default '{}') returns jsonb language sql as $$select '{}'::jsonb$$;
 create function private.payroll_debt_view(p_id uuid) returns jsonb language sql as $$select to_jsonb(d) from public.payroll_debts d where id=p_id$$;`);
 await db.exec(fs.readFileSync('supabase/migrations/20261202102933_inventory_reconciliation_phase1.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261202112135_inventory_charges_manual_recovery_phase2.sql','utf8'));

 await db.exec(`alter table public.hris_users add column email text;
 update public.hris_users set full_name='Kay Lacap',email='kay@thenextperience.com' where id='${id(10)}';
 update public.hris_users set employee_id='TNG-001' where id='${id(2)}';
 create function private.business_unit_operating(uuid,date default current_date) returns boolean language sql stable as $$select true$$;`);
 await db.exec(fs.readFileSync('supabase/migrations/20261202214027_inventory_recurring_recon_targets.sql','utf8'));
 await db.exec(fs.readFileSync('supabase/migrations/20261203220537_inventory_owner_test_uploads.sql','utf8'));
 const rid=id(501), normal=id(502);
 const payload={unit:id(11),entity:'Fixture Entity',location:'Test stockroom',period_start:'2026-11-01',period_end:'2026-11-07',count_date:'2026-11-07',due_date:'2026-11-08',explanation:'Testing actual reconciliation steps',company_absorbed:'100',items:[{code:'B',name:'Bottle',uom:'bottle',book:'10',counted:'9',cost:'100',correction:'0',reason:''}],charges:[],is_test:true};
 const ws=()=>rpc('inventory_recon_workspace',[null,'2026-11-01','2026-12-31']);
 const det=()=>rpc('inventory_recon_detail',[rid]);
 await test('Only verified Kay gets test upload and delete permissions, including duplicate employee codes',async()=>{
  await actor(2);assert.equal((await ws()).can_test_upload,false);
  await assert.rejects(rpc('inventory_recon_action',['save',rid,0,randomUUID(),payload]),/upload access|restricted/);
  await actor(4);assert.equal((await ws()).can_test_upload,false);
  await assert.rejects(rpc('inventory_recon_action',['save',rid,0,randomUUID(),payload]),/restricted/);
  await actor(10);assert.equal((await ws()).can_test_upload,true);
  await rpc('inventory_recon_action',['save',rid,0,randomUUID(),payload]);assert.equal((await det()).can_delete_test,true);assert.equal((await det()).is_test,true);
 });
 await test('Real reports cannot be reclassified or deleted and normal uploads still work',async()=>{
  await rpc('inventory_recon_action',['save',normal,0,randomUUID(),{...payload,is_test:false}]);
  await assert.rejects(recon('save',normal,payload),/cannot be changed/);
  await assert.rejects(recon('delete_test',normal,{reason:'Delete real report attempt'}),/own test uploads/);
  await assert.rejects(recon('save',rid,{...payload,is_test:false}),/cannot be changed/);
 });
 await test('Test report needs real attachment and normal independent Finance approval',async()=>{
  await assert.rejects(recon('submit',rid),/Upload the report/);
  let d=await det();const f=await rpc('inventory_recon_action',['reserve_file',rid,d.version,randomUUID(),{kind:'report',name:'fixture.pdf',mime:'application/pdf',bytes:12,sha256:'a'.repeat(64)}]);
  await db.query("insert into storage.objects(bucket_id,name,metadata) values('inventory-recon-private',$1,'{\"size\":12}')",[f.path]);
  await recon('finish_file',rid,{evidence_id:f.id});await recon('submit',rid);
  await actor(1);await recon('operations_review',rid,{reason:'Manager reviewed test evidence'});
  await actor(10);await assert.rejects(recon('finance_verify',rid,{reason:'Attempted self finance verification',checked:true,reference:'TEST'}),/Independent/);
  await actor(3);await recon('finance_verify',rid,{reason:'Independent finance checks evidence',checked:true,reference:'TEST-001'});assert.equal((await det()).status,'Finance verified');
 });
 await test('Test reports do not complete monthly targets or create real debts',async()=>{
  await db.exec(`reset role;insert into inventory_recon.schedules values('${id(11)}','2026-11-01','Weekly');`);
  await actor(10);const targets=await rpc('inventory_recon_monthly_targets',['2026-11-01',id(11)]);assert.ok(targets[0].slots.every(s=>!s.completed&&!s.verified));
  await db.exec('reset role');await assert.rejects(db.query('insert into inventory_recon.charge_cases(id,report_id) values($1,$2)',[id(700),rid]),/Test or deleted/);await actor(10);
 });
 await test('Only Kay deletes her own test; stale versions fail; delete retries are safe; audit stays',async()=>{
  await actor(4);assert.equal((await det()).can_delete_test,false);await assert.rejects(recon('delete_test',rid,{reason:'Unauthorized deletion attempt'}),/Only Kay/);
  await actor(10);const d=await det(),req=randomUUID();await assert.rejects(rpc('inventory_recon_action',['delete_test',rid,d.version-1,req,{reason:'Test is complete'}]),/changed/);
  const args=['delete_test',rid,d.version,req,{reason:'Test is complete'}];const result=await rpc('inventory_recon_action',args);assert.deepEqual(await rpc('inventory_recon_action',args),result);
  await assert.rejects(det(),/unavailable/);assert.ok(!(await ws()).reports.some(r=>r.id===rid));assert.ok((await ws()).reports.some(r=>r.id===normal));
  await actor(1);assert.ok(!(await rpc('inventory_recon_inbox',[])).reports.some(r=>r.id===rid));
  await db.exec('reset role');assert.equal((await row("select count(*)::int n from inventory_recon.events where report_id=$1 and action='delete_test'",[rid])).n,1);
  assert.ok((await row('select deleted_at from inventory_recon.reports where id=$1',[rid])).deleted_at);
 });
 await test('Anonymous and inactive accounts cannot use owner permissions',async()=>{
  await actor(null);await assert.rejects(ws(),/sign-in/);
  await db.exec(`reset role;update public.hris_users set status='Inactive' where id='${id(10)}'`);await actor(10);await assert.rejects(ws(),/sign-in/);
 });
 console.log(`${passed} test-upload authorization and workflow scenarios passed.`);
}catch(e){console.error(e.message,e.detail||'',e.where||'',e.position,e.query?.slice(Math.max(0,Number(e.position)-220),Number(e.position)+120));process.exitCode=1;}finally{await db.close();}
