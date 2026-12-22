import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {build} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';
import {schema,migration,id,sample,proof} from './fixtures/loanPartyDatabase.mjs';
import {invoke} from './fixtures/loanCsvDatabase.mjs';

const folder='supabase/migrations/';
const file=suffix=>readFileSync(folder+readdirSync(folder).find(name=>name.endsWith(suffix)),'utf8');
const db=new PGlite();
const rpc=(actor,fn,args)=>invoke(db,actor,fn,args);
const query=async(sql,values=[])=>(await db.query(sql,values)).rows;
const create=async(n,emp,extra)=>{
 await rpc(1,'create_payroll_debt_record',{p_id:id(n),p_payload:{...sample(emp),...extra}});
 return (await rpc(1,'company_loan_register')).loans.find(l=>l.id===id(n)).acknowledgment.id;
};
const signature=n=>'data:image/png;base64,'+Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(120,n)]).toString('base64');
const inbox=actor=>query("select * from notifications where user_id=$1 and link like '/loan-acknowledgments/%'",[id(actor)]);
const jobs=actor=>query('select * from telegram_private.jobs where user_id=$1',[id(actor)]);
const eligible=async request=>(await query('select private.notify_signature_request($1) ok',[request]))[0].ok;
const canSend=async request=>(await query('select telegram_private.deliverable_before_theft(j) ok from telegram_private.jobs j where entity_id=$1',[request]))[0]?.ok;
const sign=(emp,p_id)=>rpc(emp,'sign_loan_acknowledgment',{p_id,p_name:'Example signer',p_signature:signature(emp)});
const snapshot=async()=>Promise.all(['private.loan_acknowledgments','payroll_debts','payroll_debt_schedule'].map(t=>query('select to_jsonb(r) as row from '+t+' r order by id')));
const fixture=`
 alter table telegram_private.accounts add column chat_id bigint;
 alter table telegram_private.jobs add column user_id uuid,add column chat_id bigint,add column kind text,
 add column path text,add column event_key text,add column payload jsonb,add unique(user_id,event_key);
 create function telegram_private.schedule_alerts_before_loan_ack() returns void language sql as $$select null::void$$;
 create function telegram_private.deliverable_before_loan_ack(j telegram_private.jobs) returns boolean language sql as $$select true$$;
 create function telegram_private.enqueue(p_user uuid,p_category text,p_key text,p_entity uuid default null,p_path text default '/notifications',p_payload jsonb default '{}') returns void language sql as $$
   insert into telegram_private.jobs(user_id,chat_id,kind,category,event_key,entity_id,path,payload,state)
   select user_id,chat_id,'notification',p_category,p_key,p_entity,p_path,p_payload,'pending' from telegram_private.accounts
   where user_id=p_user on conflict(user_id,event_key) do nothing
 $$;
 create function telegram_private.ordinary_notice() returns trigger language plpgsql as $$
 begin perform telegram_private.enqueue(new.user_id::uuid,'general','notification:'||new.id,null,new.link);return new;end $$;
 create trigger telegram_queue after insert on notifications for each row execute function telegram_private.ordinary_notice();
 insert into telegram_private.accounts(user_id,chat_id) values ('${id(2)}',102),('${id(3)}',103),('${id(4)}',104),('${id(6)}',-106);
`;
try{
 await db.exec(schema);
 const legacy=await create(21,2,{});
 await sign(2,legacy);
 const agency=await create(22,4,{source:'SSS Salary Loan'});
 await db.exec(migration);
 await db.exec(file('_company_supplements.sql'));
 await db.exec(readFileSync('tests/fixtures/supplementRouting.sql','utf8'));
 await db.exec(file('_supplement_review.sql'));
 await db.exec(fixture);
 const alerts=file('_signature_notices.sql');
 await db.query("select telegram_private.enqueue($1,'loan_ack','loan-ack:'||$2::text||':'||(now() at time zone 'Asia/Manila')::date,$2::uuid,'/dashboard')",[id(4),agency]);
 await db.exec("update telegram_private.jobs set state='sent'");
 const before=await snapshot();
 await db.exec('begin');await db.exec(alerts);await db.exec('rollback');
 await db.exec(alerts);
 const declaration=readFileSync('modules/payroll/BorrowerDeclaration.tsx','utf8').match(/borrowerDeclaration = '([^']+)'/)[1];
 const upgrade=file('_borrower_declaration.sql');
 await db.exec('begin');await db.exec(upgrade);await db.exec('rollback');
 await db.exec(upgrade);
 const originalCopy=await rpc(2,'loan_acknowledgment_form',{p_id:legacy});
 assert.equal(originalCopy.accountDeclaration,undefined);
 assert.equal(await eligible(agency),true);
 assert.equal(await eligible(agency),true);
 assert.equal((await inbox(4)).length,1);
 assert.equal((await jobs(4)).length,1);
 assert.equal((await jobs(4))[0].state,'sent');
 assert.equal((await inbox(4))[0].link,'/loan-acknowledgments/'+agency);
 assert.equal(await eligible(legacy),false);
 assert.deepEqual(await snapshot(),before);

 const off=await create(23,5,{source:'HDMF Calamity Loan'});
 assert.equal((await inbox(5)).length,1);assert.equal((await jobs(5)).length,0);
 await db.query('insert into telegram_private.accounts values($1,105)',[id(5)]);
 await eligible(off);assert.equal((await jobs(5)).length,1);
 const bad=await create(24,6,{source:'HDMF Salary Loan'});
 assert.equal((await inbox(6)).length,1);assert.equal((await jobs(6)).length,0);
 const held=await create(25,3,{employer:proof().employer,creditor:proof().creditor});
 assert.equal((await inbox(3)).length,0);
 await db.query("select telegram_private.enqueue($1,'loan_ack','manual',$2,'/dashboard')",[id(3),held]);
 assert.equal((await jobs(3)).length,0);
 await db.query("insert into payroll_debt_documents(debt_id,added_by,status,source_type,secure_url,document_title) values($1,$2,'Accepted','Link','https://example.invalid/receipt','Receipt')",[id(25),id(1)]);
 await rpc(8,'review_loan_parties',{p_id:id(25),p_revision:1,p_fields:proof(3),p_verify:true});
 assert.equal((await inbox(3)).length,1);assert.equal((await jobs(3)).length,1);
 assert.equal((await jobs(3))[0].path,'/loan-acknowledgments/'+held);
 assert.equal(await canSend(held),true);
 await db.query('update hris_users set business_unit_id=$1 where id=$2',[id(10),id(3)]);
 assert.equal(await canSend(held),false);
 await db.query('update hris_users set business_unit_id=$1 where id=$2',[id(11),id(3)]);
 const companySign=(who,extra={})=>rpc(who,'sign_loan_acknowledgment',{
   p_id:held,p_revision:2,p_signature:signature(3),p_name:'Sample 3',...extra});
 const unmodified=await snapshot();
 await assert.rejects(companySign(3),/declaration/);
 await assert.rejects(companySign(3,{p_declaration:'yes'}),/declaration/);
 await assert.rejects(companySign(4,{p_declaration:declaration}),/unavailable/);
 await assert.rejects(companySign(3,{p_declaration:declaration}),/active HRIS account/);
 assert.deepEqual(await snapshot(),unmodified);
 await db.exec('update hris_users set auth_user_id=id');
 await db.exec('begin');
 await companySign(3,{p_declaration:declaration});
 assert.equal((await rpc(3,'loan_acknowledgment_form',{p_id:held})).accountDeclaration,declaration);
 await db.exec('rollback');
 await rpc(3,'respond_loan_acknowledgment',{p_id:held,p_state:'Disputed',p_note:'Check credit'});
 assert.equal(await canSend(held),false);
 await sign(4,agency);assert.equal(await canSend(agency),false);
 await db.query("insert into private.loan_acknowledgments(debt_id,employee_id,version,snapshot) select debt_id,employee_id,version+1,snapshot from private.loan_acknowledgments where id=$1",[agency]);
 assert.equal((await inbox(4)).length,2);
 const repeat=(await jobs(4)).find(j=>j.entity_id!==agency);
 assert.equal(repeat.payload.again,true);assert.equal(repeat.payload.supplement,false);
 await db.query("insert into private.loan_acknowledgments(debt_id,employee_id,version,snapshot) select debt_id,employee_id,version+1,snapshot from private.loan_acknowledgments where id=$1",[repeat.entity_id]);
 assert.equal(await canSend(repeat.entity_id),false);

 const k={p_debt:id(21),p_original:legacy};
 const initial=await rpc(8,'get_company_supplement',k);
 const latest=await rpc(8,'save_company_supplement',{...k,p_basis:initial.basis,p_revision:0,p_fields:{
   employer:proof().employer,creditor:proof().creditor,reason:'Correct credits',method:'Cash',release:'Receipt',ledger:'Statement',
   agreement:'Agreement',evidence:'Sample docs',balance_as_of:'2025-12-10',issued:'2025-10-01',
   first_date:(new Date().getUTCFullYear()+1)+'-01-05',original:'12000',paid:'0',opening:'12000',cutoffs:'24',installment:'500'}});
 await db.query("insert into private.supplement_assignments(original_id,initial_revision,assignee,priority) select original_id,id,$1,1 from private.company_supplements where original_id=$2",[id(8),legacy]);
 const act=async (who,p_action,extra={})=>{
   const review=await rpc(who,'get_supplement_review',{p_original:legacy});
   return rpc(who,'act_on_supplement_review',{p_original:legacy,p_action,p_expected:review.key,p_input:{...extra,note:'Evidence verified',name:'Example '+who,
     balance:'12000',confirmed:true,digest:review.packet.digest,signature:signature(who+10),releaseChecked:true,ledgerChecked:true,termsChecked:true}});
 };
 assert.ok(latest.versions.length);
 assert.equal((await inbox(2)).length,0);
 await act(8,'verified');assert.equal((await inbox(2)).length,0);assert.equal((await jobs(2)).length,0);
 const prior=await snapshot();
 const issue=await act(7,'issued');
 assert.equal((await inbox(2)).length,1);
 const notice=(await inbox(2))[0];assert.match(notice.title,/New signature/);
 assert.equal(notice.link,'/loan-acknowledgments/'+legacy+'#supplement');
 assert.equal(await eligible(issue.id),true);assert.equal(await eligible(issue.id),true);
 assert.equal((await jobs(2)).length,1);
 const j=(await jobs(2))[0];
 assert.deepEqual(j.payload,{again:true,supplement:true});assert.equal(j.path,notice.link);
 assert.equal(await canSend(issue.id),true);
 await assert.rejects(act(2,'signed'),/declaration/);
 await assert.rejects(act(2,'signed',{declaration:'incorrect'}),/declaration/);
 assert.equal(await canSend(issue.id),true);
 assert.deepEqual(await query('select * from private.borrower_declarations'),[]);
 await act(2,'signed',{declaration});
 const copy=await rpc(2,'get_supplement_review',{p_original:legacy});
 assert.equal(copy.accountDeclaration,declaration);
 assert.equal(copy.status,'signed');
 assert.deepEqual(await rpc(2,'loan_acknowledgment_form',{p_id:legacy}),originalCopy);
 assert.equal((await query('select account_id from private.borrower_declarations'))[0].account_id,id(2));
 await assert.rejects(query('delete from private.borrower_declarations'));
 console.log('PASS required account declaration on both signing paths, mismatched login, rollback and unchanged signed original');
 assert.equal(await canSend(issue.id),false);assert.equal(await eligible(issue.id),false);
 assert.deepEqual(await snapshot(),prior);
 await db.query("insert into notifications(user_id,type,title,link,dedupe_key) values($1,'GENERAL','Other','/dashboard','other')",[id(2)]);
 assert.equal((await jobs(2)).filter(x=>x.category==='general').length,1);
 await db.exec('set role authenticated');
 await assert.rejects(query('select * from private.borrower_declarations'));
 await assert.rejects(query("select private.supplement_review(null,'signed',null,null)"),/permission denied/);
 await assert.rejects(query('select private.notify_signature_request($1)',[agency]));
 await db.exec('reset role');
 console.log('PASS signature alerts, approval hold, re-sign, exact form, duplicate and stale suppression, private chat, inbox fallback and unchanged payroll');
}finally{await db.close()}

// Only the worker's formatting and link code is needed for these checks.
const src=readFileSync('server/telegram.ts','utf8');
const output=await build({stdin:{contents:src.slice(src.indexOf('export function telegramUrl'),src.indexOf('export async function telegramSend')),loader:'ts'},write:false,format:'esm',bundle:true});
const {telegramUrl,telegramMessage}=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].text).toString('base64'));
const path='/loan-acknowledgments/'+id(21);
assert.equal(telegramUrl(path),'https://hris.thenextperience.com'+path);
assert.equal(telegramUrl(path+'#supplement'),'https://hris.thenextperience.com'+path+'#supplement');
for(const wrong of [path+'/other',path+'?return=xx','/loan-acknowledgments/../profile',path+'#other','//outside.invalid/']){
 assert.equal(telegramUrl(wrong),'https://hris.thenextperience.com/notifications');
}
assert.match(telegramMessage({category:'loan_ack',payload:{again:true,supplement:true}}),/sign the approved loan supplement/);
assert.match(telegramMessage({category:'loan_ack',payload:{again:true}}),/revised loan acknowledgment/);
assert.match(telegramMessage({category:'loan_ack'}),/ready to sign/);
console.log('PASS private Telegram links and distinct first and repeat signature wording');
