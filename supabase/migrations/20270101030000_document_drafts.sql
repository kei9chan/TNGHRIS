-- Phase 1. No employee endpoint, delivery state, queue, triggers or outbound calls.
create table private.doc_templates(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null,
 entity uuid not null references private.employer_entities,
 title text not null check(length(title) between 2 and 140), body text not null check(length(trim(body)) between 1 and 30000),
 created timestamptz not null default now()
);
create index doc_template_owner on private.doc_templates(owner_id,created);
create table private.doc_batches(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null, reviewer uuid not null check(reviewer<>owner_id),
 entity uuid not null references private.employer_entities, title text not null check(length(title) between 2 and 140),
 archived boolean not null default false, created timestamptz not null default now()
);
create index doc_batch_owner on private.doc_batches(owner_id,created);
create index doc_batch_reviewer on private.doc_batches(reviewer,created);
create table private.doc_copies(
 id uuid primary key default gen_random_uuid(), batch uuid not null references private.doc_batches,
 person uuid not null, employee_no text not null, employee_name text not null,
 employer_name text not null, roster_rev bigint not null,
 pdf bytea, body text, template uuid references private.doc_templates,
 created timestamptz not null default now(), retired timestamptz,
 preview_key uuid, preview_rev bigint, reviewed_at timestamptz, reviewed_rev bigint, reviewed_by uuid,
 check ((pdf is not null and body is null and template is null) or
        (pdf is null and body is not null and template is not null))
);
create unique index doc_current_recipient on private.doc_copies(batch,person) where retired is null;
create unique index doc_current_number on private.doc_copies(batch,lower(trim(employee_no))) where retired is null;
create unique index doc_distinct_pdf on private.doc_copies(batch,sha256(pdf)) where retired is null and pdf is not null;
do $$
declare t text;
begin
 foreach t in array array['doc_templates','doc_batches','doc_copies'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('revoke all on table private.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;

create view private.doc_staff as
select distinct h.id,h.full_name as name,h.auth_user_id
from public.hris_users h join public.user_roles u on u.user_id=h.id
join public.roles r on r.id=u.role_id and r.is_active
where h.status='Active' and not coalesce(h.is_duplicate,false) and coalesce(h.registration_status,'Approved')='Approved'
and h.auth_user_id is not null and u.scope_type='GLOBAL' and u.is_active
and u.role_id in ('HR Manager','Board of Director')
and exists (
 select 1 from private.effective_role_ids(h.id) f
 join public.role_permissions rp on rp.role_id=f.role_id
 join public.resources res on res.id=rp.resource_id and res.is_active
 where rp.resource_id='EmployeeDocuments' and 'manage'=any(rp.permissions)
);
revoke all on private.doc_staff from public,anon,authenticated,service_role;

create view private.doc_people as
select p.id,p.name,p.number,p.state,p.rev,p.mapped as entity,e.name as employer,
 (p.state='Confirmed' and p.employer=p.mapped) is true as confirmed,
 (nullif(trim(p.number),'') is not null and count(*) over(partition by lower(trim(p.number)))=1) as unique_number
from private.employer_roster p left join private.employer_entities e on e.id=p.mapped
where p.status='Active' and nullif(trim(p.name),'') is not null;
revoke all on private.doc_people from public,anon,authenticated,service_role;

-- Content is fetched individually. Any roster change suspends a prior review.
create view private.doc_checks as
select c.id,c.batch,c.person,c.employee_name as name,c.employee_no as number,c.employer_name as employer,
 c.pdf is not null as pdf,c.reviewed_at,c.reviewed_by,p.rev,p.state,
 case when p.id is null or not p.unique_number or p.entity is distinct from b.entity
   or (p.name,p.number,p.employer) is distinct from (c.employee_name,c.employee_no,c.employer_name)
   or p.state not in ('Confirmed','Review','Payroll match') then 'Mismatch'
 when not p.confirmed then 'Confirm employer'
 when c.reviewed_by=b.reviewer and c.reviewed_rev=p.rev then 'Reviewed'
 else 'Needs review' end as status
from private.doc_copies c join private.doc_batches b on b.id=c.batch
left join private.doc_people p on p.id=c.person where c.retired is null;
revoke all on private.doc_checks from public,anon,authenticated,service_role;

create function public.document_center(action text,args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=public.current_hris_user_id(); org uuid:=(args->>'entity')::uuid;
 target uuid:=(args->>'batch')::uuid; other uuid:=(args->>'reviewer')::uuid;
 b private.doc_batches; p private.doc_people; item private.doc_checks; tpl private.doc_templates;
 title_in text:=trim(args->>'title'); raw bytea; content text; result_id uuid; token uuid;
begin
 if me is null or public.file_review_access() is not true or not exists(
  select 1 from private.doc_staff where id=me and auth_user_id=auth.uid()
 ) then raise insufficient_privilege; end if;

 if action='list' then
  return jsonb_build_object('viewer',me,
   'companies',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]') from private.employer_entities),
   'reviewers',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]') from private.doc_staff where auth_user_id<>auth.uid()),
   'templates',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created desc),'[]') from private.doc_templates t where owner_id=me),
   'batches',(select coalesce(jsonb_agg(to_jsonb(x) order by x.created desc),'[]') from (
     select d.*,e.name as employer,h.full_name as reviewer_name from private.doc_batches d
     join private.employer_entities e on e.id=d.entity left join public.hris_users h on h.id=d.reviewer
     where me in (d.owner_id,d.reviewer)) x));
 elsif action='template' then
  if nullif(trim(args->>'body'),'') is null or
    regexp_replace(args->>'body','\{\{(name|number|employer)\}\}','','g') ~ '\{\{|\}\}' then
    raise exception 'Use only name, number and employer fields'; end if;
  insert into private.doc_templates(owner_id,entity,title,body) values(me,org,title_in,args->>'body') returning id into result_id;
  return to_jsonb(result_id);
 elsif action='create' then
  if not exists(select 1 from private.doc_staff where id=other and auth_user_id<>auth.uid()) then
   raise exception 'Select a different authorized reviewer'; end if;
  insert into private.doc_batches(owner_id,reviewer,entity,title) values(me,other,org,title_in) returning id into result_id;
  return to_jsonb(result_id);
 end if;

 select * into b from private.doc_batches where id=target and me in (owner_id,reviewer) for update;
 if not found then raise insufficient_privilege; end if;
 if action='detail' then
  return jsonb_build_object('batch',b.id,'archived',b.archived,
   'people',(select coalesce(jsonb_agg(to_jsonb(d) order by d.name),'[]') from private.doc_people d
     where b.owner_id=me and not b.archived and d.entity=b.entity and d.id not in (b.owner_id,b.reviewer)),
   'copies',(select coalesce(jsonb_agg(to_jsonb(d) order by d.name),'[]') from private.doc_checks d where d.batch=b.id));
 end if;
 if b.archived then raise exception 'This batch is archived'; end if;
 if action='archive' and me=b.owner_id then
  update private.doc_batches set archived=true where id=b.id; return 'true';
 elsif action='add' and me=b.owner_id then
  select * into p from private.doc_people where id=(args->>'person')::uuid;
  if not found or p.id in (me,b.reviewer) or p.entity is distinct from b.entity or not p.unique_number
    or p.state not in ('Payroll match','Review','Confirmed') or p.rev is distinct from (args->>'rev')::bigint
    or (p.name,p.number,p.employer) is distinct from (args->>'name',args->>'number',args->>'employer') then
   raise exception 'Recipient or employer mismatch. Refresh the batch'; end if;
  if args->>'template' is not null and args->>'pdf' is null then
   select * into tpl from private.doc_templates where id=(args->>'template')::uuid and owner_id=me and entity=b.entity;
   if not found then raise insufficient_privilege; end if;
   content:=replace(replace(replace(tpl.body,'{{name}}',p.name),'{{number}}',p.number),'{{employer}}',p.employer);
  elsif args->>'pdf' is not null and args->>'template' is null then
   if lower(args->>'filename') is distinct from lower(trim(p.number)||'.pdf') then
    raise exception 'Filename must match the employee number'; end if;
   if length(args->>'pdf')>6990508 then raise exception 'PDF exceeds 5 MB'; end if;
   raw:=decode(args->>'pdf','base64');
   if octet_length(raw) not between 40 and 5242880 or substring(raw from 1 for 5)<>convert_to('%PDF-','UTF8')
    or position(convert_to('%%EOF','UTF8') in substring(raw from greatest(octet_length(raw)-1024,1)))=0 then
    raise exception 'Provide a complete PDF up to 5 MB'; end if;
  else raise exception 'Choose one PDF or template'; end if;
  insert into private.doc_copies(batch,person,employee_name,employee_no,employer_name,roster_rev,pdf,body,template)
   values(b.id,p.id,p.name,p.number,p.employer,p.rev,raw,content,tpl.id) returning id into result_id;
  return to_jsonb(result_id);
 end if;
 select * into item from private.doc_checks where batch=b.id and id=(args->>'copy')::uuid;
 if not found then raise insufficient_privilege; end if;
 if action='retire' and me=b.owner_id then
  update private.doc_copies set retired=now(),preview_key=null where id=item.id; return 'true';
 elsif action='preview' then
  if me=b.reviewer and item.status='Needs review' then
    token:=gen_random_uuid();
    update private.doc_copies set preview_key=token,preview_rev=item.rev where id=item.id;
  end if;
  return (select jsonb_build_object('item',to_jsonb(item),'token',token,'body',c.body,
    'pdf',encode(c.pdf,'base64')) from private.doc_copies c where id=item.id);
 elsif action='review' and me=b.reviewer then
  if item.status<>'Needs review' or item.rev is distinct from (args->>'rev')::bigint
    or args->>'checked' is distinct from 'true' then raise exception 'Check this copy and its confirmed employer again'; end if;
  update private.doc_copies set reviewed_by=me,reviewed_at=now(),reviewed_rev=item.rev,preview_key=null
   where id=item.id and preview_rev=item.rev and preview_key=(args->>'token')::uuid;
  if not found then raise exception 'Reopen the latest preview'; end if;
  return 'true';
 end if;
 raise insufficient_privilege;
exception when unique_violation then raise exception 'Duplicate recipient or PDF in this batch';
end $$;
revoke all on function public.document_center(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.document_center(text,jsonb) to authenticated;
