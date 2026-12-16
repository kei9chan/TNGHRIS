-- Synthetic staging only. Extends recruitmentReaderFixture.sql.
alter table public.applicant_page_themes add column id uuid default gen_random_uuid(), add column is_active boolean default true;
insert into public.applicant_page_themes(slug,business_unit_id) values ('other',fixture_id(12));
alter table public.job_posts add column slug text default 'artist', add column title text default 'Artist',
  add column department_label text,add column location_label text,add column employment_type text,
  add column role_details jsonb default '{}',add column status text default 'Published',
  add column is_active boolean default true,add column is_archived boolean default false,
  add column channels jsonb,add column application_open_at timestamptz,add column application_close_at timestamptz;
update public.job_posts set role_details='{"applicationQuestions":[{"id":"why","label":"Why this role?","required":true}]}' where id=fixture_id(31);
create table public.job_candidates(id uuid primary key default gen_random_uuid(),first_name text,last_name text,email text,phone text,source text,portfolio_url text,consent_at timestamptz,current_city text,linkedin_url text,current_employer text,earliest_start_date date);
alter table public.job_applications alter column id set default gen_random_uuid(),
  add column role_id text, add column role_slug text, add column role_title_snapshot text,
  add column department_snapshot text,add column location_snapshot text,add column employment_type_snapshot text,
  add column work_arrangement_snapshot text,add column stage text,add column resume_link text,add column resume_file_url text,
  add column role_answers jsonb,add column application_reference text,add column submission_token text unique;
alter table public.job_candidates enable row level security;
alter table public.job_posts enable row level security;
alter table public.applicant_page_themes enable row level security;
