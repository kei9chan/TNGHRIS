-- Read punches for one already visible, inactive profile. Never change a
-- directory, account, pay, schedule or correction permission.
create function private.inactive_clock_history(p_employee uuid,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare last_day date; first_day date; separation date;
begin
 if auth.uid() is null or private.payroll_actor_id() is null
    or (private.attendance_admin() or public.has_active_role('Board of Director')) is not true
    or (public.has_active_role('HR Staff') or public.has_active_role('HR Manager')
      or public.has_active_role('Board of Director') or (public.has_active_role('Admin')
      and not public.has_active_role('IT'))) is not true
    or public.can_access_hris_user(p_employee) is not true then
   raise exception 'Scoped HR or executive attendance access required.' using errcode='42501';
 end if;
 select u.end_date into separation from public.hris_users u where u.id=p_employee
   and (lower(u.status)='inactive' or lower(u.employment_status) in ('separated','resigned','terminated'));
 if not found then raise exception 'Inactive employee not found.' using errcode='42501'; end if;
 if p_from is null and p_to is null then
   select coalesce(greatest(
     (select max(work_date) from public.attendance_clock_sessions where employee_id=p_employee),
     (select (max("timestamp") at time zone 'Asia/Manila')::date from public.time_events where employee_id=p_employee),
     (select max(date) from public.attendance_records where employee_id=p_employee),
     (select max(work_date) from private.payroll_actual_days where employee_id=p_employee)
   ),separation,(now() at time zone 'Asia/Manila')::date) into last_day;
   first_day:=last_day-30;
 else
   first_day:=p_from;last_day:=p_to;
   if first_day is null or last_day is null or last_day-first_day not between 0 and 91 then
     raise exception 'Choose a range of 1 to 92 days.' using errcode='22023';
   end if;
 end if;
 return (with punches as (
   -- Use adjusted sessions, retaining their actual work date for overnight shifts.
   select s.work_date d,(e->>'timestamp')::timestamptz stamp,e->>'type' kind,'HRIS' origin
   from public.attendance_clock_sessions s
   cross join lateral jsonb_array_elements(private.attendance_session_events(s.id)) e
   where s.employee_id=p_employee and s.work_date between first_day and last_day
   union all
   select (t."timestamp" at time zone 'Asia/Manila')::date,t."timestamp",t.type,coalesce(t.source,'Time log')
   from public.time_events t where t.employee_id=p_employee
     and t."timestamp">=first_day::timestamp at time zone 'Asia/Manila'
     and t."timestamp"<(last_day+1)::timestamp at time zone 'Asia/Manila'
     and not exists(select 1 from public.attendance_clock_events e where e.id=t.id)
 ), all_records as (
   select * from punches
   union all
   select r.date,t.stamp,t.kind,'Daily record' from public.attendance_records r
   cross join lateral (values(coalesce(r.first_in,r.clock_in),'CLOCK_IN'),
     (coalesce(r.last_out,r.clock_out),'CLOCK_OUT')) t(stamp,kind)
   where r.employee_id=p_employee and r.date between first_day and last_day and t.stamp is not null
     and not exists(select 1 from punches p where p.d=r.date)
   union all
   select a.work_date,(e->>'timestamp')::timestamptz,e->>'type','Payroll import'
   from private.payroll_actual_days a cross join lateral jsonb_array_elements(a.events) e
   where a.employee_id=p_employee and a.work_date between first_day and last_day
 )
 select jsonb_build_object('from',first_day,'to',last_day,'events',coalesce(jsonb_agg(
   jsonb_build_object('day',d,'stamp',stamp,'kind',kind,'source',origin) order by d desc,stamp,origin),'[]'))
 from all_records where stamp is not null);
end $$;
create function public.inactive_clock_history(p_employee uuid,p_from date default null,p_to date default null)
returns jsonb language sql stable security invoker set search_path='' begin atomic
 select private.inactive_clock_history(p_employee,p_from,p_to);
end;
revoke all on function private.inactive_clock_history(uuid,date,date),public.inactive_clock_history(uuid,date,date) from public,anon;
grant execute on function private.inactive_clock_history(uuid,date,date),public.inactive_clock_history(uuid,date,date) to authenticated;
notify pgrst,'reload schema';
