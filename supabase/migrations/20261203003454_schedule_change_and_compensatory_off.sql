-- Request-only access: all mutations pass identity, current routing and state checks.
create schema schedule_help;
revoke all on schema schedule_help from public,anon,authenticated;
create table schedule_help.requests (
 id uuid primary key default gen_random_uuid(), employee_id uuid not null references public.hris_users(id),
 manager_id uuid not null references public.hris_users(id), hr_id uuid not null references public.hris_users(id),
 unit uuid not null, kind text not null check(kind in('move_off','work_off','record_work','use_credit')),
 work_date date not null, off_date date, template_id uuid references public.shift_templates(id),
 credit_id uuid, reason text not null, coverage text not null default '', evidence text not null default '', actual_minutes integer,
 status text not null default 'pending_manager' check(status in('pending_manager','returned','authorized','pending_hr','completed','scheduled','taken','rejected','cancelled')),
 revision integer not null default 1, original jsonb not null, expected jsonb not null, template_hash text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(employee_id,id)
);
create table schedule_help.credits (
 id uuid primary key default gen_random_uuid(), employee_id uuid not null references public.hris_users(id),
 source_id uuid not null unique references schedule_help.requests(id), work_date date not null,
 verified_by uuid not null references public.hris_users(id), verification text not null,
 earned_at timestamptz not null default now(), target_date date not null,
 reserved_by uuid references schedule_help.requests(id), used_at timestamptz,
 unique(employee_id,work_date)
);
alter table schedule_help.requests add foreign key(credit_id) references schedule_help.credits(id);
create table schedule_help.history (
 id bigint generated always as identity primary key, request_id uuid not null references schedule_help.requests(id),
 actor uuid not null, action text not null, note text not null, at timestamptz not null default now(), snapshot jsonb not null
);
alter table schedule_help.requests enable row level security;
alter table schedule_help.credits enable row level security;
alter table schedule_help.history enable row level security;
revoke all on all tables in schema schedule_help from public,anon,authenticated;
create index on schedule_help.requests(employee_id,created_at desc);
create index on schedule_help.requests(manager_id,status);
create index on schedule_help.requests(hr_id,status);
create index on schedule_help.history(request_id);
create index on schedule_help.credits(employee_id);

create function schedule_help.manager(p_employee uuid) returns uuid language sql stable security definer set search_path='' as $$
 select a.id from public.hris_users e join public.hris_users a on e.reports_to in(a.id::text,a.auth_user_id::text)
 where e.id=p_employee and e.id<>a.id and lower(e.status)='active' and lower(a.status)='active' limit 1;
$$;
create function schedule_help.hr(p_employee uuid) returns uuid language sql stable security definer set search_path='' as $$
 select r.hr_id from inventory_recon.routing r join public.hris_users e on e.business_unit_id=r.unit
 join public.hris_users h on h.id=r.hr_id where e.id=p_employee and lower(h.status)='active'
 and private.workflow_user_has_role(h.id,'HR Manager');
