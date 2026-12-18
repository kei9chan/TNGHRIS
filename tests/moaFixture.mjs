import {PGlite} from '@electric-sql/pglite'
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto'
import {readFileSync} from 'node:fs'
export async function database(){
const db=new PGlite({extensions:{pgcrypto}})
const one=async(sql,args=[])=> (await db.query(sql,args)).rows[0].value
const hr=(action='status',subject=null,confirm=false)=>one('select public.moa_volunteer_hr($1,$2,$3) as value',[action,subject,confirm])
const key='a'.repeat(64)
const kiosk=(action='status',code=null,ticket=null,consent=false,k=key)=>one('select public.moa_volunteer_station($1,$2,$3,$4,$5) as value',[k,action,code,ticket,consent])
const admin=()=>db.exec('set role authenticated;')
const tablet=()=>db.exec('set role anon;')
const count=table=>one('select count(*)::int as value from moa_trial.'+table)
const uid=i=>'00000000-0000-0000-0000-'+String(i).padStart(12,'0')
  await db.exec(`
  create schema extensions;create extension pgcrypto with schema extensions;create schema punch_station;create schema private;
  create role anon; create role authenticated;
  create schema cron;create function cron.schedule(text,text,text) returns int language sql as $$select 1$$;
  create function public.current_hris_user_id() returns uuid language sql as $$select '${uid(40)}'::uuid$$;
  create function public.has_active_role(r text) returns boolean language sql as $$select current_setting('test.hr',true)=r$$;
  create function private.attendance_bu_admin(bu uuid) returns boolean language sql as $$select current_setting('test.scope',true)=bu::text$$;
  create function public.can_access_hris_user(person uuid) returns boolean language sql as $$select person<>'${uid(14)}'::uuid$$;
  create function punch_station.hash(v text) returns text language sql as $$select encode(extensions.digest(v,'sha256'),'hex')$$;
  create table public.hris_users(id uuid primary key, full_name text, employee_id text, business_unit_id uuid, status text, employment_status text, end_date date);
  insert into public.hris_users select ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,'Demo '||i,'T'||i,
    'defed16d-7e65-4570-b9f2-183955d143aa','Active','Regular',null from generate_series(1,16) i;
  update public.hris_users set status='Inactive' where id='${uid(12)}';
  update public.hris_users set business_unit_id=gen_random_uuid() where id='${uid(13)}';
  update public.hris_users set employment_status='Resigned' where id='${uid(15)}';
  update public.hris_users set end_date=current_date-2 where id='${uid(16)}';`)
  for(const name of ['20261218060500_moa_punch_station_pilot','20261218070048_moa_volunteer_trial'])
    await db.exec(readFileSync('supabase/migrations/'+name+'.sql','utf8'))
  return {db,hr,kiosk,one,admin,tablet,count,uid,key}
}

// Exercise the same functions through the actual HR and iPad interfaces.
export async function parallelPilot(){
  const fixture=await database()
  const {db,uid,one}=fixture
  await db.exec(`
    create table public.payroll_access_scopes(id uuid primary key,kind text,business_unit_id uuid);
    insert into public.payroll_access_scopes values ('${uid(55)}','business_unit','defed16d-7e65-4570-b9f2-183955d143aa');
    create function private.payroll_time_permission(uuid,text) returns boolean language sql stable as
      $$select $1='${uid(55)}'::uuid and $2='view'$$;
  `)
  for(const name of ['20261218083200_moa_volunteer_comparison','20261218085000_moa_pilot_daily'])
    await db.exec(readFileSync('supabase/migrations/'+name+'.sql','utf8'))
  const daily=({p_action='status',p_day=null,p_values=null,p_revision=null}={})=>one(
    'select public.moa_pilot_daily($1,$2,$3,$4) as value',[p_action,p_day,p_values?JSON.stringify(p_values):null,p_revision])
  return {...fixture,daily}
}
