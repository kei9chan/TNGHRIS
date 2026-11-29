import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
const hr = '01000000-0000-4000-8000-000000000001',
  emp = '01000000-0000-4000-8000-000000000002',
  bod = '01000000-0000-4000-8000-000000000003',
  nid = '01000000-0000-4000-8000-000000000004',
  rid = '01000000-0000-4000-8000-000000000005';
const q = async (s, args = []) => (await db.query(s, args)).rows;
await db.exec(`
create schema private;create schema auth;create schema storage;create role authenticated;create role anon;
create table storage.buckets(id text primary key,name text,public boolean);
create table storage.objects(bucket_id text,name text);
create table public.hris_users(id uuid,full_name text,position text,role text,status text,business_unit_id uuid,business_unit text);
create table public.user_roles(user_id uuid,role_id text,is_active boolean);
create table public.business_units(id uuid,name text);
create table public.feedback_templates(id uuid,logo_url text);
create table public.incident_reports(id uuid,case_number int,category text);
create table public.ntes(id uuid,recipient_employee_id uuid,recipient_name_snapshot text,incident_report_id uuid,template_id uuid,workflow_history jsonb,nte_number text,details text,employee_response text,response_date timestamptz,body text,approval_version int,response_stage text,status text);
create table public.resolutions(id uuid primary key,nte_id uuid,employee_id uuid,approver_steps jsonb,updated_at timestamptz,review_fields jsonb,status text,decision_date timestamptz,document_reference text,resolution_type text,sent_to_employee_at timestamptz,details text,suspension_days int);
create table private.nte_implementation(resolution_id uuid,status text,schedule_status text,scheduled_dates date[]);
create table private.nte_receipts(nte_id uuid,received_at timestamptz,method text,closed_at timestamptz,deadline_exclusive timestamptz,non_submission_notice text,response_attachment text);
create table private.nte_email_deliveries(event_key text,created_at timestamptz);
create table public.notifications(user_id text,type text,title text,message text,link text,related_entity_id text);
create function public.current_hris_user_id() returns uuid language sql as $$ select current_setting('test.actor')::uuid $$;
create function auth.uid() returns uuid language sql as $$select public.current_hris_user_id()$$;
create function private.can_view_nte(uuid) returns boolean language sql as $$select true$$;
create function private.can_issue_nte() returns boolean language sql as $$select auth.uid()='${hr}'::uuid$$;
create function private.nte_event(uuid,text,jsonb) returns void language sql as $$select$$;
create function private.nte_notify(uuid,text,text,text) returns void language sql as $$select$$;
insert into hris_users(id,full_name,position,role,status) values('${hr}','HR Test','HR Head','HR Manager','Active'),('${emp}','Employee Test','Staff','Employee','Active'),('${bod}','Board Test','Director','Board of Director','Active');
insert into user_roles values('${hr}','HR Manager',true),('${bod}','Board of Director',true);
insert into ntes(id,recipient_employee_id,nte_number,status) values('${nid}','${emp}','TEST-1','Issued');
insert into resolutions(id,nte_id,employee_id,approver_steps,updated_at,status,review_fields) values('${rid}','${nid}','${emp}','[{"userId":"${bod}","userName":"Board Test","status":"Pending"}]',now(),'Draft','{}');
set test.actor='${hr}';`);
const base = readFileSync(
  'supabase/migrations/20260908111156_nte_receipt_response_decision_workflow.sql',
  'utf8',
);
const start = base.indexOf('create function public.act_on_nod(');
await db.exec(base.slice(start, base.indexOf('end $$;', start) + 7));
await db.exec(readFileSync('supabase/migrations/20261130065000_nod_memo_editor.sql', 'utf8'));
const context = () => q('select public.nod_memo_context($1) c', [nid]);
assert.equal((await context())[0].c.nonSubmission, null);
const copy = nid + '/copy/' + rid + '.pdf';
const data = {
  memo: { caseId: nid, version: 1, company: 'Example', signer: { id: hr, name: 'HR Test' }, annexes: [] },
  facts: 'Fixture',
  explanation: 'Response',
  evidence: 'Selected evidence',
  findings: 'Reviewed evidence',
  policy: 'Relevant policy',
  circumstances: 'Reviewed circumstances',
  reasons: 'Reason recorded',
  effectiveDate: '2026-12-01',
  decision: 'Written Warning',
};
const stamp = async () => (await q('select updated_at::text s from resolutions'))[0].s;
const save = async (action, st, p) =>
  q('select public.save_nod_memo($1,$2,$3,$4)', [nid, action, st, JSON.stringify(p)]);
const old = await stamp();
await save('save', old, data);
await assert.rejects(save('save', old, data), /Another reviewer/);
await assert.rejects(save('submit', await stamp(), data), /employee copy/);
await q('insert into storage.objects values ($1,$2)', ['nod-memos', copy]);
await save('submit', await stamp(), { ...data, employeePdf: copy });
const allowed = async () => (await q('select public.nod_memo_object_allowed($1,false) ok', [copy]))[0].ok;
await db.exec(`set test.actor='${emp}'`);
assert.equal(await allowed(), false);
await assert.rejects(context(), /HR case access/);
await db.exec(`set test.actor='${bod}'`);
assert.equal(await allowed(), true);
await q('select public.act_on_nod($1,$2,$3)', [
  nid,
  'approve',
  JSON.stringify({ reason: 'PRIVATE COMMENT' }),
]);
await db.exec(`set test.actor='${emp}'`);
assert.equal(await allowed(), true);
const issued = (await q('select status,approver_steps,review_fields from resolutions'))[0];
assert.equal(issued.status, 'Pending Acknowledgement');
assert.doesNotMatch(JSON.stringify(issued), /PRIVATE COMMENT/);
await db.exec(`set test.actor='${hr}'`);
assert.equal((await context())[0].c.reviewNotes[0].text, 'PRIVATE COMMENT');
await assert.rejects(save('save', await stamp(), data), /cannot be edited/);
console.log(
  'PASS: draft, stale save, mandatory copy, approval, issuance, receipt visibility, private review notes and issued-copy immutability.',
);
await db.close();
