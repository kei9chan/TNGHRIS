-- Separate point-in-time audit. No updates or triggers on personnel records.
create table private.file_review_roster as select u.id as emp,coalesce(b.name,'Unassigned') as unit,u.employment_status::text as kind,
array_remove(array[
case when u.business_unit_id is null or b.id is null then 'Business unit' end,
case when u.department_id is null then 'Department' end,
case when nullif(trim(u.employee_id::text),'') is null then 'Employee number' end,
case when nullif(trim(u.position),'') is null then 'Position' end,
case when u.date_hired is null then 'Hire date' end,
case when nullif(trim(u.reports_to),'') is null then 'Reporting line' end,
case when u.employment_status is null then 'Employment type' end,
case when u.employment_status='Probationary' and u.date_hired<=date '2026-12-29'-150 then 'Probation review (150+ days)' end,
case when u.employment_status='Contractual' then 'Contract basis and term' end],null) flags,
(select count(*) from public.user_documents d where d.user_id=u.id and d.archived_at is null) docs,
(select count(*) from public.envelopes e where e.employee_id::text=u.id::text) envelopes,
(select count(*) from public.job_offers j where lower(trim(j.recipient_email))=lower(trim(u.email)) and nullif(trim(u.email),'') is not null and j.signed_at is not null) offers,
(select count(*) from public.onboarding_checklists c where c.employee_id::text=u.id::text) onboarding
from public.hris_users u left join public.business_units b on b.id=u.business_unit_id where u.status='Active';
alter table private.file_review_roster add primary key(emp);
create table private.file_review_items(code text primary key,title text,hint text,seq numeric);
insert into private.file_review_items values
('identity','Account and legal employer','Confirm employee or nonemployee, employing entity, BU, classification and service dates against source records.',0),
('agreement','Signed employment agreement','Check employer, employee, applicable type, dates, all pages, signatures and amendments.',1),
('assignment','Job description and Annex A','Confirm role, duties, reporting line and signed annexes.',2),
('terms','Compensation and benefits schedule','Verify signed terms and effective dates. Avoid bank and government ID details.',3),
('standards','Regularization standards','For probationary service, verify standards communicated at engagement and dated receipt.',4),
('review','Status and appointment documents','Check regularization, extensions, term basis, transfers, promotion or assignment letters as applicable.',5),
('authority','Management and cross-unit authority','Check reporting, approval limits and multi-unit assignment terms where applicable.',6),
('privacy','Confidentiality and data protection','Check signed confidentiality clauses and privacy policy receipt. Record the document, clause number, version and date.',7),
('nda','Standalone non-disclosure agreement (NDA)','Check the separate signed NDA, parties, date and scope. A contract clause alone does not verify this item. Record its section under confidentiality. If no separate NDA is required, explain why under Not applicable.',7.5),
('assets','Cash, stock and asset accountability','Verify assigned responsibilities and signed custody forms where applicable.',8),
('conflict','Conflict of interest declaration','Check applicable declaration, date and signature.',9),
('loan','Loan and deduction documents','Where applicable, check signed agreements and separate authorizations. No payroll action.',10),
('policy','Handbook and discipline receipt','Identify the version actually issued and dated acknowledgment. Do not use an unadopted draft.',11),
('copy','Employee copy and delivery proof','Verify receipt of contract and applicable annexes. Record actual delivery date.',12);
create table private.file_review_log(
 rev bigint generated always as identity primary key,
 emp uuid references private.file_review_roster not null,
 code text references private.file_review_items not null,
 state text not null check(state in ('Unchecked','Located','Verified','Missing','Incomplete','Not applicable')),
 note text not null, path text unique, actor uuid not null, stamped timestamptz not null default now());
create index file_review_recent on private.file_review_log(emp,code,rev desc);
alter table private.file_review_roster enable row level security;
alter table private.file_review_items enable row level security;
alter table private.file_review_log enable row level security;
revoke all on private.file_review_roster,private.file_review_items,private.file_review_log from public,anon,authenticated;
create function public.file_review_access() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.hris_users h join public.user_roles r on r.user_id=h.id
 where h.id=public.current_hris_user_id() and h.auth_user_id=auth.uid() and h.status='Active'
 and r.role_id in ('HR Manager','Board of Director') and r.is_active and r.scope_type='GLOBAL'
 and public.has_feature_permission('EmployeeDocuments','manage'))
