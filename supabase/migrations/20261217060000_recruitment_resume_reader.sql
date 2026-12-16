-- Reader first. This migration does not change bucket visibility or any
-- offer assignment, upload, payroll or employee-document policy.
create or replace function private.can_read_application_resume(p_name text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := public.current_hris_user_id();
  access_scope jsonb;
  unit_id uuid;
  requisition uuid;
  hr boolean;
begin
  if actor is null or p_name is null or p_name not like 'resumes/%'
     or p_name ~ '(^|/)(\.{1,2}|)(/|$)' or position(chr(92) in p_name)>0 then
    return false;
  end if;
  hr := coalesce(public.has_recruitment_admin_access(),false);
  if not hr and not coalesce(public.has_feature_permission('Applicants','view'),false) then
    return false;
  end if;

  -- Use the original application association. New submissions referencing
  -- an existing key must not grant a second business unit access to it.
  with bound as (
    select a.job_post_id, a.requisition_id, a.source_application_page
    from public.job_applications a
    where coalesce(nullif(a.resume_file_path,''),a.resume_url) = p_name
    order by a.created_at, a.id limit 1
  )
  select coalesce(p.business_unit_id,r.business_unit_id,t.business_unit_id), a.requisition_id
    into unit_id, requisition
    from bound a
    left join public.job_posts p on p.id=a.job_post_id
    left join public.job_requisitions r on r.id=a.requisition_id
    left join public.applicant_page_themes t on a.job_post_id is null
      and a.requisition_id is null and a.source_application_page='/careers/'||t.slug||'/apply'
    where (a.job_post_id is null or p.id is not null)
      and (a.requisition_id is null or r.id is not null)
      and (p.id is null or r.id is null or
           (p.business_unit_id=r.business_unit_id and p.requisition_id=r.id));

  if unit_id is null then return false; end if;
  if not hr and (requisition is null or not coalesce(public.can_access_requisition(requisition),false)
                  or not storage.allow_only_operation('storage.object.sign')) then
    return false;
  end if;
  access_scope := public.current_data_scope();
  return case access_scope->>'type'
    when 'GLOBAL' then true
    when 'SPECIFIC' then coalesce((access_scope->'allowedBuIds') ? unit_id::text,false)
    when 'HOME_ONLY' then exists (select 1 from public.hris_users u
      where u.id=actor and u.business_unit_id=unit_id)
    else false end;
end $$;
revoke all on function private.can_read_application_resume(text) from public, anon;
grant execute on function private.can_read_application_resume(text) to authenticated;

-- The existing offer_approval_resume_storage_select policy is intentionally
-- independent. Assigned reviewers need only the exact immutable attachment.
drop policy if exists "authorized recruitment uploads read" on storage.objects;
create policy "authorized recruitment uploads read" on storage.objects
for select to authenticated using (
  case when bucket_id <> 'recruitment-uploads' then false
       when name like 'resumes/%' then private.can_read_application_resume(name)
       else public.has_recruitment_admin_access() end
);
