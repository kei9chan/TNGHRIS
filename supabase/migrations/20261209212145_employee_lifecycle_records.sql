create schema if not exists employee_lifecycle;
revoke all on schema employee_lifecycle from public, anon, authenticated;

create table employee_lifecycle.assignments (
 employee uuid primary key references public.hris_users(id),
 classification text not null check (classification in ('Full-Time','Part-Time','Consultant','Seasonal','Project-Based')),
 effective date not null
);
create table employee_lifecycle.locations (
 employee uuid primary key references public.hris_users(id), location text not null
);
create table employee_lifecycle.changes (
 id bigint generated always as identity primary key, employee uuid not null references public.hris_users(id),
 previous text, classification text not null, effective date not null, actor uuid not null, actor_name text, recorded_at timestamptz not null default now()
);
create index changes_employee on employee_lifecycle.changes(employee,id desc);
create function employee_lifecycle.hr() returns boolean language sql stable set search_path='' as $$
 select public.has_active_role('HR Manager') or public.has_active_role('HR Staff') or (public.has_active_role('Admin') and not public.has_active_role('IT'))
$$;
create function public.assign_employee_classification(p_ids uuid[],p_class text,p_date date,p_missing_only boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare target uuid; prior employee_lifecycle.assignments; actor uuid:=public.current_hris_user_id();
begin
 if actor is null or not employee_lifecycle.hr() or not public.has_feature_permission('Employees','edit') then raise exception 'HR edit permission required'; end if;
 if coalesce(cardinality(p_ids),0)=0 or p_class is null or p_class not in ('Full-Time','Part-Time','Consultant','Seasonal','Project-Based') or p_date is null or p_date>(now() at time zone 'Asia/Manila')::date then raise exception 'Select a classification and an effective date through today'; end if;
 for target in select distinct unnest(p_ids) order by 1 loop
  perform 1 from public.hris_users where id=target for update;
  if not found or not public.can_access_hris_user(target) then raise exception 'Employee outside your access'; end if;
  select * into prior from employee_lifecycle.assignments where employee=target;
  if prior.classification=p_class or (p_missing_only and prior.employee is not null) then continue; end if;
  if p_date<prior.effective then raise exception 'Effective date precedes the current classification'; end if;
  insert into employee_lifecycle.assignments values(target,p_class,p_date) on conflict(employee) do update set classification=excluded.classification,effective=excluded.effective;
  insert into employee_lifecycle.changes(employee,previous,classification,effective,actor,actor_name)
  select target,prior.classification,p_class,p_date,actor,full_name from public.hris_users where id=actor;
 end loop;
end $$;
create function public.employee_classification_details(p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('classification',a.classification,'location',l.location,'canEdit',public.can_manage_employee_documents(u.id) and public.has_feature_permission('Employees','edit'),
 'canHire',public.can_manage_employee_documents(u.id) and public.has_recruitment_admin_access() and public.has_feature_permission('Recruitment','edit'),
 'canRecruit',public.can_manage_employee_documents(u.id) and public.has_recruitment_admin_access(),
 'history',case when public.can_manage_employee_documents(u.id) then (select jsonb_agg(to_jsonb(c) order by id desc) from employee_lifecycle.changes c where employee=u.id) end)
 from public.hris_users u left join employee_lifecycle.assignments a on a.employee=u.id left join employee_lifecycle.locations l on l.employee=u.id
 where u.id=p_id and public.can_access_hris_user(u.id)
$$;
create function public.employee_branch_location(p_id uuid,p_location text) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.can_manage_employee_documents(p_id) or not public.has_feature_permission('Employees','edit') then raise exception 'HR edit permission required'; end if;
 if length(trim(p_location))>200 then raise exception 'Location must be 200 characters or fewer'; end if;
 insert into employee_lifecycle.locations values(p_id,trim(coalesce(p_location,''))) on conflict(employee) do update set location=excluded.location;
end $$;
create function public.employee_classification_directory(p_export boolean default false) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if public.current_hris_user_id() is null then raise exception 'Sign in required'; end if;
 if p_export and not (employee_lifecycle.hr() and public.has_feature_permission('Employees','view') and (public.has_feature_permission('Employees','export') or public.has_feature_permission('EmployeeList','export'))) then raise exception 'HR directory access required'; end if;
 return (select coalesce(jsonb_agg(case when p_export then to_jsonb(r) else jsonb_build_object('id',r.id,'classification',r.classification,'location',r.location,'record_status',r.record_status) end order by r.name,r.id),'[]') from (
 select u.id,u.employee_id,coalesce(nullif(u.full_name,''),concat_ws(' ',u.first_name,u.last_name)) as name,coalesce(nullif(u.business_unit,''),b.name) as business_unit,l.location,coalesce(nullif(u.department,''),d.name) as department,u.position,a.classification,u.employment_status,u.date_hired,
 case when u.employment_status='Separated' then 'Separated' else u.status end as record_status
 from public.hris_users u left join public.business_units b on b.id=u.business_unit_id left join public.departments d on d.id=u.department_id
 left join employee_lifecycle.assignments a on a.employee=u.id left join employee_lifecycle.locations l on l.employee=u.id
 where public.can_access_hris_user(u.id) and coalesce(u.registration_status,'Approved') not in ('Pending','Rejected') and not coalesce(u.is_duplicate,false)
 ) r);
end $$;
create function employee_lifecycle.require_class() returns trigger language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
 if tg_table_name='hris_users' then
  if new.registration_status is distinct from 'Approved' or old.registration_status is not distinct from 'Approved' then return new; end if;
  target:=new.id;
 else
  if not exists(select 1 from public.onboarding_checklist_templates where id=new.template_id and lower(template_type)='onboarding') then return new; end if;
  target:=new.employee_id;
 end if;
 if not exists(select from employee_lifecycle.assignments where employee=target) then raise exception 'Assign an employee classification before completing enrollment or onboarding'; end if;
 return new;
end $$;
create trigger check_enrolled_class before update of registration_status on public.hris_users for each row execute function employee_lifecycle.require_class();
create trigger check_onboarded_class before insert on public.onboarding_checklists for each row execute function employee_lifecycle.require_class();

-- Completed packet: internal storage, no direct grants. Recruitment workflows may archive their source rows.
create table employee_lifecycle.hires (
 offer uuid primary key references public.job_offers(id), application uuid unique not null references public.job_applications(id),
 employee uuid not null references public.hris_users(id), linked_at timestamptz not null default now(), linked_by uuid not null,
 offer_number text, documents jsonb not null, approvals jsonb not null
);
create index hires_employee on employee_lifecycle.hires(employee);
create function public.employee_hire_choices(p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'label',concat_ws(' · ',o.offer_number,concat_ws(' ',c.first_name,c.last_name),r.title)) order by o.created_at desc),'[]')
 from public.job_offers o join public.job_applications a on a.id=o.application_id join public.job_candidates c on c.id=a.candidate_id
 left join public.job_posts j on j.id=a.job_post_id left join public.job_requisitions r on r.id=coalesce(a.requisition_id,j.requisition_id)
 join public.hris_users u on u.id=p_id and u.business_unit_id=coalesce(r.business_unit_id,j.business_unit_id)
 where public.can_manage_employee_documents(p_id) and public.has_recruitment_admin_access() and public.has_feature_permission('Recruitment','edit')
 and o.approval_status='Approved' and o.status in ('Accepted','Signed','Accepted and Signed','Converted')
 and not exists(select from employee_lifecycle.hires h where h.application=a.id)
