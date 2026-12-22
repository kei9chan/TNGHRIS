import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {schema,migration,id,sample} from './fixtures/loanPartyDatabase.mjs';
import {invoke} from './fixtures/loanCsvDatabase.mjs';

const db=new PGlite();
const rpc=(actor,fn,args={})=>invoke(db,actor,fn,args);
const migrations='supabase/migrations/';
const sqlFile=suffix=>readFileSync(migrations+readdirSync(migrations).find(f=>f.endsWith(suffix)),'utf8');
const sign=n=>'data:image/png;base64,'+Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(120,n)]).toString('base64');
const query=async(q,args=[])=>(await db.query(q,args)).rows;
const originals=()=>Promise.all(['private.loan_acknowledgments','payroll_debts','payroll_debt_schedule','payroll_debt_documents',
  'private.loan_manual_deductions','private.loan_party_reviews','telegram_private.jobs'].map(t=>query('select to_jsonb(r) record from '+t+' r order by to_jsonb(r)::text')));
const oldForm=async emp=>{
  const p_id=id(20+emp);
  await rpc(1,'create_payroll_debt_record',{p_id,p_payload:sample(emp)});
  const row=(await rpc(1,'company_loan_register')).loans.find(l=>l.id===p_id);
  await rpc(emp,'sign_loan_acknowledgment',{p_id:row.acknowledgment.id,p_name:'Sample '+emp,p_signature:sign(0)});
  return {p_debt:p_id,p_original:row.acknowledgment.id};
};
const nextYear=new Date().getUTCFullYear()+1;
const fields={employer:'ATHOUSANDCONCEPTS INC.',creditor:'ATHOUSANDCONCEPTS INC.',original:'12000.00',
  paid:'2000.00',opening:'10000.00',balance_as_of:'2025-12-10',issued:'2025-10-22',method:'Cash',first_date:nextYear+'-01-05',
  cutoffs:'24',installment:'416.67',reason:'Correct the schedule',release:'Voucher 1',ledger:'Ledger 2',agreement:'Terms 3',
  evidence:'INTERNAL-ONLY',authority:'INTERNAL-ONLY'};
const save=async(k,changes)=>{
  const h=await rpc(8,'get_company_supplement',k);
  return rpc(8,'save_company_supplement',{...k,p_revision:h.versions.length,p_basis:h.basis,p_fields:{...fields,...changes}});
};
const read=(k,actor=8)=>rpc(actor,'get_supplement_review',{p_original:k.p_original});
const act=(k,actor,p_action,state,overrides={})=>rpc(actor,'act_on_supplement_review',{p_original:k.p_original,p_action,p_expected:state.key,
 p_input:{confirmed:true,termsChecked:true,releaseChecked:true,ledgerChecked:true,balance:'10000.00',digest:state.packet?.digest,
   note:'Checked sample records',signature:sign(actor),name:'Sample '+actor,...overrides}});
