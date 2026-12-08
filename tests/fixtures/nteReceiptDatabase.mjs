import {readdir,readFile} from 'node:fs/promises';
import {PDFDocument,StandardFonts} from 'pdf-lib';
import {assignmentDatabase} from './nteAssignmentBase.mjs';
export const id=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
export async function setup(){
 const db=await assignmentDatabase();
 const migrations=async file=>db.exec(await readFile('supabase/migrations/'+file,'utf8'));
 await db.exec(`
 create role service_role;
 create schema net;create schema cron;create schema storage;create schema guest_pulse;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text,metadata jsonb);
 create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds int) returns bigint language sql as $$select 1::bigint$$;
 create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;
 create function guest_pulse.manager_pending(uuid,uuid) returns boolean language sql as $$select false$$;
 create function telegram_private.approval_summary(uuid) returns jsonb language sql as $$select '{}'::jsonb$$;
 create function telegram_private.actor() returns uuid language sql as $$select auth.uid()$$;
 create function private.nte_immutable() returns trigger language plpgsql as $$begin raise exception 'immutable';end$$;
 alter table private.nte_receipts add column non_submission_notice text,add column response_attachment text,add constraint nte_receipts_method_check check(method in ('Employee acknowledgment','Documented service'));
 alter table ntes add column body text,add column nte_code text,add column employee_response_signature_url text,add column employee_response_evidence_url text;
 alter table hris_users add column first_name text,add column last_name text,add column email text,add column is_duplicate boolean default false,add column reports_to uuid;
 alter table auth.users add column email text,add column email_confirmed_at timestamptz;
 create table org_chart_assignments(user_id uuid,department_id uuid,business_unit_id uuid,organizational_level text,is_approved boolean,effective_from date,effective_until date);
 create table roles(id text,is_active boolean);
 create function private.resolve_direct_manager_id(uuid) returns uuid language sql as $$select reports_to from public.hris_users where id=$1$$;
 create table private.nte_followup_recipients(singleton boolean,hr_email text,copy_email text);
 insert into private.nte_followup_recipients values(true,'hr@example.test','director@example.test');
 create or replace view private.nte_followup_cases as select n.id,n.recipient_employee_id,n.approval_version version,(r.nte_id is null and n.status='Issued') awaiting,
 n.nte_number,n.recipient_name_snapshot employee,n.created_at age_from,'since issue'::text age_basis,n.status,r.deadline_exclusive,r.closed_at,null::text decision_status,null::text implementation
 from ntes n left join private.nte_receipts r on r.nte_id=n.id;
 create function private.nte_ack_progress(date) returns table(nte_id uuid,version int,sent int,attempt_days int,service_due date) language sql as $$select id,approval_version,3,3,$1-2 from public.ntes$$;
 `);
 await migrations('20261120063818_nte_automatic_employee_email.sql');
 await db.exec(`alter table private.nte_email_deliveries add column followup_day date, add column notice_version int;
 alter function public.claim_nte_employee_email(uuid) set schema private;
 alter function private.claim_nte_employee_email(uuid) rename to claim_original_nte_employee_email;`);
 await migrations('20261203204657_nte_service_email_pdf.sql');
 await migrations('20261203220431_nte_service_email_existing_worker.sql');
 const serviceMigration=(await readdir('supabase/migrations')).find(name=>name.endsWith('_nte_case_service_and_receipts.sql'));
 if(!serviceMigration)throw Error('NTE service migration missing');
 await migrations(serviceMigration);
 for(const [i,name,role] of [[1,'manager','HR Manager'],[2,'staff','HR Staff'],[3,'ana','Employee'],[4,'bea','Employee'],[5,'director','Board of Director'],[6,'head','Employee'],[7,'manager2','HR Manager']]){
  await db.query("insert into hris_users(id,auth_user_id,first_name,last_name,full_name,email,status,reports_to)values($1,$1,$2,'Test',$3,$4,'Active',$5)",[id(i),name,name+' Test',name+'@example.test',id(6)]);
  await db.query('insert into auth.users(id,email,email_confirmed_at)values($1,$2,now())',[id(i),name+'@example.test']);
  await db.query('insert into user_roles values($1,$2,true)',[id(i),role]);
 }
 await db.query("insert into business_units values($1,'Test BU')",[id(10)]);
 for(const i of [1,2,7])await db.query('insert into test_managers values($1,$2)',[id(i),id(10)]);
 for(const i of [1,2,3])await db.query('insert into incident_reports(id,business_unit_id,involved_employee_ids) values($1,$2,$3)',[id(20+i),id(10),[id(3),id(4)]]);
 for(const [i,incident,employee] of [[31,21,3],[32,22,3],[33,23,3],[34,21,4],[35,22,4],[36,23,4]]){
  await db.query("insert into ntes(id,incident_report_id,recipient_employee_id,status,nte_number,nte_code,recipient_name_snapshot,body) values($1,$2,$3,'Issued',$4,$4,$5,$6)",[id(i),id(incident),id(employee),'NTE-TEST-'+i,employee===3?'Ana Test':'Bea Test','<p>Issued document '+i+'</p>']);
  const pdf=await PDFDocument.create();
  pdf.setTitle('Synthetic case '+i);
  const page=pdf.addPage([400,540]),font=await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText('NTE-TEST-'+i+' | '+(employee===3?'Ana Test':'Bea Test'),{x:24,y:500,size:16,font});
  page.drawText('Issued document '+i,{x:24,y:460,size:12,font});
  await db.query('select public.archive_nte_pdf($1,1,$2)',[id(i),Buffer.from(await pdf.save()).toString('base64')]);
 }
 return db;
}
export async function as(db,user,fn){
 await db.exec('reset role');
 try {
  await db.query("select set_config('test.actor',$1,false)",[user?id(user):'']);
  await db.exec('set role '+(user?'authenticated':'anon'));
  return await fn();
 }finally {await db.exec('reset role');}
}
export async function rpc(db,name,args={}){
 if(!/^[a-z_]+$/.test(name)||Object.keys(args).some(k=>!/^p_[a-z_]+$/.test(k)))throw Error('Invalid fixture RPC');
 const keys=Object.keys(args);
 const r=await db.query('select public.'+name+'('+keys.map((k,i)=>k+'=> $'+(i+1)).join(',')+') result',Object.values(args).map(x=>x&&typeof x==='object'?JSON.stringify(x):x));
 return r.rows[0].result;
}