$$;
create function schedule_help.can_read(p_employee uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.payroll_actor_id() is not null and (public.current_hris_user_id()=p_employee
 or public.current_hris_user_id()=schedule_help.manager(p_employee)
 or public.current_hris_user_id()=schedule_help.hr(p_employee)
 or exists(select 1 from inventory_recon.routing r join public.hris_users e on e.business_unit_id=r.unit
 where e.id=p_employee and r.kay_id=public.current_hris_user_id() and private.workflow_user_has_role(r.kay_id,'Board of Director')));
$$;
create function schedule_help.day(p_employee uuid,p_date date) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce((select jsonb_agg(x) from jsonb_array_elements(p.snapshot) x where (x->>'date')::date=p_date),'[]')
 from public.payroll_schedule_publications p where p.employee_id=p_employee and p_date between p.effective_from and p.effective_to
 and (not p.approval_required or exists(select 1 from public.payroll_schedule_overrides o where o.publication_id=p.id and o.decision='approve'))
 order by p.version desc limit 1;
$$;
create function schedule_help.expected(p_employee uuid,p_dates date[]) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_object_agg(w::text,jsonb_build_object('draft',md5(private.payroll_schedule_draft(p_employee,w)::text),
 'publication',(select id from public.payroll_schedule_publications p where p.employee_id=p_employee and p.effective_from=w order by version desc limit 1)))
 from(select distinct date_trunc('week',d)::date w from unnest(p_dates) d where d is not null) weeks;
$$;
create function schedule_help.log(p_id uuid,p_action text,p_note text) returns void language sql security definer set search_path='' as $$
 insert into schedule_help.history(request_id,actor,action,note,snapshot)
 select id,public.current_hris_user_id(),p_action,p_note,to_jsonb(r) from schedule_help.requests r where id=p_id;
$$;
create function schedule_help.notify(p_user uuid,p_id uuid,p_title text,p_message text,p_key text) returns void language sql security definer set search_path='' as $$
 insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
 values(p_user::text,'SCHEDULE_HELP',p_title,p_message,'/payroll/schedule-requests?request='||p_id,p_id::text,'schedule-help:'||p_id||':'||p_key)
 on conflict(user_id,dedupe_key) do nothing;
$$;

create function public.submit_schedule_help(p_kind text,p_work_date date,p_off_date date default null,p_template uuid default null,p_credit uuid default null,p_reason text default '',p_coverage text default '',p_evidence text default '',p_minutes integer default null,p_id uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id();m uuid;h uuid;bu uuid;r schedule_help.requests;c schedule_help.credits;original jsonb;t public.shift_templates;today date:=(now() at time zone 'Asia/Manila')::date;
begin
 perform pg_advisory_xact_lock(hashtextextended('payroll-schedule-publication',0));
 if private.payroll_actor_id() is null then raise exception 'Active account required' using errcode='42501';end if;
 m:=schedule_help.manager(actor);h:=schedule_help.hr(actor);
 if m is null or h is null then raise exception 'Ask HR to complete your reporting line and HR reviewer assignment';end if;
 select business_unit_id into bu from public.hris_users where id=actor;
 if p_kind is null or p_kind not in('move_off','work_off','record_work','use_credit') or p_work_date is null
 or length(trim(coalesce(p_reason,''))) not between 3 and 1000 or length(coalesce(p_evidence,''))>2000 or length(coalesce(p_coverage,''))>1000 then raise exception 'Choose a request type, date and reason';end if;
 if p_id is not null then
 select * into r from schedule_help.requests where id=p_id for update;
 if r.id is null or r.employee_id<>actor or r.status<>'returned' then raise exception 'Only your returned request can be resubmitted' using errcode='42501';end if;
 if r.credit_id is not null then update schedule_help.credits set reserved_by=null where id=r.credit_id and reserved_by=r.id and used_at is null;end if;
 end if;
 if p_kind='record_work' then
 if p_work_date>today or p_minutes is null or p_minutes not between 1 and 1380 or length(trim(coalesce(p_evidence,'')))<3 then raise exception 'Record the past work date, actual minutes and work evidence';end if;
 elsif p_kind in('move_off','work_off') and (p_work_date<today or p_work_date>today+56) then raise exception 'Choose today or a future event within eight weeks';end if;
 if p_kind in('move_off','use_credit') then
 if p_off_date is null or p_off_date<=today or p_off_date>today+56 or (p_kind='move_off' and p_off_date=p_work_date) then raise exception 'Choose a different future off date within eight weeks';end if;
 if length(trim(coalesce(p_coverage,'')))<3 then raise exception 'Explain who will cover your work on the replacement date';end if;
 if not exists(select 1 from jsonb_array_elements(schedule_help.day(actor,p_off_date)) x where x->>'kind'='work') then raise exception 'The proposed off must replace a published working day';end if;
 elsif p_off_date is not null then raise exception 'Schedule your replacement off after the credit is verified';end if;
 if p_kind='use_credit' then
 select * into c from schedule_help.credits where id=p_credit and employee_id=actor for update;
 if c.id is null or c.used_at is not null or c.reserved_by is not null then raise exception 'Choose an available replacement-off credit';end if;
 p_work_date:=c.work_date;
 else
 if p_credit is not null then raise exception 'This request does not use a credit';end if;
 if not exists(select 1 from jsonb_array_elements(schedule_help.day(actor,p_work_date)) x where x->>'kind'='rest') then raise exception 'The event date must be a published rest day. Ask HR to review missing historical schedules';end if;
 if exists(select 1 from schedule_help.requests x where x.employee_id=actor and x.work_date=p_work_date and x.kind<>'use_credit' and x.status not in('rejected','cancelled') and x.id is distinct from p_id) then raise exception 'A request already exists for this rest day';end if;
 end if;
 if p_kind='use_credit' and exists(select 1 from schedule_help.requests x where x.employee_id=actor and x.off_date=p_off_date and x.status in('pending_manager','scheduled','taken') and x.id is distinct from p_id) then raise exception 'A request already reserves that off date';end if;
 if p_kind in('move_off','work_off') then
 select * into t from public.shift_templates where id=p_template and business_unit_id=bu and schedule_kind='work' and private.schedule_preset_visible(created_by);
 if t.id is null then raise exception 'Select a working shift from your business unit';end if;
 else p_template:=null;end if;
 original:=jsonb_build_object('work',schedule_help.day(actor,p_work_date),'off',case when p_off_date is not null then schedule_help.day(actor,p_off_date) else '[]'::jsonb end);
 insert into schedule_help.requests(id,employee_id,manager_id,hr_id,unit,kind,work_date,off_date,template_id,credit_id,reason,coverage,evidence,actual_minutes,original,expected,template_hash)
 values(coalesce(p_id,gen_random_uuid()),actor,m,h,bu,p_kind,p_work_date,p_off_date,p_template,p_credit,trim(p_reason),trim(p_coverage),trim(p_evidence),p_minutes,original,
 schedule_help.expected(actor,array[p_work_date,p_off_date]),case when p_template is not null then md5(to_jsonb(t)::text) end)
 on conflict(id) do update set manager_id=m,hr_id=h,unit=bu,kind=excluded.kind,work_date=excluded.work_date,off_date=excluded.off_date,template_id=excluded.template_id,credit_id=excluded.credit_id,reason=excluded.reason,coverage=excluded.coverage,evidence=excluded.evidence,actual_minutes=excluded.actual_minutes,original=excluded.original,expected=excluded.expected,template_hash=excluded.template_hash,status='pending_manager',revision=requests.revision+1,updated_at=now() returning * into r;
 if p_kind='use_credit' then update schedule_help.credits set reserved_by=r.id where id=p_credit;end if;
 perform schedule_help.log(r.id,'submitted',p_reason);
 perform schedule_help.notify(m,r.id,'Schedule request awaiting your review','Review the original schedule and requested changes.',r.revision||':submitted');
 return r.id;
end $$;

alter function private.schedule_submission_approval_allows_preset(uuid,uuid,date,uuid,text) rename to schedule_pre_help_approval_allows_preset;
create function private.schedule_submission_approval_allows_preset(p_employee uuid,p_template uuid,p_date date,p_actor uuid,p_notes text)
returns boolean language sql stable security definer set search_path='' as $$
 select private.schedule_pre_help_approval_allows_preset(p_employee,p_template,p_date,p_actor,p_notes)
 or (auth.uid() is not null and p_actor=public.current_hris_user_id() and p_actor=schedule_help.manager(p_employee)
 and exists(select 1 from schedule_help.requests r where r.employee_id=p_employee and r.manager_id=p_actor
 and r.status='pending_manager' and r.kind in('move_off','work_off') and r.work_date=p_date and r.template_id=p_template
 and p_notes='Schedule change: '||r.id));
$$;
revoke all on function private.schedule_pre_help_approval_allows_preset(uuid,uuid,date,uuid,text),private.schedule_submission_approval_allows_preset(uuid,uuid,date,uuid,text) from public,anon,authenticated;

-- Applies only requested days; publishes all affected weeks in one transaction.
create function schedule_help.apply(p_id uuid,p_restore boolean default false) returns void language plpgsql security definer set search_path='' as $$
declare r schedule_help.requests;t public.shift_templates;d date;w date;draft jsonb;dates date[];bu uuid;dept uuid;today date:=(now() at time zone 'Asia/Manila')::date;
begin
 select * into r from schedule_help.requests where id=p_id;
 dates:=case when r.kind='move_off' then array[r.work_date,r.off_date] when r.kind='work_off' then array[r.work_date] else array[r.off_date] end;
 if exists(select 1 from unnest(dates) x where x<today) then raise exception 'Historical schedules cannot be rewritten here. Record completed work or ask HR for a correction';end if;
 if not private.payroll_schedule_can_edit(r.employee_id) then raise exception 'Schedule management authority required' using errcode='42501';end if;
 select business_unit_id,department_id into bu,dept from public.hris_users where id=r.employee_id;
 if bu is distinct from r.unit then raise exception 'Business unit changed. Return this request for resubmission';end if;
 foreach d in array dates loop
 if exists(select 1 from public.payroll_schedule_freezes where employee_id=r.employee_id and date_from<=date_trunc('week',d)::date+6 and date_to>=date_trunc('week',d)::date) then raise exception 'Affected week is frozen. Ask HR to resolve through the existing override workflow';end if;
 if exists(select 1 from jsonb_array_elements(private.approved_schedule_leave(r.employee_id,d)) x where (x->>'fullDay')::boolean)
 or private.schedule_day_status(r.employee_id,d)->>'tag' in('suspended','absence','company_holiday','skeletal') then raise exception 'Approved leave or protected HR status conflicts with this change';end if;
 end loop;
 if p_restore then
 -- A replacement rest status overlays the existing working assignment. Restore that assignment only if no other edit intervened.
 if schedule_help.expected(r.employee_id,array[r.off_date]) is distinct from r.expected then raise exception 'Schedule changed since approval. HR must reconcile it before releasing the credit';end if;
 perform public.set_schedule_day_status(r.employee_id,r.off_date,null,'Replacement off cancelled: '||r.id);
 else
 if schedule_help.expected(r.employee_id,array[r.work_date,r.off_date]) is distinct from r.expected then raise exception 'Schedule changed since submission. Return the request for review and resubmission';end if;
 if r.kind in('move_off','work_off') then
 select * into t from public.shift_templates where id=r.template_id and business_unit_id=bu and schedule_kind='work';
 if t.id is null or md5(to_jsonb(t)::text) is distinct from r.template_hash then raise exception 'Shift changed. Return the request for resubmission';end if;
 perform public.set_schedule_day_status(r.employee_id,r.work_date,null,'Approved event work: '||r.id);
 delete from public.shift_assignments where employee_id=r.employee_id and date=r.work_date;
 insert into public.shift_assignments(employee_id,shift_template_id,date,business_unit_id,department_id,created_by,notes)
 values(r.employee_id,t.id,r.work_date,bu,dept,public.current_hris_user_id(),'Schedule change: '||r.id);
 end if;
 if r.off_date is not null then perform public.set_schedule_day_status(r.employee_id,r.off_date,'rest',case when r.kind='use_credit' then 'Compensatory off: ' else 'Moved rest day: ' end||r.id);end if;
 end if;
 for w in select distinct date_trunc('week',x)::date from unnest(dates) x loop
 draft:=private.payroll_schedule_draft(r.employee_id,w);
 perform public.publish_payroll_schedule_week(array[r.employee_id],w,'Schedule request: '||r.id,jsonb_build_object(r.employee_id::text,md5(draft::text)));
 end loop;
end $$;

create function public.review_schedule_help(p_id uuid,p_revision integer,p_action text,p_note text,p_minutes integer default null,p_evidence text default null,p_eligible boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id();r schedule_help.requests;manager boolean;hr boolean;today date:=(now() at time zone 'Asia/Manila')::date;
begin
 perform pg_advisory_xact_lock(hashtextextended('payroll-schedule-publication',0));
 select * into r from schedule_help.requests where id=p_id for update;
 if private.payroll_actor_id() is null or r.id is null or not schedule_help.can_read(r.employee_id) then raise exception 'Request access required' using errcode='42501';end if;
 manager:=actor=schedule_help.manager(r.employee_id) and actor<>r.employee_id;
 hr:=actor=schedule_help.hr(r.employee_id) and actor<>r.employee_id;
 if p_revision is distinct from r.revision then raise exception 'Request changed. Refresh before acting';end if;
 if length(trim(coalesce(p_note,''))) not between 3 and 1000 then raise exception 'Provide a decision note';end if;
 if p_action='withdraw' and actor=r.employee_id and r.status in('pending_manager','returned') then
 update schedule_help.requests set status='cancelled' where id=r.id;
 elsif p_action in('return','reject') and ((manager and r.status='pending_manager') or (hr and r.status='pending_hr' and p_action='reject')) then
 update schedule_help.requests set status=case when p_action='return' then 'returned' else 'rejected' end where id=r.id;
 elsif p_action='approve' and manager and r.status='pending_manager' then
 if r.manager_id<>actor then raise exception 'Reporting line changed. Return this request for resubmission';end if;
 if r.kind in('move_off','work_off','use_credit') then
 if r.kind='use_credit' then
 if not exists(select 1 from schedule_help.credits where id=r.credit_id and employee_id=r.employee_id and reserved_by=r.id and used_at is null) then raise exception 'Replacement credit unavailable';end if;
 update schedule_help.requests set status='scheduled' where id=r.id;
 end if;
 perform schedule_help.apply(r.id);
 update schedule_help.requests set status=case r.kind when 'work_off' then 'authorized' when 'use_credit' then 'scheduled' else 'completed' end,
 expected=case when r.kind='use_credit' then schedule_help.expected(r.employee_id,array[r.off_date]) else expected end where id=r.id;
 else
 update schedule_help.requests set status='pending_hr',hr_id=schedule_help.hr(r.employee_id) where id=r.id;
 end if;
 elsif p_action='confirm_work' and manager and r.status='authorized' then
 if r.work_date>today or p_minutes is null or p_minutes not between 1 and 1380 or length(trim(coalesce(p_evidence,''))) not between 3 and 2000 then raise exception 'After the event, confirm actual minutes and evidence of work';end if;
 update schedule_help.requests set status='pending_hr',actual_minutes=p_minutes,evidence=trim(p_evidence),hr_id=schedule_help.hr(r.employee_id) where id=r.id;
 elsif p_action='verify_credit' and hr and r.status='pending_hr' then
 if not coalesce(p_eligible,false) or r.actual_minutes is null or r.actual_minutes<1 then raise exception 'HR must verify a full qualifying day and managerial exemption / contractual eligibility';end if;
 insert into schedule_help.credits(employee_id,source_id,work_date,verified_by,verification,target_date)
 values(r.employee_id,r.id,r.work_date,actor,p_note,r.work_date+14);
 update schedule_help.requests set status='completed' where id=r.id;
 elsif p_action='taken' and (manager or hr) and r.kind='use_credit' and r.status='scheduled' then
 if r.off_date>today then raise exception 'Confirm taken only on or after the approved off date';end if;
 if not exists(select 1 from jsonb_array_elements(schedule_help.day(r.employee_id,r.off_date)) x where x->>'compensatoryRequest'=r.id::text) then raise exception 'Published off changed. HR must reconcile before confirming taken';end if;
 update schedule_help.credits set used_at=now() where id=r.credit_id and reserved_by=r.id and used_at is null;
 if not found then raise exception 'Credit already consumed or released';end if;
 update schedule_help.requests set status='taken' where id=r.id;
 elsif p_action='cancel_off' and (manager or hr) and r.kind='use_credit' and r.status='scheduled' then
 if r.off_date>=today then perform schedule_help.apply(r.id,true);
 elsif not hr then raise exception 'HR must confirm an unused off after its scheduled date';end if;
 update schedule_help.requests set status='cancelled' where id=r.id;
 update schedule_help.credits set reserved_by=null where id=r.credit_id and reserved_by=r.id and used_at is null;
 elsif p_action='cancel_event' and manager and r.kind='work_off' and r.status='authorized' then
 -- Preserve the published work schedule. Its cancellation must be a separately reviewed schedule revision.
 update schedule_help.requests set status='cancelled' where id=r.id;
 else raise exception 'This action is not available for you at this stage' using errcode='42501';end if;
 if p_action in('withdraw','return','reject') and r.credit_id is not null then update schedule_help.credits set reserved_by=null where id=r.credit_id and reserved_by=r.id and used_at is null;end if;
 update schedule_help.requests set revision=revision+1,updated_at=now() where id=r.id returning * into r;
 perform schedule_help.log(r.id,p_action,p_note);
 perform schedule_help.notify(r.employee_id,r.id,'Schedule request updated',replace(r.status,'_',' ')||': '||p_note,r.revision||':update');
 if r.status='pending_hr' then perform schedule_help.notify(r.hr_id,r.id,'Replacement off needs HR verification','Verify work evidence and full-day eligibility before awarding credit.',r.revision||':hr');end if;
end $$;

-- Compensatory off is a paid manager rest status, not an annual-leave debit.
alter function private.payroll_schedule_draft(uuid,date) rename to payroll_pre_comp_off_draft;
create function private.payroll_schedule_draft(p_employee uuid,p_week date) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(case when r.id is not null and x->>'kind'='rest' then x||jsonb_build_object('name','Compensatory Off','compensatoryRequest',r.id) else x end order by x->>'date'),'[]')
 from jsonb_array_elements(private.payroll_pre_comp_off_draft(p_employee,p_week)) x
 left join schedule_help.requests r on r.employee_id=p_employee and r.off_date=(x->>'date')::date and r.kind='use_credit' and r.status in('scheduled','taken');
$$;

create function public.get_schedule_help() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id();result jsonb;begin
 if private.payroll_actor_id() is null then raise exception 'Active account required' using errcode='42501';end if;
 select jsonb_build_object('today',(now() at time zone 'Asia/Manila')::date,'actor',actor,
 'eligible',schedule_help.manager(actor) is not null and schedule_help.hr(actor) is not null,
 'managerName',(select full_name from public.hris_users where id=schedule_help.manager(actor)),
 'templates',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'start',t.start_time,'end',t.end_time,'flexible',t.is_flexible,'minutes',t.paid_minutes) order by t.name)
 from public.shift_templates t join public.hris_users e on e.business_unit_id=t.business_unit_id where e.id=actor and t.schedule_kind='work' and private.schedule_preset_visible(t.created_by)),'[]'),
 'requests',coalesce((select jsonb_agg(to_jsonb(r)||jsonb_build_object('employeeName',e.full_name,'unitName',e.business_unit,
 'managerName',(select full_name from public.hris_users where id=schedule_help.manager(r.employee_id)),
 'isOwn',r.employee_id=actor,'isManager',actor=schedule_help.manager(r.employee_id) and actor<>r.employee_id,'isHr',actor=schedule_help.hr(r.employee_id) and actor<>r.employee_id,
 'history',coalesce((select jsonb_agg(jsonb_build_object('action',a.action,'note',a.note,'at',a.at,'actorName',u.full_name) order by a.id) from schedule_help.history a join public.hris_users u on u.id=a.actor where a.request_id=r.id),'[]')) order by r.created_at desc)
 from schedule_help.requests r join public.hris_users e on e.id=r.employee_id where schedule_help.can_read(r.employee_id)),'[]'),
 'credits',coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object('employeeName',e.full_name,'unitName',e.business_unit,'offDate',r.off_date,'requestStatus',r.status,
 'state',case when c.used_at is not null then 'Taken' when r.status='scheduled' then 'Scheduled' when c.reserved_by is not null then 'Pending approval' else 'Available' end,
 'overdue',c.used_at is null and c.reserved_by is null and c.target_date<(now() at time zone 'Asia/Manila')::date) order by c.work_date desc)
 from schedule_help.credits c join public.hris_users e on e.id=c.employee_id left join schedule_help.requests r on r.id=c.reserved_by where schedule_help.can_read(c.employee_id)),'[]')) into result;
 return result;
