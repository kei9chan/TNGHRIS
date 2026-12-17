import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const db=new PGlite(),id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const read=s=>fs.readFileSync('supabase/migrations/'+fs.readdirSync('supabase/migrations').find(x=>x.endsWith('_'+s+'.sql')),'utf8');
function fn(migration,name){
 const src=read(migration),match=src.match(new RegExp('create (?:or replace )?function (?:private|public)\\.'+name+'\\(','i'));
 assert.ok(match,name);const tail=src.slice(match.index),delimiter=tail.match(/\bas\s+(\$[\w]*\$)/i);
 return tail.slice(0,tail.indexOf(delimiter[1],delimiter.index+delimiter[0].length)+delimiter[1].length)+';';
}
const actor=n=>db.query("select set_config('test.actor',$1,false)",[id(n+100)]);
const check=async(label,expected)=>{
 const row=(await db.query(`select private.payroll_has_access('prepare_pr','${id(11)}') prep,
   public.check_payroll_operation('prepare_pr','${id(11)}','calculate') calc,
   private.payroll_has_access('authorize_finance','${id(11)}') authorize,
   public.check_payroll_operation('release_payroll','${id(11)}','payment') pay`)).rows[0];
 assert.deepEqual(row,{...expected,pay:false},label);
};
await db.exec(`create role authenticated;create role anon;create schema private;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select current_setting('test.actor')::uuid$$;
 create table hris_users(id uuid primary key,auth_user_id uuid,role text,employee_id text,status text,is_duplicate boolean);
 create table roles(id text primary key,is_active boolean default true);
 create table user_roles(user_id uuid,role_id text,is_active boolean default true);
 create table payroll_access_scopes(id uuid primary key,kind text,business_unit_id uuid,processing_mode text);
 create table payroll_access_grants(auth_user_id uuid,scope_id uuid,permission text,revoked_at timestamptz);
 create table payroll_pilot_activations(scope_id uuid);
 create function current_hris_user_id() returns uuid language sql stable set search_path=public as $$
 select id from hris_users where auth_user_id=auth.uid() and status='Active'$$;
 create function private.workflow_user_has_role(uuid,text) returns boolean language sql stable set search_path=public as $$
 select exists(select from user_roles where user_id=$1 and role_id=$2 and is_active)$$;
 create function private.payroll_offset_role(uuid,text) returns boolean language sql stable set search_path=public as $$
 select exists(select from user_roles ur join hris_users h on h.id=ur.user_id join roles r on r.id=ur.role_id
 where h.auth_user_id=$1 and h.status='Active' and not h.is_duplicate and ur.is_active and r.is_active and r.id=$2)$$;
 insert into roles(id) values('Finance Staff'),('Manager'),('Board of Director'),('HR Staff');
 insert into payroll_access_scopes values('${id(10)}','organization',null,'shadow'),('${id(11)}','business_unit','${id(50)}','shadow');
`);
for(const [n,primary,code,active] of [[1,'Manager','TNG-067',true],[2,'Finance Staff','TNG-067',false],[3,'Finance Staff','another',true],[4,'Board of Director','board',true],[5,'HR Staff','staff',true]]){
 await db.query('insert into hris_users values($1,$2,$3,$4,$5,$6)',[id(n),id(n+100),primary,code,active?'Active':'Inactive',!active]);
 await db.query('insert into user_roles(user_id,role_id) values($1,$2)',[id(n),primary]);
}
await db.exec(`insert into user_roles(user_id,role_id) values('${id(1)}','Finance Staff');
 insert into payroll_access_grants select h.auth_user_id,'${id(10)}',p,null
 from hris_users h cross join unnest(array['prepare_pr','authorize_finance','release_payroll']) p where employee_id='TNG-067';
 insert into payroll_access_grants values('${id(103)}','${id(10)}','prepare_pr',null);`);
for(const [m,n] of [['payroll_access_phase1','payroll_actor_id'],['payroll_access_phase1','payroll_scope_covers'],
 ['fix_loans_debt_finance_routing_and_admin_bod_create','payroll_debt_designated_finance'],
 ['loans_debt_finance_workspace','payroll_debt_is_designated_finance'],
 ['payroll_calculation_operators','payroll_calculation_operator'],['payroll_calculation_operators','payroll_has_access'],
 ['payroll_comparison_pilot_phase9','check_payroll_operation']])await db.exec(fn(m,n));
await actor(1);await check('before fix',{prep:false,calc:false,authorize:true});
await db.exec(read('active_finance_preparer'));
await check('secondary Finance role',{prep:true,calc:true,authorize:true});
await db.exec("update payroll_access_scopes set processing_mode='off' where kind='business_unit'");
await check('off',{prep:true,calc:false,authorize:true});
await db.exec("update payroll_access_scopes set processing_mode='shadow'; update payroll_access_grants set revoked_at=now() where permission='prepare_pr'");
await check('revoked grant',{prep:false,calc:false,authorize:true});
await db.exec("update payroll_access_grants set revoked_at=null;update user_roles set is_active=false where role_id='Finance Staff'");
await check('inactive secondary role',{prep:false,calc:false,authorize:true});
await db.exec("update user_roles set is_active=true");
for(const n of [2,3,5]){await actor(n);await check('wrong reviewer or disabled user',{prep:false,calc:false,authorize:false});}
await actor(4);await check('board access preserved',{prep:true,calc:true,authorize:false});
await db.close();console.log('PASS: active dual-role preparer, inactive duplicate, restricted Finance, revocation, disabled role, BOD, processing off, payment blocked.');
