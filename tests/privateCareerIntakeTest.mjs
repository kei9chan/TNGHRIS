import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {build} from 'esbuild';
import {randomUUID as uuid} from 'node:crypto';

const bundle = await build({entryPoints:['services/careerResume.ts'],bundle:true,format:'esm',write:false});
const {privateResume,noticeVersion,externalCareerLink,recruitmentController} = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
for (const [slug,company] of Object.entries({
  'Inflatable-island':'Beachbosses, Inc.', 'Gootopia':'Slimeology Inc.',
  'dessert-museum':'Athousandconcepts Inc.', 'fun-roof':'The Fun Guys Corp.',
  'bakebe-smaison':'BakebePH Inc.', 'bakebe-smaura':'BakebePH Inc.',
})) {
  assert.ok(recruitmentController(slug).startsWith(company));
  assert.ok(recruitmentController('nextperience-group').includes(company));
}
const db=new PGlite();
const sql=file=>readFile(new URL(file,import.meta.url),'utf8');
const migration=name=>sql('../supabase/migrations/'+name+'.sql');
const job='00000000-0000-4000-8000-000000000031';
const applicant={email:'fixture@example.test',first_name:'Test',last_name:'Only',phone:'0000000'};
const data={consent:true,notice_version:noticeVersion,role_answers:{why:'Design'}};
const link='https://example.test/cv';
const rows=async(q,args=[])=>(await db.query(q,args)).rows;
const asRole=async(role,action)=>{
  await db.exec('set role '+role);
  try { return await action(); } finally { await db.exec('reset role'); }
};
async function submit(token,details,role=null,slug='general',person=applicant) {
  const [{result}]=await asRole('anon',()=>rows('select public.submit_public_career_application($1,$2,$3,$4,$5) as result',[slug,role,token,JSON.stringify(person),JSON.stringify(details)]));
  assert.deepEqual(result,{reference:'APP-'+token.replaceAll('-','').toUpperCase()});
}
const claim=f=>({...data,upload_proof:f.proof,upload_extension:f.ext});
const create=(token,role=null,name='Fixture Name.pdf',type='application/pdf')=>privateResume(new File(['fixture'],name,{type}),token,'general',role,uuid());
const put=(f,size=7,mime=f.body.type)=>asRole('anon',()=>rows("insert into storage.objects(bucket_id,name,metadata) values ('recruitment-uploads',$1,$2)",[f.path,JSON.stringify({mimetype:mime,size})]));
try {
  await db.exec(`
    create role anon; create role authenticated; create schema storage; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('fixture.actor',true),'')::uuid $$;
    create table storage.buckets(id text primary key, name text, public boolean);
    insert into storage.buckets values ('recruitment-uploads','recruitment-uploads',false);
    create table storage.objects(bucket_id text,name text,metadata jsonb,owner_id text,primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon,authenticated;
    grant select,insert on storage.objects to anon,authenticated;
    create function storage.allow_only_operation(text) returns boolean language sql as $$ select true $$;
  `);
  await db.exec(await sql('recruitmentReaderFixture.sql'));
  await db.exec(await sql('privateIntakeFixture.sql'));
  await db.exec(await migration('20260911080000_public_careers_access'));
  await db.exec(await migration('20261217060000_recruitment_resume_reader'));
  const old=uuid();
  await submit(old,{consent:true,resume_file_path:'resumes/public/historical.pdf'});
  await db.exec("alter table job_offer_approval_requests add column fixture_hold boolean default true");
  const held=await rows('select * from job_offer_approval_requests where fixture_hold');
  assert.ok(held.length);
  const change=await migration('20261217070000_private_career_intake');
  await db.exec(change); await db.exec(change);
  await submit(old,{consent:true,resume_file_path:'resumes/public/historical.pdf'});
  assert.deepEqual((await rows('select recruitment_notice_version,resume_file_path from job_applications where submission_token=$1',[old]))[0], {recruitment_notice_version:null,resume_file_path:'resumes/public/historical.pdf'});
  const t=uuid(),first=await create(t),replacement=await create(t);
  assert.match(first.path,/^resumes\/intake\/[a-f0-9]{64}\.pdf$/);
  assert.equal(first.body.name,'resume.pdf');
  assert.notEqual(first.path,replacement.path);
  await assert.rejects(submit(t,claim(first)),/Reattach/);
  await put(first); await put(replacement);
  await assert.rejects(submit(uuid(),claim(first)),/Reattach/);
  await assert.rejects(submit(t,claim(first),null,'other'),/Reattach/);
  await assert.rejects(submit(t,claim(first),job),/Reattach/);
  await assert.rejects(submit(t,{...claim(first),resume_file_path:first.path}),/Refresh/);
  await assert.rejects(submit(t,{...claim(first),notice_version:'recruitment-2026-12-17-draft1'}),/privacy notice/);
  await assert.rejects(submit(t,{...claim(first),notice_version:null}),/privacy notice/);
  await assert.rejects(submit(t,{...claim(first),consent:false}),/consent/);
  await submit(t,claim(replacement)); await submit(t,claim(first));
  const [saved]=await rows('select a.*,c.portfolio_url from job_applications a join job_candidates c on c.id=a.candidate_id where submission_token=$1',[t]);
  assert.equal(saved.resume_file_path,replacement.path);
  assert.equal(saved.recruitment_notice_version,noticeVersion);
  assert.ok(saved.recruitment_notice_acknowledged_at);
  for(const key of ['resume_file_url','resume_url','resume_link','portfolio_url']) assert.equal(saved[key],null);
  assert.ok(!JSON.stringify(saved).includes(replacement.proof));
  const other=uuid(),f=await create(other,job,'example.JPG',''); await put(f);
  await assert.rejects(submit(other,{...claim(f),role_answers:{}},job),/questions/);
  await assert.rejects(submit(other,claim(f),job,'other'),/no longer/);
  await submit(other,{...claim(f),resume_link:link},job);
  await db.exec("update job_posts set status='Closed'");
  await submit(other,claim(f),job);
  await assert.rejects(submit(uuid(),{...data,resume_link:link},job),/no longer/);
  await submit(uuid(),{...data,resume_link:link});
  await submit(uuid(),{consent:true,resume_link:link,resume_url:link},null,'general',{...applicant,portfolio_url:link});
  assert.equal((await rows("select count(*)::int n from job_candidates where portfolio_url is not null"))[0].n,0);
  assert.equal((await rows("select count(*)::int n from job_applications where resume_link is not null and recruitment_notice_version is null"))[0].n,1);
  for(const val of ['resumes/public/other.pdf','https://demo.test/storage/v1/object/public/recruitment-uploads/foo','https://user@example.test/file','data:,test']) {
    assert.equal(externalCareerLink(val),false);
    await assert.rejects(submit(uuid(),{...data,resume_link:val}),/external/);
  }
  for(const [size,mime] of [[1048576,'application/pdf'],[7,'text/html'],[0,'application/pdf']]){
    const token=uuid(),file=await create(token);await put(file,size,mime);
    await assert.rejects(submit(token,claim(file)),/Reattach/);
  }
  await assert.rejects(put({...first,path:'resumes/public/human.pdf'}),/row-level security/);
  const staff=uuid(),owner=uuid(),path='resumes/staff/'+staff+'.pdf';
  await rows("insert into storage.objects values('recruitment-uploads',$1,'{}',$2)",[path,owner]);
  await db.exec("grant insert on public.job_applications to authenticated;create policy test_staff_insert on job_applications for insert to authenticated with check(true)");
  const staffSave=(id,key)=>asRole('authenticated',()=>rows("insert into job_applications(id,resume_file_path) values($1,$2)",[id,key]));
  await assert.rejects(staffSave(staff,path),/Reattach/);
  await rows("select set_config('fixture.actor',$1,false)",[owner]);
  await assert.rejects(staffSave(uuid(),path),/Reattach/);
  await assert.rejects(staffSave(staff,first.path),/upload form/);
  await staffSave(staff,path);
  assert.deepEqual(await rows('select * from job_offer_approval_requests where fixture_hold'),held);
  await db.exec("grant update on job_applications to authenticated;create policy fixture_update on job_applications for update to authenticated using(true) with check(true)");
  await rows("select set_config('request.jwt.claims',jsonb_build_object('sub',fixture_id(1))::text,false)");
  await asRole('authenticated',()=>rows("update job_applications set stage='Interview',resume_file_path=resume_file_path where submission_token=$1",[t]));
  await assert.rejects(asRole('authenticated',()=>rows("update job_applications set recruitment_notice_version='changed' where submission_token=$1",[t])),/read-only/);
  await assert.rejects(asRole('authenticated',()=>rows("update job_applications set resume_file_path=null where submission_token=$1",[t])),/Keep the original/);
  console.log('PASS: intake proofs, replacement, receipt retries, notice, staff ownership, links, sizes, role validation and historical rows.');
} finally { await db.close(); }