end $$;

create function schedule_help.remind() returns void language plpgsql security definer set search_path='' as $$
declare c schedule_help.credits;recipient uuid;today date:=(now() at time zone 'Asia/Manila')::date;begin
 for c in select * from schedule_help.credits where used_at is null and reserved_by is null and target_date<=today loop
 foreach recipient in array array[c.employee_id,schedule_help.manager(c.employee_id),schedule_help.hr(c.employee_id)] loop
 if recipient is not null then perform schedule_help.notify(recipient,c.source_id,'Schedule your replacement off','An earned replacement day still needs a date. The credit remains available.',today||':reminder:'||recipient);end if;
 end loop;end loop;
end $$;
revoke all on all functions in schema schedule_help from public,anon,authenticated;
revoke all on function private.payroll_schedule_draft(uuid,date),private.payroll_pre_comp_off_draft(uuid,date) from public,anon,authenticated;
revoke all on function public.submit_schedule_help(text,date,date,uuid,uuid,text,text,text,integer,uuid),public.review_schedule_help(uuid,integer,text,text,integer,text,boolean),public.get_schedule_help() from public,anon,authenticated;
grant execute on function public.submit_schedule_help(text,date,date,uuid,uuid,text,text,text,integer,uuid),public.review_schedule_help(uuid,integer,text,text,integer,text,boolean),public.get_schedule_help() to authenticated;
select cron.schedule('schedule-help-replacement-reminders','0 0 * * *','select schedule_help.remind()');
notify pgrst,'reload schema';