$$;
create function public.link_employee_hire(p_employee uuid,p_offer uuid) returns void language plpgsql security definer set search_path='' as $$
declare o public.job_offers; a public.job_applications; u public.hris_users; already uuid; docs jsonb; approvals jsonb; unit uuid;
begin
 if not public.can_manage_employee_documents(p_employee) or not public.has_recruitment_admin_access() or not public.has_feature_permission('Recruitment','edit') then raise exception 'HR recruitment edit permission required'; end if;
 select * into u from public.hris_users where id=p_employee for update;
 select * into strict o from public.job_offers where id=p_offer for update;
 select * into strict a from public.job_applications where id=o.application_id for update;
 select employee into already from employee_lifecycle.hires where offer=o.id;
 if already=p_employee then return; end if;
 if already is not null or u.id is null or coalesce(u.is_duplicate,false) or coalesce(u.registration_status,'') in ('Pending','Rejected') then raise exception 'Choose an enrolled employee and an unlinked offer'; end if;
 select coalesce(r.business_unit_id,j.business_unit_id) into unit from public.job_applications x left join public.job_posts j on j.id=x.job_post_id left join public.job_requisitions r on r.id=coalesce(x.requisition_id,j.requisition_id) where x.id=a.id;
 if unit is null or unit is distinct from u.business_unit_id or o.status not in ('Accepted','Signed','Accepted and Signed','Converted') or o.approval_status is distinct from 'Approved' then raise exception 'Select an approved, accepted offer in the employee’s business unit'; end if;
 with documents(kind,name,bucket,path,url,at,by_id,content) as (
 select d.document_type,d.file_name,d.storage_bucket,d.storage_path,d.external_url,d.uploaded_at,d.uploaded_by_user_id,null::jsonb
 from public.job_candidate_documents d where d.candidate_id=a.candidate_id and (d.application_id=a.id or d.application_id is null)
 union all select 'Interview attachment',t.file_name,'interview-rating-attachments',t.storage_path,null,t.created_at,t.uploaded_by_user_id,null
 from public.job_interview_rating_attachments t join public.job_interview_rating_records r on r.id=t.rating_id where r.application_id=a.id
 union all select 'Interview evaluation',concat_ws(' · ',r.interview_round,r.reviewer_name_snapshot),null,null,null,coalesce(r.submitted_at,r.created_at),r.reviewer_user_id,
 jsonb_build_object('template',r.template_snapshot,'evaluation',r.form_data,'status',r.status)
 from public.job_interview_rating_records r where r.application_id=a.id
 union all select 'Interview feedback','Interview feedback',null,null,null,coalesce(f.submitted_at,f.created_at),f.reviewer_user_id,to_jsonb(f)
 from public.job_interview_feedback f join public.job_interviews i on i.id=f.interview_id where i.application_id=a.id
 union all select 'Résumé',coalesce(nullif(regexp_replace(a.resume_file_path,'^.*/',''),''),'Application résumé'),case when a.resume_file_path is not null then 'recruitment-uploads' end,
 nullif(a.resume_file_path,''),coalesce(nullif(a.resume_file_url,''),nullif(a.resume_url,''),a.resume_link),a.created_at,null,null
 where coalesce(nullif(a.resume_file_path,''),nullif(a.resume_file_url,''),nullif(a.resume_url,''),nullif(a.resume_link,'')) is not null
 union all select 'Signed offer',regexp_replace(o.signed_pdf_path,'^.*/',''),'offer-assets',o.signed_pdf_path,null,o.signed_at,null,null where o.signed_pdf_path is not null
 union all select 'Approved job offer',coalesce(o.offer_number,'Approved offer'),null,null,null,o.created_at,o.created_by_user_id,
 jsonb_build_object('offerNumber',o.offer_number,'offerDetails',o.offer_details,'jobDescription',o.job_description,'signedAt',o.signed_at)
 union all select x->>'documentType',x->>'fileName',x->>'storageBucket',x->>'storagePath',x->>'externalUrl',null,null,null
 from public.job_offer_approval_requests q cross join lateral jsonb_array_elements(q.attachment_snapshot) x where q.offer_id=o.id
 and coalesce(nullif(x->>'storagePath',''),nullif(x->>'externalUrl','')) is not null
 ), ranked as (
 select d.*,actor.full_name as uploader,row_number() over(partition by coalesce(nullif(d.bucket||'/'||d.path,''),nullif(d.url,''),d.kind||'/'||d.name||'/'||coalesce(d.content::text,'')) order by d.at nulls last) as n
 from documents d left join public.hris_users actor on actor.id=d.by_id)
 select coalesce(jsonb_agg(to_jsonb(r)-'n' order by at nulls last,name),'[]') into docs from ranked r where n=1;
 select coalesce(jsonb_agg(jsonb_build_object('revision',q.revision,'status',q.status,'submittedAt',q.submitted_at,'package',q.package_snapshot,
 'history',coalesce((select jsonb_agg(jsonb_build_object('action',h.action,'at',h.created_at,'stage',h.approval_stage,'approver',coalesce(v.full_name,h.approver_role),'comments',h.comments) order by h.created_at,h.id) from public.job_offer_approval_history h left join public.hris_users v on v.id=h.approver_user_id where h.request_id=q.id),'[]')) order by q.revision),'[]') into approvals from public.job_offer_approval_requests q where q.offer_id=o.id;
 insert into employee_lifecycle.hires(offer,application,employee,linked_by,offer_number,documents,approvals) values(o.id,a.id,u.id,public.current_hris_user_id(),o.offer_number,docs,approvals);
 update public.job_offers set status='Converted' where id=o.id and status<>'Converted';
 update public.job_applications set stage='Hired' where id=a.id and stage is distinct from 'Hired' and o.status<>'Converted';
