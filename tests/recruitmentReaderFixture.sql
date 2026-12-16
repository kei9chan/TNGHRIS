-- Synthetic fixtures for the isolated test only. Never run against HRIS.
create schema private;
create table public.hris_users (id uuid primary key, business_unit_id uuid, active boolean, hr boolean, scope jsonb);
create table public.job_requisitions(id uuid primary key, business_unit_id uuid, hiring_manager_id uuid);
create table public.job_posts(id uuid primary key, business_unit_id uuid, requisition_id uuid);
create table public.applicant_page_themes(slug text primary key, business_unit_id uuid);
create table public.job_applications(
  id uuid primary key, candidate_id uuid, job_post_id uuid, requisition_id uuid, source_application_page text,
  resume_file_path text, resume_url text, created_at timestamptz default clock_timestamp());
create table public.job_offer_approval_requests(id uuid primary key, application_id uuid, attachment_snapshot jsonb);
create table public.job_offer_approval_assignments(request_id uuid, approver_user_id uuid);
create function public.fixture_id(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function public.current_hris_user_id() returns uuid language sql stable security definer as $$
 select id from public.hris_users where active and id=(current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid
$$;
create function public.current_data_scope() returns jsonb language sql stable security definer as $$
 select scope from public.hris_users where id=public.current_hris_user_id()
$$;
create function public.has_recruitment_admin_access() returns boolean language sql stable security definer as $$
 select hr from public.hris_users where id=public.current_hris_user_id()
$$;
create function public.can_access_requisition(target uuid) returns boolean language sql stable security definer as $$
 select public.has_recruitment_admin_access() or exists(select 1 from public.job_requisitions
 where id=target and hiring_manager_id=public.current_hris_user_id())
$$;
create function public.has_feature_permission(resource text, action text) returns boolean language sql stable as $$
 select resource='Applicants' and action='view' and public.current_hris_user_id() in (public.fixture_id(3),public.fixture_id(4))
$$;
insert into hris_users values
 (fixture_id(1),fixture_id(11),true,true,'{"type":"GLOBAL"}'),
 (fixture_id(2),fixture_id(11),true,true,jsonb_build_object('type','SPECIFIC','allowedBuIds',jsonb_build_array(fixture_id(11)))),
 (fixture_id(3),fixture_id(11),true,false,'{"type":"HOME_ONLY"}'),
 (fixture_id(4),fixture_id(12),true,false,'{"type":"HOME_ONLY"}'),
 (fixture_id(5),fixture_id(12),true,false,'{"type":"SELF"}'),
 (fixture_id(6),fixture_id(11),false,true,'{"type":"GLOBAL"}');
insert into job_requisitions values
 (fixture_id(21),fixture_id(11),fixture_id(3)), (fixture_id(22),fixture_id(12),fixture_id(3));
insert into job_posts values
 (fixture_id(31),fixture_id(11),fixture_id(21)),(fixture_id(32),fixture_id(12),fixture_id(22));
insert into applicant_page_themes values ('general',fixture_id(11));
insert into job_applications(id,candidate_id,job_post_id,requisition_id,source_application_page,resume_file_path,resume_url) values
 (fixture_id(41),fixture_id(51),fixture_id(31),fixture_id(21),null,'resumes/public/current.pdf',null),
 (fixture_id(42),fixture_id(52),fixture_id(32),fixture_id(22),null,null,'resumes/older file.pdf'),
 (fixture_id(43),fixture_id(53),null,null,'/careers/general/apply','resumes/public/general.pdf',null),
 (fixture_id(44),fixture_id(54),fixture_id(32),fixture_id(21),null,'resumes/public/mismatch.pdf',null);
insert into job_offer_approval_requests values (fixture_id(61),fixture_id(41),jsonb_build_array(
 jsonb_build_object('source','resume','sourceId',fixture_id(41),'storageBucket','recruitment-uploads','storagePath','resumes/public/current.pdf')));
insert into job_offer_approval_assignments values (fixture_id(61),fixture_id(5));
grant select on job_offer_approval_requests,job_offer_approval_assignments,job_applications to authenticated;
alter table job_applications enable row level security;
create policy application_record_access on job_applications for select to authenticated
 using (public.has_recruitment_admin_access() or public.can_access_requisition(requisition_id));
create policy "authorized recruitment uploads read" on storage.objects for select to authenticated
 using(bucket_id='recruitment-uploads' and public.has_recruitment_admin_access());
create policy "Public applicants can upload resumes" on storage.objects for insert to anon, authenticated
 with check(bucket_id='recruitment-uploads' and name like 'resumes/public/%');
