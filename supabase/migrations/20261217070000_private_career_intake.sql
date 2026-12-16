-- Apply only after Phase 1B and approval of the notice. No historical DML.
do $$
begin
  if not exists (select from storage.buckets where id='recruitment-uploads' and public is false)
     or to_regprocedure('private.can_read_application_resume(text)') is null then
    raise exception 'Private recruitment storage and Phase 1B reader required.';
  end if;
  if exists (select from information_schema.columns where table_schema='public'
    and ((table_name='job_applications' and column_name in ('resume_url','resume_link','resume_file_url','resume_file_path'))
      or (table_name='job_candidates' and column_name='portfolio_url')) and is_nullable='NO') then
    raise exception 'Review attachment column constraints before upgrading.';
  end if;
end $$;

alter table public.job_applications
  add column if not exists recruitment_notice_version text,
  add column if not exists recruitment_notice_acknowledged_at timestamptz;

-- Uploads stay insert-only. Do not change HR, approval or onboarding policies.
drop policy if exists "Public applicants can upload resumes" on storage.objects;
create policy "Public applicants can upload resumes" on storage.objects for insert
to anon, authenticated with check (
  bucket_id='recruitment-uploads' and
  name ~ '^resumes/intake/[a-f0-9]{64}\.(pdf|jpg|jpeg|png|doc|docx)$'
);

-- Direct client inserts must not impersonate the public RPC. HR uploads use
-- the application UUID and the uploader identity recorded by Storage.
create or replace function private.check_staff_resume()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and new.resume_file_path is not distinct from old.resume_file_path and new.id=old.id then return new; end if;
  if new.resume_file_path like 'resumes/staff/%' and (
    new.id is null or new.resume_file_path !~ ('^resumes/staff/' || new.id::text || '\.(pdf|jpg|jpeg|png|docx|xlsx)$')
    or not exists(select from storage.objects o where o.bucket_id='recruitment-uploads'
      and o.name=new.resume_file_path and o.owner_id=auth.uid()::text)
  ) then raise exception 'Reattach your resume before submitting.'; end if;
  return new;
end $$;
revoke all on function private.check_staff_resume() from public,anon,authenticated;

create or replace function private.guard_resume_binding()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if current_user not in ('anon','authenticated') then return new; end if;
  if tg_op='UPDATE' then
    if old.recruitment_notice_version is distinct from new.recruitment_notice_version
      or old.recruitment_notice_acknowledged_at is distinct from new.recruitment_notice_acknowledged_at
    then raise exception 'The original notice record is read-only.'; end if;
    if old.resume_file_path is not distinct from new.resume_file_path
       and old.resume_url is not distinct from new.resume_url
       and old.resume_file_url is not distinct from new.resume_file_url
       and old.resume_link is not distinct from new.resume_link then return new; end if;
    if old.resume_file_path like 'resumes/intake/%' and new.resume_file_path is distinct from old.resume_file_path
    then raise exception 'Keep the original recruitment attachment.'; end if;
  elsif new.recruitment_notice_version is not null or new.recruitment_notice_acknowledged_at is not null then
    raise exception 'Use the recruitment submission form to record acknowledgement.';
  end if;
  if (new.resume_file_path is not null and new.resume_file_path not like 'resumes/staff/%'
        and (tg_op='INSERT' or new.resume_file_path is distinct from old.resume_file_path))
    or (new.resume_url is not null and (tg_op='INSERT' or new.resume_url is distinct from old.resume_url)
        and new.resume_url ~* '(^/?resumes/|recruitment-uploads|/storage/v1/)')
    or (new.resume_file_url is not null and (tg_op='INSERT' or new.resume_file_url is distinct from old.resume_file_url))
    or (new.resume_link is not null and (tg_op='INSERT' or new.resume_link is distinct from old.resume_link)
        and new.resume_link ~* '(^/?resumes/|recruitment-uploads|/storage/v1/)')
  then raise exception 'Use the recruitment upload form.'; end if;
  return new;
