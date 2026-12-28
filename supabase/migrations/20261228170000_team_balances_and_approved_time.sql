create function public.direct_team_leave_balances()
returns table(person text,vacation numeric,sick numeric,offset_days numeric,synced date)
language sql stable security definer set search_path='' as $body$
with viewer as (select public.current_hris_user_id() id, (now() at time zone 'Asia/Manila')::date today)
select coalesce(nullif(trim(e.full_name),''),'Team member') as person,
 case when s.employee_id is not null then private.confirmed_leave_balance(e.id,'vacation',v.today) end vacation,
 case when s.employee_id is not null then private.confirmed_leave_balance(e.id,'sick',v.today) end sick,
 case when s.employee_id is not null then private.confirmed_leave_balance(e.id,'offset',v.today) end offset_days,
 s.through_date as synced
from viewer v join public.hris_users e on v.id is not null and v.id<>e.id and lower(e.status)='active'
 and nullif(trim(e.reports_to),'') is not null and private.is_direct_reporting_manager(v.id,e.id)
left join public.payroll_leave_sync s on s.employee_id=e.id
order by e.full_name,e.id
$body$;
revoke all on function public.direct_team_leave_balances() from public,anon;
grant execute on function public.direct_team_leave_balances() to authenticated;

create function public.builder_approved_time(p_scope text,p_week date)
returns jsonb language sql stable security definer set search_path='' as $body$
with allowed as materialized (
 select (p->>'id')::uuid id from jsonb_array_elements(public.get_schedule_builder_data(p_scope,p_week)->'people') p
), entries as (
 select l.employee_id employee,l.start_date first_day,l.end_date last_day,
 case when t.name ilike '%offset%' then 'Offset' else 'Leave' end kind,
 nullif(l.start_time,'') begins,nullif(l.end_time,'') finishes,l.duration_days days,null::numeric minutes
 from public.leave_requests l join allowed a on a.id=l.employee_id left join public.leave_types t on t.id=l.leave_type_id
 where l.status='Approved' and not coalesce(l.approver_configuration_required,false)
 and l.start_date<=p_week+6 and l.end_date>=p_week
 union all
 select o.employee_id,o.date,o.date,'OT',to_char(o.start_time,'HH24:MI'),to_char(o.end_time,'HH24:MI'),null,
 coalesce(o.final_approved_minutes,round(60*coalesce(o.approved_hours,o.hours)))
 from public.ot_requests o join allowed a on a.id=o.employee_id
 where o.status='Approved' and not coalesce(o.approver_configuration_required,false) and o.date between p_week and p_week+6
 union all
 select w.employee_id,w.date,coalesce(w.end_date,w.date),'WFH',null,null,null,null
 from public.wfh_requests w join allowed a on a.id=w.employee_id
 where w.status::text in ('Approved','WFH_FOR_TIMEKEEPING') and not coalesce(w.approver_configuration_required,false)
 and w.date<=p_week+6 and coalesce(w.end_date,w.date)>=p_week
 union all
 select b.employee_id,b.work_date,b.work_date,'Official business',to_char(b.starts_at at time zone 'Asia/Manila','HH24:MI'),
 to_char(b.ends_at at time zone 'Asia/Manila','HH24:MI'),null,null
 from public.official_business_requests b join allowed a on a.id=b.employee_id
 where b.status in ('Approved','Completed') and b.work_date between p_week and p_week+6
)
select coalesce(jsonb_agg(to_jsonb(e) order by e.employee,e.first_day,e.kind,e.begins),'[]'::jsonb) from entries e
$body$;
revoke all on function public.builder_approved_time(text,date) from public,anon;
grant execute on function public.builder_approved_time(text,date) to authenticated;