end $$;
create function public.employee_recruitment_records(p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.can_manage_employee_documents(p_id) or not public.has_recruitment_admin_access() then raise exception 'HR recruitment access required'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(h)-'linked_by' order by linked_at desc),'[]') from employee_lifecycle.hires h where employee=p_id);
end $$;
create function public.review_employee_enrollment(p_id uuid,p_reports_to uuid,p_employee_id text,p_class text,p_offer uuid default null)
returns text language plpgsql security invoker set search_path='' as $$
declare result text;
begin
 perform public.assign_employee_classification(array[p_id],p_class,(now() at time zone 'Asia/Manila')::date);
 result:=public.review_registration(p_id,'Approved',null,p_reports_to,p_employee_id);
 if p_offer is not null then perform public.link_employee_hire(p_id,p_offer); end if;
 return result;
end $$;
do $$ declare fn regprocedure; begin
 for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('assign_employee_classification','employee_classification_details','employee_branch_location','employee_classification_directory','employee_hire_choices','link_employee_hire','employee_recruitment_records','review_employee_enrollment') loop
 execute format('revoke all on function %s from public, anon',fn); execute format('grant execute on function %s to authenticated',fn);
 end loop;
end $$;

create function public.offer_enrolled_employee_choices(p_offer uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'full_name',u.full_name,'employee_id',u.employee_id) order by u.full_name,u.employee_id),'[]')
 from public.job_offers o join public.job_applications a on a.id=o.application_id left join public.job_posts j on j.id=a.job_post_id
 left join public.job_requisitions r on r.id=coalesce(a.requisition_id,j.requisition_id)
 join public.hris_users u on u.business_unit_id=coalesce(r.business_unit_id,j.business_unit_id)
 where o.id=p_offer and public.has_recruitment_admin_access() and public.has_feature_permission('Recruitment','edit')
 and public.can_manage_employee_documents(u.id) and u.status='Active' and not coalesce(u.is_duplicate,false) and coalesce(u.registration_status,'') not in ('Pending','Rejected')
$$;
revoke all on function public.offer_enrolled_employee_choices(uuid) from public,anon;
grant execute on function public.offer_enrolled_employee_choices(uuid) to authenticated;

-- Prevent removal/replacement of original objects already retained in an employee packet.
create index hires_documents_gin on employee_lifecycle.hires using gin(documents jsonb_path_ops);
create function public.is_retained_recruitment_file(p_bucket text,p_name text) returns boolean language sql stable security definer set search_path='' as $$
 select case when p_bucket in ('offer-assets','candidate-recruitment-documents','interview-rating-attachments','recruitment-uploads') then exists(
 select from employee_lifecycle.hires h where h.documents @> jsonb_build_array(jsonb_build_object('bucket',p_bucket,'path',p_name))) else false end
$$;
revoke all on function public.is_retained_recruitment_file(text,text) from public;
grant execute on function public.is_retained_recruitment_file(text,text) to authenticated;
create policy employee_recruitment_original_delete on storage.objects as restrictive for delete to authenticated using (not public.is_retained_recruitment_file(bucket_id,name));
create policy employee_recruitment_original_update on storage.objects as restrictive for update to authenticated using (not public.is_retained_recruitment_file(bucket_id,name)) with check (not public.is_retained_recruitment_file(bucket_id,name));