end $$;
revoke all on function private.guard_resume_binding() from public,anon,authenticated;
drop trigger if exists career_resume_binding on public.job_applications;
create trigger career_resume_binding before insert or update of resume_file_path,resume_file_url,resume_link,resume_url,
  recruitment_notice_version,recruitment_notice_acknowledged_at
on public.job_applications for each row execute function private.guard_resume_binding();
drop trigger if exists career_staff_resume on public.job_applications;
create trigger career_staff_resume before insert or update of resume_file_path on public.job_applications
for each row when (new.resume_file_path like 'resumes/staff/%') execute function private.check_staff_resume();

create or replace function private.career_external_link(val text)
returns boolean language sql immutable set search_path='' as $$
  select val is null or (
    val ~* '^https?://[a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?([/?#]|$)'
    and val !~* '[[:space:][:cntrl:]\\]|recruitment-uploads|/storage/v1/'
    and val !~* '^https?://[^/]*\.supabase\.(co|in)([:/?#]|$)'
  )
$$;
revoke all on function private.career_external_link(text) from public,anon,authenticated;

-- Keep the public signature and reference/retry protocol. Old unproved
-- file paths cannot safely be associated with a new anonymous application.
create or replace function public.submit_public_career_application(
  p_slug text,p_job uuid,p_token uuid,p_candidate jsonb,p_application jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  theme public.applicant_page_themes;
  job public.job_posts;
  prior public.job_applications;
  candidate_id uuid;
  ref text;
  notice text := p_application->>'notice_version';
  proof text := p_application->>'upload_proof';
  ext text := p_application->>'upload_extension';
  resume text := nullif(trim(p_application->>'resume_link'),'');
  portfolio text := nullif(trim(p_candidate->>'linkedin_url'),'');
  key_name text;
  expected_type text;
  answers jsonb := coalesce(p_application->'role_answers','{}'::jsonb);
  question record;
begin
  if length(p_candidate::text)>20000 or length(p_application::text)>100000 or p_token is null then
    raise exception 'Application is too large or missing its submission token.';
  end if;
  if (p_application->'consent') is distinct from 'true'::jsonb
    or coalesce(trim(p_candidate->>'first_name'),'')='' or coalesce(trim(p_candidate->>'last_name'),'')=''
    or coalesce(p_candidate->>'email','') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter your name, valid email address and privacy consent.';
  end if;
  select * into theme from public.applicant_page_themes where slug=p_slug and is_active=true;
  if theme.id is null then raise exception 'This career page is not accepting applications.'; end if;

  perform pg_advisory_xact_lock(hashtextextended('career-submit:'||p_token::text,0));
  select * into prior from public.job_applications where submission_token=p_token::text;
  if prior.id is not null then
    if prior.job_post_id is distinct from p_job or prior.source_application_page is distinct from '/careers/'||p_slug||'/apply'
      or not exists(select from public.job_candidates c where c.id=prior.candidate_id and lower(c.email)=lower(trim(p_candidate->>'email'))) then
      raise exception 'Submission token is already in use. Reload the application form.';
    end if;
    return jsonb_build_object('reference',prior.application_reference);
  end if;

  if p_job is not null then
    select * into job from public.job_posts where id=p_job and business_unit_id=theme.business_unit_id
      and lower(status)='published' and coalesce(is_active,true) and not coalesce(is_archived,false)
      and coalesce(channels->>'careerSite','true')='true'
      and (application_open_at is null or application_open_at<=now())
      and (application_close_at is null or application_close_at>=now()) for share;
    if job.id is null then
      raise exception 'This role is no longer accepting applications. Choose another open role.';
    end if;
  end if;
  if nullif(trim(p_candidate->>'phone'),'') is null or
    (job.role_details->>'collectCurrentCity'='true' and nullif(trim(p_candidate->>'current_city'),'') is null)
    or jsonb_typeof(answers) <> 'object' then raise exception 'Complete the required application fields.'; end if;

  for question in select value as item, ordinality as n from jsonb_array_elements(
      coalesce(nullif(job.role_details->'applicationQuestions','null'::jsonb),
               nullif(to_jsonb(job)->'application_questions','null'::jsonb),'[]'::jsonb)) with ordinality
  loop
    if coalesce(question.item->>'required','true') <> 'false'
      and nullif(trim(question.item->>'label'),'') is not null
      and nullif(trim(answers->>coalesce(nullif(question.item->>'id',''),'question-'||question.n)), '') is null
    then raise exception 'Answer the required role questions.'; end if;
  end loop;

  if not private.career_external_link(resume) or not private.career_external_link(portfolio)
     or (resume is not null and job.role_details->>'allowResumeLink'='false')
  then raise exception 'Enter a valid external link.'; end if;
  if portfolio=resume then portfolio:=null; end if;

  if p_application->>'resume_file_path' is not null or p_application->>'resume_file_url' is not null
    or (p_application->>'resume_url' is not null and p_application->>'resume_url' is distinct from resume) then
    raise exception 'Refresh the careers page and reattach your resume. This older form cannot verify the upload.';
  end if;
  -- Older link-only forms send resume_url=resume_link plus no version.
  -- Never infer an acknowledgement for that format or historical rows.
  if notice is distinct from 'recruitment-2026-12-17-v2' and not
    (notice is null and proof is null and resume is not null and p_application->>'resume_url' is not distinct from resume)
  then raise exception 'Reload the current privacy notice.'; end if;
  if proof is not null or ext is not null then
    if proof is null or proof !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or ext is null or ext not in ('pdf','jpg','jpeg','png','doc','docx')
    then raise exception 'Reattach your resume before submitting.'; end if;
    key_name := 'resumes/intake/'||encode(sha256(convert_to(
      concat_ws('|','resume-v2',p_token::text,coalesce(p_job::text,''),proof,ext,p_slug),'UTF8')),'hex')||'.'||ext;
    expected_type := case ext when 'pdf' then 'application/pdf' when 'png' then 'image/png'
      when 'doc' then 'application/msword' when 'docx' then 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      else 'image/jpeg' end;
    perform 1 from storage.objects o where o.bucket_id='recruitment-uploads' and o.name=key_name
      and o.metadata->>'mimetype'=expected_type and (o.metadata->>'size')::bigint between 1 and 1048575
      for share;
    if not found or exists(select from public.job_applications a where a.resume_file_path=key_name or a.resume_url=key_name)
    then raise exception 'Reattach your resume before submitting.'; end if;
  elsif resume is null then raise exception 'A resume or external link is required.';
  end if;

  insert into public.job_candidates(first_name,last_name,email,phone,source,portfolio_url,consent_at,
    current_city,linkedin_url,current_employer,earliest_start_date)
  values(trim(p_candidate->>'first_name'),trim(p_candidate->>'last_name'),trim(p_candidate->>'email'),
    p_candidate->>'phone','Career Site',portfolio,now(),p_candidate->>'current_city',portfolio,
    p_candidate->>'current_employer',nullif(p_candidate->>'earliest_start_date','')::date) returning id into candidate_id;

  ref := 'APP-'||upper(replace(p_token::text,'-',''));
  insert into public.job_applications(candidate_id,job_post_id,requisition_id,role_id,role_slug,role_title_snapshot,
    department_snapshot,location_snapshot,employment_type_snapshot,work_arrangement_snapshot,stage,
    resume_url,resume_link,resume_file_url,resume_file_path,role_answers,source_application_page,
    application_reference,submission_token,recruitment_notice_version,recruitment_notice_acknowledged_at)
  values(candidate_id,job.id,job.requisition_id,job.id::text,job.slug,coalesce(job.title,'General Application'),
    job.department_label,job.location_label,job.employment_type,job.role_details->>'workArrangement','New',
    resume,resume,null,key_name,answers,'/careers/'||p_slug||'/apply',ref,p_token::text,notice,
    case when notice is not null then now() end);
  return jsonb_build_object('reference',ref);
end $$;
revoke all on function public.submit_public_career_application(text,uuid,uuid,jsonb,jsonb) from public;
grant execute on function public.submit_public_career_application(text,uuid,uuid,jsonb,jsonb) to anon,authenticated;
