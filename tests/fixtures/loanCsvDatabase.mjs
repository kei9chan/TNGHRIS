import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
export const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
export async function setup(){
  const db=new PGlite();
  await db.exec(`create role anon;create role authenticated;create schema private;create schema auth;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
    create function public.current_hris_user_id() returns uuid language sql stable as $$select auth.uid()$$;
    create table hris_users(id uuid primary key,full_name text,employee_id text,status text,is_duplicate boolean,business_unit_id uuid);
    create table payroll_access_scopes(id uuid primary key,name text,business_unit_id uuid,kind text);
    create table permissions(actor uuid,scope uuid);
    create table payroll_debts(id uuid primary key,employee_id uuid,authority_reference text,issued_on date,debt_source text,status text,balance numeric);
    create function private.payroll_debt_creator(scope_id uuid) returns boolean language sql stable as $$select exists(select from public.permissions where actor=auth.uid() and scope=scope_id)$$;
    create function private.payroll_package_permission(emp uuid,scope_id uuid,op text) returns boolean language sql stable as $$select private.payroll_debt_creator(scope_id) and exists(select from public.hris_users where id=emp and full_name<>'Restricted Person')$$;
    create function public.create_payroll_debt_record(p_id uuid,p_payload jsonb) returns uuid language plpgsql as $$
    begin
      if p_payload->>'issuedOn' is null or (p_payload->>'firstDate')::date<(p_payload->>'issuedOn')::date or nullif(p_payload->>'signedOn','') is not null and (p_payload->>'signedOn')::date is null then raise exception 'invalid dates';end if;
      insert into public.payroll_debts values(p_id,(p_payload->>'employeeId')::uuid,p_payload->>'authorityReference',(p_payload->>'issuedOn')::date,p_payload->>'source','Draft',(p_payload->>'openingBalance')::numeric);
      return p_id;
    end$$;`);
  for(const n of [10,11])await db.query("insert into payroll_access_scopes values($1,$2,$1,'business_unit')",[id(n),n===10?'North':'South']);
  for(const [actor,scope] of [[1,10],[1,11],[2,10]])await db.query('insert into permissions values($1,$2)',[id(actor),id(scope)]);
  for(const [n,name,code,scope,status,dupe] of [[1,'HR Wide','HR-1',10,'Active',false],[2,'HR North','HR-2',10,'Active',false],[3,'Cruz, Ana','TNG-010',10,'Active',false],[4,'Diaz, Ben','TNG - 020',11,'Active',false],[5,'Restricted Person','TNG-030',10,'Active',false],[6,'Inactive Person','TNG-040',11,'Inactive',false],[7,'Other Employee','TNG-S-099',11,'Active',false],[8,'Reyes, Cam',null,11,'Active',false],[9,'Duplicate Person','TNG-050',10,'Active',true]])
    await db.query('insert into hris_users values($1,$2,$3,$4,$5,$6)',[id(n),name,code,status,dupe,id(scope)]);
  const file=(await readdir('supabase/migrations')).find(s=>s.endsWith('_loan_csv_review_drafts.sql'));
  await db.exec(await readFile('supabase/migrations/'+file,'utf8'));return db;
}
export async function invoke(db,actor,name,args={}){
  if(!/^[a-z_]+$/.test(name)||Object.keys(args).some(k=>!/^p_[a-z_]+$/.test(k)))throw Error('Unexpected RPC');
  await db.query("select set_config('test.actor',$1,false)",[actor?id(actor):'']);
  await db.exec('set role '+(actor?'authenticated':'anon'));
  try{
    const keys=Object.keys(args);
    return (await db.query('select public.'+name+'('+keys.map((k,i)=>k+'=> $'+(i+1)).join(',')+') r',Object.values(args).map(x=>typeof x==='object'&&x!==null?JSON.stringify(x):x))).rows[0].r;
  }finally{await db.exec('reset role');}
}
