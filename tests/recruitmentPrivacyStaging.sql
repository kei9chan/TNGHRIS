-- Run against an isolated HRIS staging database with synthetic fixtures only.
-- Example: psql -X -v ON_ERROR_STOP=1 -f tests/recruitmentPrivacyStaging.sql
begin read only;
do $$
begin
  if not exists (select 1 from storage.buckets where id='recruitment-uploads' and public is false)
     or not exists (select 1 from pg_class where oid='storage.objects'::regclass and relrowsecurity)
    then raise exception 'Expected a private recruitment bucket with Storage RLS'; end if;
  if has_function_privilege('anon','private.can_read_application_resume(text)','execute')
     or not has_function_privilege('authenticated','private.can_read_application_resume(text)','execute')
    then raise exception 'Unexpected resume reader grants'; end if;
  if not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects'
     and cmd='SELECT' and roles='{authenticated}' and qual like '%can_read_application_resume%')
    then raise exception 'Scoped resume reader missing'; end if;
  if (select count(*) from pg_trigger where tgrelid='public.job_applications'::regclass
      and tgname in ('career_resume_binding','career_staff_resume') and tgenabled in ('O','A')) <> 2
    then raise exception 'Attachment rules missing or disabled'; end if;
  if not exists (select 1 from public.job_applications where resume_file_path like 'resumes/intake/%')
     or not exists (select 1 from public.job_applications where resume_file_path like 'resumes/public/%' or resume_url like 'resumes/%')
    then raise exception 'Run the historical and current upload fixtures first'; end if;
  if exists (select 1 from public.job_applications a
     where (a.recruitment_notice_version is not null or a.resume_file_path like 'resumes/staff/%')
       and concat_ws(' ',a.resume_file_path,a.resume_file_url,a.resume_link,a.resume_url)
          ~* '(/storage/v1/object/(public|sign)/|https?://[^ ]*/recruitment-uploads/)')
    then raise exception 'New records must not persist public or signed storage links'; end if;
end $$;
set local role anon;
do $$
begin
  if exists (select 1 from storage.objects where bucket_id='recruitment-uploads')
    then raise exception 'Anonymous read exposed a private object'; end if;
end $$;
rollback;
