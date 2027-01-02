import {setup} from './documentFixture.mjs';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {db,login,scalar,hr,board,worker,a,b,outsider}=await setup();
const call=(op,p={})=>scalar('select public.assignment_review($1,$2)',[op,JSON.stringify(p)]);
try{
await db.exec(`alter table hris_users add column position text,add column reports_to text;
create table employee_lifecycle.assignments(employee uuid,classification text,effective date);
create table org_chart_assignments(user_id uuid,business_unit_id uuid,is_approved boolean,effective_from date,effective_until date,reports_to_user_id uuid);
create table shift_assignments(employee_id uuid,date date,business_unit_id uuid);
create table ntes(recipient_employee_id uuid,issued_by_user_id uuid,created_at timestamptz);
insert into ntes values('${worker}','${hr}',now());
insert into shift_assignments values('${worker}',current_date,'${b}');
insert into employee_lifecycle.assignments values('${worker}','Consultant',current_date);
insert into org_chart_assignments values('${worker}','${b}',true,current_date,null,'${hr}');
update hris_users set reports_to='${hr}' where id='${worker}';`);
const hash=()=>Promise.all(['hris_users','payroll_pay_packages','private.employer_history','private.doc_batches','private.doc_copies','shift_assignments','ntes'].map(t=>scalar('select md5(coalesce(jsonb_agg(r order by r::text)::text,\'[]\')) from '+t+' r')));
const before=await hash();
await db.exec(readFileSync('supabase/migrations/20270102160000_assignment_review.sql','utf8'));
assert.equal(await call('access'),false);
await db.exec(`insert into private.assignment_owner(person,identity_id) values('${board}','${board}');insert into private.assignment_baseline values('${worker}',true,true,true,'{Supervisor}',null)`);
for(const u of [worker,hr,outsider]){
 await login(u);assert.equal(await call('access'),false);await assert.rejects(call('list'));await assert.rejects(call('save',{id:worker}))
}
for(const role of ['anon','service_role','authenticated']){
 assert.equal(await scalar("select has_table_privilege($1,'private.assignment_notes','SELECT,INSERT,UPDATE,DELETE')",[role]),false);
 assert.equal(await scalar("select has_function_privilege($1,'public.assignment_review(text,jsonb)','execute')",[role]),role==='authenticated')
}
await login(board);assert(await call('access'));
const r=await call('list'),x=r.people[0];assert.equal(x.id,worker);assert.equal(x.links.length,5);assert.equal(x.shifts,1);assert.equal(x.classification,'Consultant');assert.deepEqual(x.payroll,['Company A']);
const draft={kind:'support',host:r.companies[1].id,start:'2027-01-01',end:'2027-01-03',scope:'Check inventory'};
const args={id:worker,source:x.source,revision:0,draft};
for(const bad of [{kind:'submit'},{...draft,end:'2026-12-31'},{...draft,send:'true'},{...draft,scope:[]},{...draft,host:worker}])await assert.rejects(call('save',{...args,draft:bad}));
await assert.rejects(call('save',{...args,source:'old'}));await call('save',args);await assert.rejects(call('save',args));
const y=(await call('list')).people[0];assert.deepEqual(y.draft,draft);assert(!y.stale);
assert.deepEqual(await hash(),before);
await db.exec("delete from shift_assignments");assert((await call('list')).people[0].stale);
await db.exec("update private.assignment_owner set identity_id=gen_random_uuid()");await assert.rejects(call('list'));
console.log('PASS identity binding, staff denial, signals, review versions, stale input and operational isolation');
}finally{await db.close()}
