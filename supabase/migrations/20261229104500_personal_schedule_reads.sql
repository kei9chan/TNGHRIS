-- Personal views never need a draft, pending changes, or another employee's schedule.
create function public.get_my_published_weeks(p_start date, p_count integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id();
begin
 if actor is null or private.payroll_actor_id() is null or not private.payroll_schedule_can_read(actor) then
  raise exception 'Active account required' using errcode='42501';
 end if;
 if p_start is null or extract(isodow from p_start)<>1 or p_count is null or p_count not between 1 and 9 then
  raise exception 'Select one to nine weeks starting on Monday';
 end if;
 return coalesce((
  select jsonb_agg(jsonb_build_object('employeeId',actor,'week',w.effective_from,
    'activeVersion',w.version,'before',w.snapshot) order by w.effective_from)
  from (
   select distinct on (p.effective_from) p.effective_from,p.version,p.snapshot
   from public.payroll_schedule_publications p
   where p.employee_id=actor and p.effective_from>=p_start and p.effective_from<p_start+7*p_count
    and (not p.approval_required or exists (
     select 1 from public.payroll_schedule_overrides o where o.publication_id=p.id and o.decision='approve'))
   order by p.effective_from,p.version desc
  ) w
 ),'[]'::jsonb);
end $$;
revoke all on function public.get_my_published_weeks(date,integer) from public,anon,authenticated;
grant execute on function public.get_my_published_weeks(date,integer) to authenticated;

-- Open the form without computing the supervisor/HR register, audit histories or team credits.
create function public.get_schedule_request_form()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id(); mgr uuid; today date:=(now() at time zone 'Asia/Manila')::date;
begin
 if actor is null or private.payroll_actor_id() is null then
  raise exception 'Active account required' using errcode='42501';
 end if;
 mgr:=schedule_help.manager(actor);
 return jsonb_build_object(
  'actor',actor,'today',today,'eligible',mgr is not null and schedule_help.hr(actor) is not null,
  'managerName',(select full_name from public.hris_users where id=mgr),
  'weeks',public.get_my_published_weeks(date_trunc('week',today)::date,9),
  'templates',coalesce((
   with presets as materialized (
    select t.* from public.shift_templates t join public.hris_users e on e.business_unit_id=t.business_unit_id
    where e.id=actor and t.schedule_kind='work'
   ), authors as materialized (
    select created_by from (select distinct created_by from presets) a
    where private.schedule_preset_visible(a.created_by)
   )
   select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'start',t.start_time,
     'end',t.end_time,'flexible',t.is_flexible,'minutes',t.paid_minutes) order by t.name)
   from presets t join authors a on a.created_by is not distinct from t.created_by
  ),'[]'::jsonb),
  'credits',coalesce((
   select jsonb_agg(jsonb_build_object('id',id,'employee_id',actor,'work_date',work_date,
     'state','Available') order by work_date)
   from schedule_help.credits where employee_id=actor and reserved_by is null and used_at is null
  ),'[]'::jsonb)
 );
end $$;
revoke all on function public.get_schedule_request_form() from public,anon,authenticated;
grant execute on function public.get_schedule_request_form() to authenticated;
