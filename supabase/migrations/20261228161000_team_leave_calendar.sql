create function public.my_team_leave_calendar(p_month date)
returns table(request_id uuid, display_name text, starts date, ends date, is_offset boolean)
language sql stable security definer set search_path='' as $calendar$
with viewer as (select public.current_hris_user_id() as id)
select r.id, coalesce(nullif(trim(e.full_name),''),'Team member'), r.start_date, r.end_date,
       coalesce(t.name ilike '%offset%',false)
from viewer v
join public.hris_users e on v.id is not null and e.id<>v.id and lower(e.status)='active'
  and nullif(trim(e.reports_to),'') is not null
  and private.is_direct_reporting_manager(v.id,e.id)
join public.leave_requests r on r.employee_id=e.id
left join public.leave_types t on t.id=r.leave_type_id
where r.status='Approved'
  and r.start_date < date_trunc('month',p_month::timestamp)+interval '1 month'
  and r.end_date >= date_trunc('month',p_month::timestamp)::date
order by r.start_date,e.full_name,r.id
$calendar$;
revoke all on function public.my_team_leave_calendar(date) from public, anon;
grant execute on function public.my_team_leave_calendar(date) to authenticated;