try{
 await db.exec(schema);
 const keys=[];
 for(const emp of [2,3,4])keys.push(await oldForm(emp));
 await db.exec(migration);
 await db.exec(sqlFile('_company_supplements.sql'));
 await db.exec(readFileSync('tests/fixtures/supplementRouting.sql','utf8'));
 const baseline=await originals();
 await db.exec('begin');
 await db.exec(sqlFile('_supplement_review.sql'));
 await db.exec('rollback');
 assert.equal((await query("select to_regclass('private.supplement_assignments') t"))[0].t,null);
 assert.deepEqual(await originals(),baseline);
 await db.exec(sqlFile('_supplement_review.sql'));
 for(const k of keys)await save(k,{pending:'Resolve old credits'});
 await db.exec(`insert into private.supplement_assignments(original_id,initial_revision,assignee,priority)
    select original_id,id,private.loan_role(null,'finance'),row_number() over(order by debt_id) from private.company_supplements`);
 const queue=await rpc(8,'supplement_queue');
 assert.deepEqual(queue.map(x=>x.original),keys.map(k=>k.p_original));
 assert.deepEqual(await rpc(6,'supplement_queue'),[]);
 await assert.rejects(rpc(0,'supplement_queue'));
 await assert.rejects(read(keys[0],6));
 await assert.rejects(read(keys[0],3));
 assert.equal(await read(keys[0],2),null);
 for(const k of keys){
   const open=await read(k);
   assert.equal(open.finance,true);assert.match(open.blocked,/open questions/);
   await assert.rejects(act(k,8,'verified',open));
   await assert.rejects(act(k,7,'issued',open));
 }
 assert.equal((await query('select * from notifications')).length,0);
 const [first,second,third]=keys;
 for(const invalid of [{paid:'100.00'},{first_date:'2020-01-05'},{cutoffs:'12'},{installment:'416.671'},{release:''}]){
   await save(first,invalid);
   const open=await read(first);
   assert.ok(open.blocked);await assert.rejects(act(first,8,'verified',open));
 }
 await save(first,{});
 let open=await read(first);
 assert.equal(open.packet.schedule.length,24);
 assert.deepEqual(open.packet.schedule.at(-1),{date:nextYear+'-12-20',amount:416.59});
 assert.equal(open.packet.schedule.reduce((n,r)=>n+Math.round(r.amount*100),0),1000000);
 for(const other of [1,2,3,6,7,9])await assert.rejects(act(first,other,'verified',open));
 for(const wrong of [{balance:'9000'},{confirmed:false},{releaseChecked:false},{termsChecked:false},{ledgerChecked:false},{digest:'changed'}])
   await assert.rejects(act(first,8,'verified',open,wrong));
 await act(first,8,'verified',open);
 await assert.rejects(act(first,8,'verified',open));
 const old=await read(first,7);
 assert.equal(old.status,'verified');assert.equal(await read(first,2),null);
 await save(first,{ledger:'New evidence 4'});
 await assert.rejects(act(first,7,'issued',old));
 open=await read(first);assert.equal(open.status,'pending');
 await act(first,8,'verified',open);
 const approved=await read(first,7);
 await assert.rejects(act(first,8,'issued',approved));
 await assert.rejects(act(first,7,'issued',approved,{signature:sign(0)}));
 await act(first,7,'issued',approved);
 await assert.rejects(act(first,7,'issued',approved));
 const review=await read(first,2);
 assert.equal(review.canSign,true);assert.equal(review.status,'issued');
 assert.doesNotMatch(JSON.stringify(review),/INTERNAL-ONLY|Checked sample/);
 await assert.rejects(save(first,{reason:'Attempt to modify issued copy'}));
 await assert.rejects(act(first,3,'signed',review));
 await assert.rejects(act(first,2,'signed',review,{signature:sign(0)}));
 await assert.rejects(act(first,2,'signed',review,{digest:'wrong'}));
 await act(first,2,'signed',review);
 await assert.rejects(act(first,2,'signed',review));
 const signed=await read(first,2);
 assert.equal(signed.status,'signed');assert.equal(signed.borrowerSignature,sign(2));
 assert.deepEqual(signed.packet,review.packet);
 assert.equal((await query('select count(*)::int n from notifications where user_id=$1',[id(2)]))[0].n,1);
 await assert.rejects(save(first,{ledger:'Overwrite attempt'}));
 await act(second,8,'changes',await read(second));
 await save(second,{});
 await act(second,8,'verified',await read(second));
 await act(second,7,'issued',await read(second,7));
 const toDispute=await read(second,3);
 await act(second,3,'disputed',toDispute);
 await assert.rejects(act(second,3,'signed',toDispute));
 assert.equal((await read(second)).status,'disputed');
 await save(second,{reason:'Updated with new confirmation'});
 assert.equal((await read(second)).status,'pending');
 await save(third,{});
 await act(third,8,'verified',await read(third));
 await act(third,7,'issued',await read(third,7));
 const released=await read(third,4);
 await db.query('update hris_users set business_unit_id=$1 where id=$2',[id(11),id(4)]);
 await assert.rejects(act(third,4,'signed',released));
 await db.query('update hris_users set business_unit_id=$1 where id=$2',[id(12),id(4)]);
 await act(third,7,'withdrawn',await read(third,7));
 await assert.rejects(act(third,4,'signed',released));
 await assert.rejects(query('delete from private.supplement_decisions'));
 await assert.rejects(query("update private.supplement_assignments set priority=1"));
 await db.exec('set role authenticated');
 await assert.rejects(query('select * from private.supplement_decisions'));
 await db.exec('reset role');
 assert.deepEqual(await originals(),baseline);
 assert.ok((await rpc(1,'company_loan_register')).loans.every(l=>l.identity.blocked));
 console.log('PASS three assigned reviews, roles, reconciliation, dates, rounding, stale edits, signed copies, recall, dispute, unit move, rollback and unchanged payroll');
}finally{await db.close()}
