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
 const quickLinkMigration=fs.readdirSync('supabase/migrations').find(n=>n.endsWith('_own_inventory_charge_quick_link.sql'));
 await db.exec(fs.readFileSync('supabase/migrations/'+quickLinkMigration,'utf8'));
 await db.exec('set role anon');await assert.rejects(rpc('has_my_inventory_charge'),/permission denied/);await db.exec('reset role');
 await test('Migration installs restricted endpoints and active Jed / Kay routing',async()=>{const r=(await db.query('select * from inventory_recon.routing')).rows;assert.ok(r.every(x=>x.hr_id===id(9)&&x.kay_id===id(10)));await actor(2);assert.equal((await rpc('inventory_charge_workspace',[null,true,'2026-11-01','2026-12-31'])).cases.length,0);await assert.rejects(db.query('select * from inventory_recon.charge_cases'),/permission denied/);});
 await test('HR must approve first, then both Kay and Regine; one final approval is insufficient',async()=>{
  await actor(1);await rpc('inventory_recon_action',['save',rid,0,randomUUID(),{unit:id(11),entity:'Fixture Entity',location:'Fixture stockroom',period_start:'2026-11-01',period_end:'2026-11-07',count_date:'2026-11-07',due_date:'2026-11-08',company_absorbed:12000,explanation:'Documented inventory test only',items:[{code:'B1',name:'Bottle',uom:'bottle',book:'100',counted:'3',cost:'500',correction:'6500',reason:'Documented transfer correction'}],charges:[{employee_id:id(2),amount:30000,basis:'Documented individual custody responsibility',item_codes:['B1']}]}]);
  await db.exec(`reset role;update inventory_recon.reports set status='Operations reviewed',submission=1,submitted_by='${id(1)}' where id='${rid}';set role authenticated;`);
  await actor(3);await recon('finance_verify',rid,{reason:'Verified inventory quantities and costs',reference:'FIN-001',checked:true});
  await actor(4);await assert.rejects(recon('approve_charges',rid,{reason:'Must wait for HR decision'}),/HR|assigned/);
  await actor(9);await recon('hr_approve_charges',rid,{reason:'Employee basis and proposed allocations reviewed'});
  await actor(10);await recon('approve_charges',rid,{reason:'Kay approves supported proposed liability'});assert.equal((await rpc('inventory_recon_detail',[rid])).charge_status,'Awaiting final approvals');
  await assert.rejects(act('create_case',cid,{report_id:rid,employee_id:id(2)}),/both final approvals/);
  await actor(4);await recon('approve_charges',rid,{reason:'Regine approves supported proposed liability'});assert.equal((await rpc('inventory_recon_detail',[rid])).charge_status,'Approved');
 });
 await test('One canonical debt opens paused, duplicate / cross-unit / employee access blocked',async()=>{
  await actor(2);assert.equal(await rpc('has_my_inventory_charge'),false,'A proposed allocation has no issued charge');
  await actor(9);const req=randomUUID();const payload={report_id:rid,employee_id:id(2)};const result=await act('create_case',cid,payload,req);assert.deepEqual(await act('create_case',cid,payload,req),result);await assert.rejects(act('create_case',id(202),payload),/unique constraint/);
  assert.equal(await rpc('has_my_inventory_charge'),false,'Reviewing someone else’s charge does not qualify');
  await actor(2);assert.equal(await rpc('has_my_inventory_charge'),true);await actor(9);
  const c=await detail(cid);assert.equal(c.balance,30000);assert.equal(c.recovered,0);assert.equal(c.authority_status,'Missing');
  await actor(5);await assert.rejects(detail(cid),/unavailable/);await actor(2);assert.equal((await detail(cid)).own,true);await assert.rejects(rpc('inventory_recon_detail',[rid]),/unavailable/);
  await actor(9);await assert.rejects(rpc('act_on_payroll_debt',[c.debt_id,'mark_paid','Fixture bypass',{}]),/Mark paid/);
 });
 await test('Authority requires documents, HR review and independent Finance; acknowledgement is not consent',async()=>{
  await actor(9);await assert.rejects(act('authority_submit',cid,{reason:'No signed documents yet'}),/Prepare/);await authority();assert.equal((await detail(cid)).authority_status,'Approved');assert.equal((await detail(cid)).balance,30000);
 });
 await test('Pending proof reserves balance but never counts as recovered or booked',async()=>{
  await actor(9);await act('claim_save',cid,{claim_id:claim,method:'External payroll',amount:12000,paid_on:'2026-11-05',cutoff:'2026-11-05',reference:'PAYROLL-001',line_reference:'EMP-2'});await assert.rejects(act('claim_submit',cid,{claim_id:claim}),/Attach both/);await upload('Payroll deduction line',claim);await upload('Payroll settlement',claim);await act('claim_submit',cid,{claim_id:claim});const c=await detail(cid);assert.equal(c.balance,30000);assert.equal(c.reserved,12000);assert.equal(c.recovered,0);
  await assert.rejects(act('claim_verify',cid,{claim_id:claim,reason:'Non-Finance cannot confirm',checked:true}),/Assigned Finance/);
 });
 await test('Finance verification atomically records 12,000 recovered and 18,000 canonical remaining; retries do not duplicate',async()=>{
  await actor(3);const v=(await detail(cid)).version,req=randomUUID(),p={claim_id:claim,reason:'Employee line and bank settlement independently matched',checked:true};await act('claim_verify',cid,p,req,v);await act('claim_verify',cid,p,req,v);const c=await detail(cid);assert.deepEqual([c.recovered,c.balance,c.reserved],[12000,18000,0]);assert.equal(c.events.filter(e=>e.kind==='Recovery').length,1);assert.equal(c.schedule[0].actual_amount,12000);assert.equal(c.schedule[0].status,'Adjusted');await assert.rejects(act('claim_verify',cid,p),/submitted proof/);
 });
 await test('Accounting confirmation is separate from collection and rejects duplicate references',async()=>{
  const p={reference:'JV-001',line_reference:'EMP-2',posting_on:'2026-11-06',reason:'Manual accounting receivable posting confirmed',checked:true};await act('accounting_confirm',cid,p);assert.equal((await detail(cid)).recovered,12000);assert.equal((await detail(cid)).accounting.length,1);await assert.rejects(act('accounting_confirm',cid,p),/already recorded/);
 });
 await test('Overcollection, reused references, signed storage overwrite and cross-unit document reads are blocked',async()=>{
  await actor(9);await assert.rejects(act('claim_save',cid,{claim_id:id(302),method:'External payroll',amount:100,paid_on:'2026-11-05',cutoff:'2026-11-05',reference:'PAYROLL-001',line_reference:'EMP-2'}),/unique constraint/);
  await act('claim_save',cid,{claim_id:id(302),method:'Direct payment',amount:19000,paid_on:'2026-11-05',reference:'RECEIPT-002',line_reference:'EMP-2'});await upload('Payment receipt',id(302));await upload('Payment settlement',id(302));await assert.rejects(act('claim_submit',cid,{claim_id:id(302)}),/exceeds remaining/);
  await db.exec('reset role;create policy broad_fixture on storage.objects for all to authenticated,anon using(true) with check(true);set role authenticated;');const f=(await detail(cid)).files[0];assert.equal((await db.query('update storage.objects set metadata=\'{}\' where name=$1 returning id',[f.path])).rows.length,0);await actor(5);assert.equal((await db.query("select * from storage.objects where bucket_id='inventory-charge-private'")).rows.length,0);
 });
 await test('Employee dispute holds collection and HR resolution requires fresh authority',async()=>{
  await actor(2);await act('respond',cid,{reason:'I dispute this allocation and request a review',disputed:true});assert.equal((await detail(cid)).disputed,true);await actor(9);await act('resolve_dispute',cid,{reason:'Employee evidence reviewed and resolution documented'});assert.equal((await detail(cid)).authority_status,'Missing');await authority(18000);
 });
 await test('Write-offs require Jed and both finals; they reduce balance without increasing recovered money',async()=>{
  await actor(9);await upload('Adjustment evidence');await act('request_adjustment',cid,{kind:'Write-off',amount:3000,reason:'Approved company absorption proposal with evidence'});let c=await detail(cid),j=c.adjustments[0];await act('adjustment_hr',cid,{adjustment_id:j.id,reason:'HR reviewed the remaining liability'});await actor(10);await act('adjustment_final',cid,{adjustment_id:j.id,reason:'Kay approves documented absorption'});assert.equal((await detail(cid)).balance,18000);await actor(4);await act('adjustment_final',cid,{adjustment_id:j.id,reason:'Regine approves documented absorption'});c=await detail(cid);assert.deepEqual([c.balance,c.recovered,c.writeoffs],[15000,12000,3000]);
 });
 await test('Finance reversal appends history and restores canonical balance; immutable events cannot be edited',async()=>{
  await actor(9);const target=(await detail(cid)).events.find(e=>e.kind==='Recovery');await act('request_adjustment',cid,{kind:'Reversal',amount:2000,target_event:target.id,reason:'Settlement correction requiring reversal of actual receipt'});const j=(await detail(cid)).adjustments[0];await actor(3);await act('adjustment_finance',cid,{adjustment_id:j.id,reason:'Independent finance confirmed the settlement correction'});assert.deepEqual([(await detail(cid)).balance,(await detail(cid)).recovered],[17000,10000]);await db.exec('reset role');await assert.rejects(db.query("update inventory_recon.charge_events set amount=1"),/immutable/);await assert.rejects(db.query("update public.payroll_debts set status='Active'"),/controlled/);await db.exec('set role authenticated');
 });
 await test('Report corrections immediately hold recovery and preserve the employee balance and audit',async()=>{
  await actor(1);await recon('revise',rid,{reason:'New transfer evidence requires report correction'});await actor(2);const c=await detail(cid);assert.equal(c.current,false);assert.equal(c.balance,17000);assert.ok(c.history.length>5);assert.equal(c.accounting.length,0);await actor(null);await assert.rejects(detail(cid),/Active HRIS/);await db.exec('set role anon');await assert.rejects(detail(cid),/permission denied/);
 });

 await test('Approved principal corrections preserve history, reinstate excess write-offs and expose a refund due',async()=>{
  await db.exec(`reset role;update inventory_recon.reports set status='Finance verified',charge_status='Approved',submission=2,proposed=7000,company_absorbed=35000,charges=jsonb_set(charges,'{0,amount}','7000'),hr_id='${id(9)}',hr_at=now(),kay_id='${id(10)}',kay_at=now(),bod_id='${id(4)}',bod_at=now() where id='${rid}';set role authenticated;`);
  await actor(9);await act('adopt_revision',cid,{reason:'All approvers accepted the corrected individual allocation'});const c=await detail(cid);assert.deepEqual([c.approved_amount,c.recovered,c.writeoffs,c.balance,c.refund_due],[7000,10000,0,0,3000]);assert.equal(c.authority_status,'Missing');assert.ok(c.events.some(e=>e.kind==='Reinstate write-off'));
 });
 await test('Refunds require separate proof and Finance verification and reduce net recovery without issuing money',async()=>{
  claim=id(303);await act('claim_save',cid,{claim_id:claim,method:'Refund',amount:3000,paid_on:'2026-11-10',reference:'REFUND-001',line_reference:'EMP-2'});await upload('Payment receipt',claim);await upload('Payment settlement',claim);await act('claim_submit',cid,{claim_id:claim});assert.equal((await detail(cid)).refund_due,3000);await actor(3);await act('claim_verify',cid,{claim_id:claim,reason:'Refund receipt and transfer independently verified',checked:true});const c=await detail(cid);assert.deepEqual([c.balance,c.recovered,c.refund_due,c.refunds],[0,7000,0,3000]);
 });
 await test('A 10,000 charge with 2,000 scheduled and 1,500 actually paid leaves exactly 8,500',async()=>{
  cid=id(211);const r2=id(111);await db.exec(`reset role;insert into inventory_recon.reports select (jsonb_populate_record(null::inventory_recon.reports,to_jsonb(r)||jsonb_build_object('id','${r2}','reference','FIXTURE-SECOND','location','Second fixture stockroom','submission',1,'proposed',10000,'company_absorbed',32000,'charges',jsonb_set(r.charges,'{0,amount}','10000')))).* from inventory_recon.reports r where id='${rid}';set role authenticated;`);
  await actor(9);await act('create_case',cid,{report_id:r2,employee_id:id(2)});await act('terms',cid,{signed_on:'2026-11-01',reference:'SIGNED-002',basis:'Fixture signed installment authority',terms:[{date:'2026-11-05',amount:2000},{date:'2026-11-20',amount:8000}]});await upload('Notice');await upload('Signed authority');await act('authority_submit',cid,{reason:'Signed installment documents attached'});await act('authority_hr',cid,{reason:'HR verifies signed terms and response',checked:true});await actor(3);await act('authority_finance',cid,{reason:'Finance independently reviewed authority',checked:true});
  await actor(9);claim=id(311);await act('claim_save',cid,{claim_id:claim,method:'External payroll',amount:1500,paid_on:'2026-11-05',cutoff:'2026-11-05',reference:'PAYROLL-003',line_reference:'EMP-2'});await upload('Payroll deduction line',claim);await upload('Payroll settlement',claim);await act('claim_submit',cid,{claim_id:claim});await actor(3);await act('claim_verify',cid,{claim_id:claim,reason:'Actual 1500 deduction and settlement verified',checked:true});const c=await detail(cid);assert.deepEqual([c.balance,c.recovered,c.schedule[0].scheduled_amount,c.schedule[0].actual_amount,c.schedule[0].status],[8500,1500,2000,1500,'Adjusted']);
 });
 await test('Finance cannot verify its own evidence, even after a different user submits it',async()=>{
  claim=id(312);await act('claim_save',cid,{claim_id:claim,method:'Direct payment',amount:500,paid_on:'2026-11-06',reference:'CASH-004',line_reference:'EMP-2'});await upload('Payment receipt',claim);await upload('Payment settlement',claim);await actor(9);await act('claim_submit',cid,{claim_id:claim});await actor(3);await assert.rejects(act('claim_verify',cid,{claim_id:claim,reason:'Self-prepared evidence must not pass',checked:true}),/independent/);await act('claim_return',cid,{claim_id:claim,reason:'Request independently prepared evidence'});assert.equal((await detail(cid)).reserved,0);
 });
 await test('Reused employee-line evidence is rejected across different charge cases',async()=>{
  await actor(9);const used=await row('select 1 value');assert.equal(used.value,1);
  await db.exec('reset role');const hash=(await row('select sha256 from inventory_recon.proof_uses where claim_id=$1',[id(301)])).sha256;await actor(9);
  claim=id(313);await act('claim_save',cid,{claim_id:claim,method:'Direct payment',amount:500,paid_on:'2026-11-06',reference:'CASH-005',line_reference:'EMP-2'});await upload('Payment receipt',claim,hash);await upload('Payment settlement',claim);await assert.rejects(act('claim_submit',cid,{claim_id:claim}),/unique constraint/);assert.equal((await detail(cid)).reserved,0);
 });
 await test('Transfers keep entity ownership; exiting blocks payroll collection; skipping never counts as paid',async()=>{
  await db.exec(`reset role;update public.hris_users set business_unit_id='${id(12)}',status='Inactive' where id='${id(2)}';set role authenticated;`);await actor(9);claim=id(314);await act('claim_save',cid,{claim_id:claim,method:'External payroll',amount:500,paid_on:'2026-11-05',cutoff:'2026-11-05',reference:'PAYROLL-005',line_reference:'EMP-2'});await upload('Payroll deduction line',claim);await upload('Payroll settlement',claim);await assert.rejects(act('claim_submit',cid,{claim_id:claim}),/Exited employees/);assert.equal((await detail(cid)).unit,id(11));await act('defer_cutoff',cid,{cutoff:'2026-11-20',reason:'Deferred pending an agreed settlement schedule'});const c=await detail(cid);assert.equal(c.balance,8500);assert.equal(c.authority_status,'Missing');assert.equal(c.schedule[1].status,'Excluded');
 });
 console.log(`${passed} inventory recovery database scenarios passed.`);
}catch(e){console.error(e.message,e.detail||'',e.where||'',e.position, e.query?.slice(Math.max(0,Number(e.position)-220),Number(e.position)+120));process.exitCode=1;}finally{await db.close();}
