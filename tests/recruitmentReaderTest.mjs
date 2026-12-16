import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {build} from 'esbuild';

const sql = file => readFile(new URL(file, import.meta.url),'utf8');
const db = new PGlite();
const bucket='recruitment-uploads';
const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const file='resumes/public/current.pdf';
const legacy='resumes/older file.pdf';
try {
  await db.exec(`
    create role anon; create role authenticated; create schema storage;
    create table storage.objects(bucket_id text, name text);
    create table storage.buckets(id text primary key, name text, public boolean);
    insert into storage.buckets values ('recruitment-uploads','recruitment-uploads',true),('art','art',true);
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon,authenticated;
    grant select,insert,update,delete on storage.objects to anon,authenticated;
    create function storage.allow_only_operation(expected text) returns boolean language sql stable as $$
      select coalesce(current_setting('storage.operation',true)=expected,false)
    $$;
  `);
  await db.exec(await sql('recruitmentReaderFixture.sql'));
  await db.exec(await sql('../supabase/migrations/20260904125500_fix_offer_resume_snapshot_storage_policy.sql'));
  const reader=await sql('../supabase/migrations/20261217060000_recruitment_resume_reader.sql');
  const contain=await sql('../scripts/operations/contain-recruitment-uploads.sql');
  await db.exec(reader);
  await db.exec(reader);
  assert.equal((await db.query('select bool_and(public) ok from storage.buckets')).rows[0].ok,true);
  await db.exec(contain);
  await db.exec(contain);
  assert.deepEqual((await db.query('select public from storage.buckets order by id')).rows.map(x=>x.public),[true,false]);
  for(const path of [file,legacy,'resumes/public/general.pdf','resumes/public/orphan.pdf','resumes/public/mismatch.pdf'])
    await db.query('insert into storage.objects values($1,$2)',[bucket,path]);
  async function visible(user, operation='storage.object.sign') {
    await db.query("select set_config('request.jwt.claims',$1,false), set_config('storage.operation',$2,false)",
      [JSON.stringify(user?{sub:id(user)}:{}),operation]);
    await db.exec(user?'set role authenticated':'set role anon');
    try {return (await db.query('select name from storage.objects order by name')).rows.map(x=>x.name);}
    finally {await db.exec('reset role');}
  }
  const general='resumes/public/general.pdf';
  assert.deepEqual(await visible(1),[legacy,file,general]);
  assert.deepEqual(await visible(2),[file,general]);
  assert.deepEqual(await visible(3),[file]);
  assert.deepEqual(await visible(3,'storage.object.list'),[]);
  assert.deepEqual(await visible(4),[]);
  assert.deepEqual(await visible(5),[file]);
  assert.deepEqual(await visible(6),[]);
  assert.deepEqual(await visible(null),[]);
  await db.exec("insert into job_applications(id,job_post_id,requisition_id,resume_file_path) values(fixture_id(48),fixture_id(31),fixture_id(21),'resumes/older file.pdf')");
  assert.deepEqual(await visible(2),[file,general]);
  await db.exec('set role anon');
  await db.query('insert into storage.objects values($1,$2)',[bucket,'resumes/public/new.pdf']);
  await assert.rejects(db.query('insert into storage.objects values($1,$2)',[bucket,'onboarding/new.pdf']),/row-level security/);
  assert.equal((await db.query('delete from storage.objects')).affectedRows,0);
  assert.equal((await db.query("update storage.objects set name='x'")).affectedRows,0);
  await db.exec('reset role');
} finally {await db.close();}

const bundle=await build({entryPoints:['services/applicantDocuments.ts'],write:false,bundle:true,format:'esm',platform:'node'});
const api=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const project='https://project.example.test';
const app={id:id(41),candidateId:id(51),resumeFilePath:file};
const [doc]=api.applicantDocumentLinks([app],undefined,undefined,project);
let path=file,signs=0;
const stub={
 from(table){
   assert.equal(table,'job_applications');
   const q={select:()=>q,eq(key,v){assert.equal(v,key==='id'?app.id:app.candidateId);return q;},
     maybeSingle:async()=>({data:path?{resume_file_path:path}:null})};
   return q;
 },
 storage:{from(b){assert.equal(b,bucket);return {async createSignedUrl(key,ttl){
   assert.equal(ttl,90);assert.equal(key,file);signs++;
   return {data:{signedUrl:project+'/storage/v1/object/sign/'+b+'/'+key+'?token=fixture'+signs}};
 }}}}
};
assert.equal(signs,0);
const first=await api.signedResumeUrl(stub,doc,project);
assert.notEqual(first,await api.signedResumeUrl(stub,doc,project));
path=legacy;
await assert.rejects(api.signedResumeUrl(stub,doc,project));
path=null;
await assert.rejects(api.signedResumeUrl(stub,doc,project));
assert.equal(signs,2);
console.log('PASS: role boundaries, existing bucket, uploads, legacy keys, stale records and fresh links.');