$$;
create function public.file_review_read(p_emp uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if not public.file_review_access() then raise insufficient_privilege; end if;
 if p_emp is null then
 with latest as (select distinct on(emp,code) emp,code,state from private.file_review_log order by emp,code,rev desc),
 counts as (select emp,max(state) filter(where code='nda') nda,count(*) filter(where state in ('Verified','Not applicable')) done,
 count(*) filter(where state in ('Missing','Incomplete')) gaps,
 count(*) filter(where state='Verified') verified from latest group by emp)
 select jsonb_build_object('viewer',public.current_hris_user_id(),'total',(select count(*) from private.file_review_items),
 'people',coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('name',h.full_name,'number',h.employee_id,'position',h.position,'department',h.department,'hire',h.date_hired,
 'nda',coalesce(c.nda,'Unchecked'),'done',coalesce(c.done,0),'verified',coalesce(c.verified,0),'gaps',coalesce(c.gaps,0)) order by h.full_name,r.emp),'[]'))
 into result from private.file_review_roster r join public.hris_users h on h.id=r.emp left join counts c on c.emp=r.emp;
 else
 if p_emp=public.current_hris_user_id() then raise insufficient_privilege; end if;
 select jsonb_agg(to_jsonb(i)||jsonb_build_object('history',coalesce((select jsonb_agg(jsonb_build_object('rev',l.rev,'state',l.state,'note',l.note,'path',l.path,'actor',h.full_name,'at',l.stamped) order by l.rev desc) from private.file_review_log l left join public.hris_users h on h.id=l.actor where l.emp=p_emp and l.code=i.code),'[]')) order by i.seq)
 into result from private.file_review_items i where exists(select from private.file_review_roster where emp=p_emp);
 end if;
 return result;
end $$;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('hr-file-review','hr-file-review',false,10485760,array['application/pdf','image/jpeg','image/png']);
create function public.file_review_path(p_name text,p_read boolean) returns boolean language sql stable security definer set search_path='' as $$
 select public.file_review_access() and exists(select from private.file_review_roster r join private.file_review_items i on i.code=split_part(p_name,'/',2)
 where r.emp::text=split_part(p_name,'/',1) and r.emp<>public.current_hris_user_id()
 and p_name ~ '^[0-9a-f-]{36}/[a-z]+/[0-9a-f-]{36}[.](pdf|jpg|png)$'
 and (not p_read or exists(select from private.file_review_log where path=p_name)))
$$;
create policy file_review_read on storage.objects for select to authenticated using(bucket_id='hr-file-review' and public.file_review_path(name,true));
create policy file_review_add on storage.objects for insert to authenticated with check(bucket_id='hr-file-review' and public.file_review_path(name,false));
create policy file_review_select_guard on storage.objects as restrictive for select using(case when bucket_id='hr-file-review' then public.file_review_path(name,true) else true end);
create policy file_review_insert_guard on storage.objects as restrictive for insert with check(case when bucket_id='hr-file-review' then public.file_review_path(name,false) else true end);
create policy file_review_no_update on storage.objects as restrictive for update using(bucket_id<>'hr-file-review') with check(bucket_id<>'hr-file-review');
create policy file_review_no_delete on storage.objects as restrictive for delete using(bucket_id<>'hr-file-review');
create function public.file_review_save(p_emp uuid,p_code text,p_state text,p_note text,p_path text,p_rev bigint) returns bigint language plpgsql security definer set search_path='' as $$
declare v bigint; actor_id uuid:=public.current_hris_user_id();
begin
 if not public.file_review_access() or actor_id=p_emp then raise insufficient_privilege; end if;
 perform 1 from private.file_review_roster where emp=p_emp for update;
 if not found then raise exception 'Account outside review'; end if;
 select coalesce(max(rev),0) into v from private.file_review_log where emp=p_emp and code=p_code;
 if p_rev is distinct from v then raise exception 'Refresh the checklist before saving'; end if;
 if length(trim(coalesce(p_note,'')))<3 or length(p_note)>500 then raise exception 'Enter a short verification note'; end if;
 if p_path is not null and (not public.file_review_path(p_path,false) or split_part(p_path,'/',1)<>p_emp::text or split_part(p_path,'/',2)<>p_code or not exists(select from storage.objects where bucket_id='hr-file-review' and name=p_path and owner_id=auth.uid()::text)) then raise exception 'Invalid attachment'; end if;
 if p_state='Verified' and p_path is null and not exists(select from private.file_review_log where emp=p_emp and code=p_code and path is not null) then raise exception 'Upload supporting evidence first'; end if;
 insert into private.file_review_log(emp,code,state,note,path,actor) values(p_emp,p_code,p_state,trim(p_note),p_path,actor_id) returning rev into v;
 return v;
end $$;
revoke all on function public.file_review_access(),public.file_review_read(uuid),public.file_review_save(uuid,text,text,text,text,bigint),public.file_review_path(text,boolean) from public,anon;
grant execute on function public.file_review_access(),public.file_review_read(uuid),public.file_review_save(uuid,text,text,text,text,bigint),public.file_review_path(text,boolean) to authenticated;
