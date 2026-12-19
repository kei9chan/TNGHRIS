import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
const db=new PGlite({extensions:{pgcrypto}})
const unit='11111111-1111-1111-1111-111111111111', other='22222222-2222-2222-2222-222222222222', person='33333333-3333-3333-3333-333333333333', head='44444444-4444-4444-4444-444444444444'
const scalar=async(sql,params=[])=>Object.values((await db.query(sql,params)).rows[0])[0]
await db.exec(`
create schema private;create schema auth;create schema extensions;create schema punch_station;
create role anon;create role authenticated;
create extension pgcrypto with schema extensions;
create function auth.uid() returns uuid language sql as $$select current_setting('test.actor')::uuid$$;
create function public.current_hris_user_id() returns uuid language sql as $$select auth.uid()$$;
create function public.current_hris_roles() returns text[] language sql as $$select array[current_setting('test.role')]$$;
create function public.current_data_scope() returns jsonb language sql as $$select '{"type":"SPECIFIC","allowedBuIds":["${unit}"]}'::jsonb$$;
create function public.has_feature_permission(text,text) returns boolean language sql as $$select true$$;
create function public.has_active_role(text) returns boolean language sql as $$select $1=any(public.current_hris_roles())$$;
create function public.can_access_hris_user(uuid) returns boolean language sql as $$select $1=auth.uid() or current_setting('test.role')='HR Staff'$$;
create function punch_station.hash(text) returns text language sql as $$select encode(extensions.digest($1,'sha256'),'hex')$$;
create table public.business_units(id uuid primary key,name text);
create table public.hris_users(id uuid primary key,status text,business_unit_id uuid,is_duplicate boolean,employment_status text,end_date date,full_name text,employee_id text,position text,department text);
create table public.business_unit_logos(business_unit_id uuid,logo_path text,is_removed boolean);
create table public.employee_profile_photos(id uuid,employee_id uuid,storage_path text,created_at timestamptz);
create table punch_station.credentials(employee_id uuid primary key,badge_hash text unique,pin_hash text,supervisor_hash text,active boolean);
create table punch_station.tickets(employee_id uuid,method text,used boolean,expires_at timestamptz);
insert into public.business_units values('${unit}','Gootopia MOA'),('${other}','Other');
insert into public.hris_users values('${person}','Active','${unit}',false,'Regular',null,'Demo Person','ABC','Crew','Operations');
insert into punch_station.credentials values('${person}',null,'untouched','unchanged',true);
set test.actor='${head}'; set test.role='HR Staff';`)
await db.exec(readFileSync('supabase/migrations/20261219085500_employee_id_cards.sql','utf8'))
const call=(a,options={},id=person,bu=unit)=>scalar('select public.employee_id_cards($1,$2,$3,$4::jsonb)',[a,bu,id,JSON.stringify(options)])
await db.exec('set role authenticated')
assert.equal((await call('units')).length,1)
await assert.rejects(call('list',{},null,other),/HR access/)
assert.equal((await call('list')).people.length,1)
const layout={items:{},accent:'#aa3311'}
await assert.rejects(call('save',{layout:{...layout,logo:'https://bad.invalid'},design:''}),/Invalid template/)
const saved=await call('save',{layout,design:''})
await assert.rejects(call('save',{layout,design:''}),/Template changed/)
const options={orientation:'horizontal',design:saved.id,photoId:'',revision:''}
assert.equal(await call('view'),null)
assert.ok((await call('issue',options)).ok)
const first=await call('view')
assert.match(first.token,/^[0-9]{24}$/)
await assert.rejects(call('issue',options),/ID changed/)
await db.exec("set test.role='Employee'")
await assert.rejects(call('view'),/unavailable/)
await db.exec("set test.actor='"+person+"'")
assert.equal((await call('view')).token,first.token)
await assert.rejects(call('issue',options),/HR access/)
await assert.rejects(call('save',{layout,design:''}),/HR access/)
await db.exec("reset role;insert into punch_station.tickets values('"+person+"','BADGE',false,now()+interval '1 minute');set test.role='HR Staff';set test.actor='"+head+"';set role authenticated")
await call('refresh',{...options,revision:first.revision,orientation:'vertical',design:''})
const styled=await call('view')
assert.equal(styled.token,first.token);assert.equal(styled.orientation,'vertical')
await assert.rejects(call('replace',{...options,revision:first.revision,reason:'lost'}),/ID changed/)
await call('replace',{...options,revision:styled.revision,reason:'lost'})
const second=await call('view')
assert.notEqual(first.token,second.token)
await db.exec('reset role')
assert.equal(await scalar("select used from punch_station.tickets"),true)
assert.equal(await scalar("select badge_hash=punch_station.hash($1) and pin_hash='untouched' and supervisor_hash='unchanged' from punch_station.credentials",[second.token]),true)
await assert.rejects(db.query("update punch_station.credentials set badge_hash=punch_station.hash($1)",[first.token]),/retired/)
await call('revoke',{revision:second.revision,reason:'lost'})
assert.equal(await call('view'),null)
await db.exec('update punch_station.credentials set active=false')
await assert.rejects(call('issue',options),/suspended/)
await db.exec('update punch_station.credentials set active=true')
await call('issue',options)
await db.exec("update public.hris_users set business_unit_id='"+other+"'")
assert.equal(await scalar('select badge_hash is null from punch_station.credentials'),true)
await db.exec('set role anon')
await assert.rejects(call('list'),/permission denied/)
await db.close()
console.log('PASS: scope, self-service, draft conflict, issuance, reprint, rotation, retirement, stale request, PIN preservation, suspension, transfer and anon denial')
