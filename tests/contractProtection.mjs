import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {signingSetup,reviewedCopy} from './signingFixture.mjs';
const f=await signingSetup();
const {db,login,board,worker,hr,outsider,entity,rpc,scalar}=f;
const query=(q,...args)=>db.query(q,args);
const terms={position:'Operations Lead',basic:'25000.00',basis:'monthly',effective:'2027-01-01',annexes:'Annex A',verified:true};
try{
 await f.confirmEmployer();
 const legacy=await reviewedCopy(f,'employment_contract');
 const before=()=>scalar("select md5(json_agg(h order by id)::text) from hris_users h");
 const payroll=()=>scalar("select md5(json_agg(p)::text) from payroll_pay_packages p");
 const frozen=await Promise.all([before(),payroll()]);
 await db.exec(readFileSync('supabase/migrations/20270101193000_contract_protection.sql','utf8'));
 assert.deepEqual(await Promise.all([before(),payroll()]),frozen);
 assert.equal(await scalar('select count(*)::int from private.contract_batches'),0);
 await legacy.prepare();
 await reviewedCopy(f,'memo');
 for (const role of ['anon','authenticated','service_role']){
 assert.equal(await scalar("select has_table_privilege($1,'private.contract_terms','SELECT,INSERT,UPDATE,DELETE')",[role]),false);
 assert.equal(await scalar("select has_function_privilege($1,'private.document_center_before_contracts(text,jsonb)','execute')",[role]),false);
 }
 const reviewed=async(type)=>{
 const wrapped=async(act,args)=>{
 if(act!=='review')return rpc(act,args);
 await assert.rejects(rpc(act,args),/Check position/);
 await assert.rejects(rpc(act,{...args,terms:{...terms,basic:'-1'}}));
 return rpc(act,{...args,terms});
 };
 return reviewedCopy({...f,rpc:wrapped},type);
 };
 const {batch,copy,prepare,sign,allow,code}=await reviewed('employment_contract');
 const view=()=>rpc('preview',{batch,copy});
 assert.equal((await view()).snapshot.basic,'25000.00');
 await login(outsider);await assert.rejects(view());await login(hr);
 await assert.rejects(query("update private.doc_copies set body='changed' where id=$1",copy));
 await assert.rejects(query("update private.contract_terms set basic=1 where copy_id=$1",copy));
 await assert.rejects(prepare(),/mandate/);
 const authorize=async(mandate,expired=false,wrong=false)=>scalar(`insert into private.employer_authorities(entity,person,mandate,starts,ends,evidence,actor)
 values((select id from private.employer_entities where (id=$1)<>$6 limit 1),$2,$3,current_date-4,current_date+$4::int,'Fixture only',$5) returning id`,[entity,board,mandate,expired?-2:3,hr,wrong]);
 await authorize('Offer letters');await assert.rejects(prepare(),/mandate/);
 await authorize('Employment contracts and addenda',true);await assert.rejects(prepare(),/mandate/);
 await authorize('Employment contracts and addenda',false,true);await assert.rejects(prepare(),/mandate/);
 const auth=await authorize('Employment contracts and addenda');
 await assert.rejects(prepare('agreement',[board,outsider]),/mandate/);
 const request=await prepare(),a={request};
 await login(board);await sign('review',{...a,checked:'yes'});await login(hr);
 const activate=()=>sign('activate',{...a,confirm:'ISSUE ONE'});
 await assert.rejects(activate(),/locked/);
 await allow(request);
 const revoke=()=>query("insert into private.employer_revocations(authority,evidence,actor) values($1,'Revocation',$2)",auth,hr);
 await db.exec('begin');await revoke();await assert.rejects(activate(),/revoked/);await db.exec('rollback');
 await activate();
 for(const actor of [worker,board]){
 await login(actor);const item=await sign('read',a);await code(request,actor);
 const submit=()=>sign('sign',{...a,statement:item.statement,fingerprint:item.fingerprint,typed:item.signer,consent:'yes',code:'782046'});
 await db.exec('begin');await revoke();await assert.rejects(submit(),/revoked/);await db.exec('rollback');
 assert.equal(await submit(),true);
 }
 await assert.rejects(query("update private.doc_sign_steps set signed=now()-interval '1 year' where request=$1",request));
 await assert.rejects(query("update private.doc_sign_requests set completed=now()-interval '1 year' where id=$1",request));
 await query("update private.doc_sign_requests set final_pdf=convert_to('synthetic','UTF8') where id=$1",request);
 await assert.rejects(query("update private.doc_sign_requests set final_pdf=null where id=$1",request));
 await login(hr);await assert.rejects(rpc('retire',{batch,copy}));
 assert.deepEqual(await Promise.all([before(),payroll()]),frozen);
 for(const type of ['renewal','salary_addendum','promotion_addendum']){
 const next=await reviewed(type);
 assert.equal((await rpc('preview',{batch:next.batch,copy:next.copy})).versions.length,1);
 }
 await db.exec("alter table hris_users add column position text;update hris_users set position='New role'");
 assert.equal((await view()).snapshot.position,terms.position);
 assert.equal(await scalar('select count(*)::int from telegram_private.jobs'),0);
 console.log('Contract safeguards, authority, signing, history, legacy and isolation passed');
}finally{await db.close()}
