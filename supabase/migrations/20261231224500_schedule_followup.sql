-- The submission and publication states have different owners. Keep draft
-- counts for the progress bar, and expose the next step for each authorized row.
do $patch$
declare def text;
begin
 def:=pg_get_functiondef('schedule_compliance.snapshot(uuid,date)'::regprocedure);
 if position('case when source_hash=md5(draft::text)' in def)=0 then raise exception 'Review publication state handling';end if;
 def:=replace(def,$old$'publication',coalesce(($old$,$new$
      'selfSubmit',schedule_compliance.bod_manager(e.id)=p_manager,
      'submission',(select s.status from schedule_compliance.submissions s
        where s.employee_id=e.id and s.week=p_week and s.manager_id=p_manager),
      'frozen',exists(select 1 from public.payroll_schedule_freezes f
        where f.employee_id=e.id and f.date_from<=p_week+6 and f.date_to>=p_week),
      'publication',coalesce(($new$);
 def:=replace(def,'case when source_hash=md5(draft::text)', $new$case
        when approval_required and not exists(select 1 from public.payroll_schedule_overrides o
          where o.publication_id=payroll_schedule_publications.id and o.decision='approve') then
          case when exists(select 1 from public.payroll_schedule_overrides o
            where o.publication_id=payroll_schedule_publications.id) then 'Draft changes' else 'Awaiting HR review' end
        when source_hash=md5(draft::text)$new$);
 if position('selfSubmit' in def)=0 then raise exception 'Review snapshot layout';end if;
 execute def;
end $patch$;

-- Check the immediately preceding week even if a task was never opened or
-- counted as complete when drafts were saved. Keep older records available.
create or replace function public.get_schedule_compliance(p_week date default null,p_manager uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id();
 monday date:=date_trunc('week',statement_timestamp() at time zone 'Asia/Manila')::date;
 w date:=coalesce(p_week,monday+7);m uuid:=coalesce(p_manager,actor);result jsonb;
begin
 if actor is null or not exists(select 1 from public.hris_users where id=actor and lower(status::text)='active') then
  raise exception 'Active account required' using errcode='42501';end if;
 if m<>actor and not schedule_compliance.hr() then raise exception 'HR access required' using errcode='42501';end if;
 result:=schedule_compliance.refresh_task(m,w);
 return result||jsonb_build_object('hr',schedule_compliance.hr(),'overdueTasks',(
  with weeks as (
   select week from schedule_compliance.tasks where manager_id=m and week<w and deadline<now() and completed_at is null
   union select w-7 where w-7<=monday and w>=monday
   union select monday-7 where w>monday
  ), checks as materialized (select week,schedule_compliance.snapshot(m,week) task from weeks)
  select coalesce(jsonb_agg(task order by week desc),'[]') from checks
   where (task->>'remaining')::int>0 or (week>=monday-7 and exists(
    select 1 from jsonb_array_elements(task->'employees') e where not (e->>'exempt')::boolean and e->>'publication'<>'Published'))
 ));
end $$;
revoke all on function public.get_schedule_compliance(date,uuid) from public,anon;
grant execute on function public.get_schedule_compliance(date,uuid) to authenticated;

-- Only the assigned employee can submit a still-open week. A pending
-- submission passes responsibility to the approver immediately.
create function schedule_compliance.needs_submission(emp uuid,mgr uuid,w date)
returns boolean language sql stable security definer set search_path='' as $$
 select mgr is not null and schedule_compliance.bod_manager(emp)=mgr and exists(
  select 1 from jsonb_array_elements(schedule_compliance.snapshot(mgr,w)->'employees') x
  where x->>'id'=emp::text and not (x->>'exempt')::boolean and not (x->>'frozen')::boolean
    and coalesce(x->>'submission','') not in ('Approved','Pending')
    and x->>'publication' not in ('Published','Awaiting HR review'))
$$;

-- Enforce oldest pending submission first for the same employee. Also
-- catch a missing earlier week while that employee can still submit it.
create function schedule_compliance.earlier_review(emp uuid,mgr uuid,w date)
returns date language sql stable security definer set search_path='' as $$
 with current_week as (select date_trunc('week',now() at time zone 'Asia/Manila')::date monday)
 select min(week) from (
  select s.week from schedule_compliance.submissions s
  where s.employee_id=emp and s.manager_id=mgr and s.week<w and s.status='Pending'
  and not exists(select 1 from public.payroll_schedule_freezes f where f.employee_id=emp and f.date_from<=s.week+6 and f.date_to>=s.week)
  and exists(select 1 from jsonb_array_elements(schedule_compliance.snapshot(mgr,s.week)->'employees') e
    where e->>'id'=emp::text and not (e->>'exempt')::boolean)
  union all
  select monday from current_week where w>monday and schedule_compliance.needs_submission(emp,mgr,monday)
 ) earlier
$$;
revoke all on function schedule_compliance.earlier_review(uuid,uuid,date),schedule_compliance.needs_submission(uuid,uuid,date) from public,anon,authenticated;
do $patch$
declare def text;
begin
 def:=pg_get_functiondef('public.review_bod_schedule_submission(uuid,integer,boolean,text)'::regprocedure);
 def:=replace(def,'if p_approve then', $new$if p_approve then
   if schedule_compliance.earlier_review(r.employee_id,actor,r.week) is not null then
    raise exception 'Resolve this employee’s earlier schedule first. Other employees can still be approved.';
   end if;$new$);
 if position('earlier_review' in def)=0 then raise exception 'Review approval procedure';end if;
 execute def;
 def:=pg_get_functiondef('public.get_bod_schedule_workflow(date)'::regprocedure);
 def:=replace(def,$old$'employeeName',h.full_name$old$,$new$'earlierWeek',schedule_compliance.earlier_review(h.id,actor,s.week),'employeeName',h.full_name$new$);
 def:=replace(def,$old$'needsResubmission',$old$,$new$'openWeeks',(select coalesce(jsonb_agg(wk order by wk),'[]')
   from (select date_trunc('week',now() at time zone 'Asia/Manila')::date+offset_days wk from (values(0),(7)) z(offset_days)) weeks
   where m is not null and schedule_compliance.needs_submission(actor,m,wk)), 'needsResubmission',$new$);
 if position('openWeeks' in def)=0 then raise exception 'Review self schedule prompt';end if;
 def:=replace(def,'order by s.submitted_at','order by s.week,s.submitted_at');
 if position('earlier_review' in def)=0 then raise exception 'Review dashboard procedure';end if;
 execute def;
end $patch$;

-- Produce a single list of actions for a recipient. No employee names or
-- identifiers enter the message. Historical corrections remain with the manager/HR.
create function schedule_compliance.daily_actions(recipient uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare monday date:=date_trunc('week',statement_timestamp() at time zone 'Asia/Manila')::date;
 mgr uuid:=schedule_compliance.bod_manager(recipient);
 is_manager boolean;is_hr boolean;w date;t jsonb;items jsonb:='[]';n int;
begin
 if private.workflow_user_has_role(recipient,'Board of Director') or not exists(
  select 1 from public.hris_users h where h.id=recipient and lower(h.status)='active' and not coalesce(h.is_duplicate,false)
 ) then return items;end if;
 select exists(select 1 from public.hris_users h where h.reports_to=recipient::text and lower(h.status)='active' and h.id<>recipient) into is_manager;
 is_hr:=private.workflow_user_has_role(recipient,'HR Manager') or private.workflow_user_has_role(recipient,'HR Staff');
 foreach w in array array[monday,monday+7] loop
  if mgr is not null and schedule_compliance.needs_submission(recipient,mgr,w) then
   items:=items||jsonb_build_array(jsonb_build_object('kind','submit','week',w));
  end if;
 end loop;
 if is_manager then
  foreach w in array array[monday-7,monday,monday+7] loop
   t:=schedule_compliance.snapshot(recipient,w);
   select count(*) into n from jsonb_array_elements(t->'employees') x
   where not (x->>'exempt')::boolean and not (x->>'frozen')::boolean
   and x->>'publication' not in ('Published','Awaiting HR review')
   and (not coalesce((x->>'selfSubmit')::boolean,false) or w<monday)
   and coalesce(x->>'submission','')<>'Pending';
   if n>0 then items:=items||jsonb_build_array(jsonb_build_object('kind','team','week',w));end if;
  end loop;
 end if;
 if is_hr and exists(select 1 from schedule_compliance.tasks s where s.week between monday-7 and monday+7
  and s.deadline<statement_timestamp() and s.completed_at is null and exists(
    select 1 from public.hris_users h where h.id=s.manager_id and lower(h.status)='active')) then
  items:=items||jsonb_build_array(jsonb_build_object('kind','hr','week',monday));
 end if;
 return items;
end $$;
revoke all on function schedule_compliance.daily_actions(uuid) from public,anon,authenticated;

-- Keep explicit HR follow-ups on their existing worker. Never drain the old
-- per-week automation backlog or pick up the new digest with that worker.
do $patch$
declare def text;
begin
 def:=pg_get_functiondef('public.claim_schedule_compliance_email()'::regprocedure);
 def:=replace(def,'where status in(', $new$where event='HR follow-up' and created_at>now()-interval '36 hours' and status in($new$);
 if position('HR follow-up' in def)=0 then raise exception 'Review manual email worker';end if;
 execute def;
end $patch$;

create or replace function public.queue_schedule_compliance_reminders()
returns integer language plpgsql security definer set search_path='' as $$
declare today date:=(statement_timestamp() at time zone 'Asia/Manila')::date;
 monday date:=date_trunc('week',today)::date;m record;w date;n int;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('schedule-compliance-daily',0)) then return 0;end if;
 for m in select id from public.hris_users h where lower(h.status)='active' and exists(
  select 1 from public.hris_users e where e.reports_to=h.id::text and lower(e.status)='active' and e.id<>h.id)
 loop
  foreach w in array array[monday-7,monday,monday+7,monday+14] loop
   perform schedule_compliance.refresh_task(m.id,w);
  end loop;
 end loop;
 insert into schedule_compliance.deliveries(event_key,manager_id,week,recipient_id,event)
 select 'digest:'||today||':'||h.id,h.id,monday,h.id,'Daily schedule'
 from public.hris_users h where lower(h.status)='active' and not coalesce(h.is_duplicate,false)
 and not private.workflow_user_has_role(h.id,'Board of Director') and (
   schedule_compliance.bod_manager(h.id) is not null
   or private.workflow_user_has_role(h.id,'HR Manager') or private.workflow_user_has_role(h.id,'HR Staff')
   or exists(select 1 from public.hris_users e where e.reports_to=h.id::text and lower(e.status)='active' and e.id<>h.id))
 on conflict(event_key) do nothing;
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function public.queue_schedule_compliance_reminders() from public,anon,authenticated;
grant execute on function public.queue_schedule_compliance_reminders() to service_role;

-- One-time, short-lived delivery tickets. Only the worker may redeem a
-- ticket, and no addresses or employee identifiers travel in the HTTP request.
create function schedule_compliance.dispatch_daily()
returns void language plpgsql security definer set search_path='' as $$
declare d record;ticket uuid;today date:=(statement_timestamp() at time zone 'Asia/Manila')::date;
begin
 for d in select id from schedule_compliance.deliveries
  where event='Daily schedule' and event_key like 'digest:'||today||':%'
    and status in ('pending','failed','sending') and attempts<5
    and (lease_until is null or lease_until<now()) order by created_at,id
  for update skip locked limit 2
 loop
  ticket:=gen_random_uuid();
  update schedule_compliance.deliveries set status='sending',lease=ticket,lease_until=now()+interval '4 minutes',
    attempts=attempts+1,first_attempt=coalesce(first_attempt,now()),updated_at=clock_timestamp()
    where id=d.id and status in ('pending','failed','sending');
  perform net.http_post(url:='https://kpogfmwsxwikfilxhcqh.supabase.co/functions/v1/schedule-daily',
    headers:='{"Content-Type":"application/json"}'::jsonb,body:=jsonb_build_object('ticket',ticket),timeout_milliseconds:=40000);
 end loop;
end $$;

create function public.redeem_schedule_digest(p_ticket uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d schedule_compliance.deliveries;addr text;items jsonb;signature text;token uuid:=gen_random_uuid();
 today date:=(statement_timestamp() at time zone 'Asia/Manila')::date;
begin
 select * into d from schedule_compliance.deliveries where event='Daily schedule' and status='sending'
  and lease=p_ticket and lease_until>now() and event_key like 'digest:'||today||':%' for update;
 if not found then return null;end if;
 select lower(trim(email)) into addr from public.hris_users where id=d.recipient_id and lower(status)='active';
 items:=schedule_compliance.daily_actions(d.recipient_id);
 signature:=md5(addr||items::text);
 if items='[]' or addr is null or addr!~'^[^[:space:]@,;]+@[^[:space:]@,;]+[.][^[:space:]@,;]+$'
    or exists(select 1 from public.hris_users h where h.id<>d.recipient_id and lower(h.status)='active' and lower(trim(h.email))=addr)
    or (d.payload is not null and d.payload->>'signature' is distinct from signature) then
  update schedule_compliance.deliveries set status='skipped',lease=null,lease_until=null,
    error=case when items='[]' then 'No action required' else 'Recipient or actions changed or unavailable' end,updated_at=clock_timestamp() where id=d.id;
  return null;
 end if;
 update schedule_compliance.deliveries set lease=token,payload=jsonb_build_object('signature',signature),
  lease_until=now()+interval '4 minutes',updated_at=clock_timestamp() where id=d.id;
 return jsonb_build_object('id',d.id,'token',token,'email',addr,'actions',items);
end $$;
revoke all on function schedule_compliance.dispatch_daily(),public.redeem_schedule_digest(uuid) from public,anon,authenticated;
grant execute on function public.redeem_schedule_digest(uuid) to service_role;

-- Both the application clock and database scheduler may open the same day.
-- A unique daily recipient key absorbs retries. Keep old rows for audit only.
select cron.schedule('schedule-daily-open','0 0 * * *','select public.queue_schedule_compliance_reminders()');
select cron.schedule('schedule-daily-send','* 0-1 * * *','select schedule_compliance.dispatch_daily()');

-- A holiday only has a staffing shortage after a manager sets a target.
do $patch$
declare def text;
begin
 def:=pg_get_functiondef('private.remind_holiday_duty()'::regprocedure);
 if position('p.required is null or p.required>s.ready' in def)=0 then raise exception 'Review holiday reminders';end if;
 execute replace(def,'p.required is null or p.required>s.ready','p.required is not null and p.required>s.ready');
end $patch$;
