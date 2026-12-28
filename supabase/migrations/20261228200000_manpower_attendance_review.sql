create function public.manpower_attendance_review(p_from date,p_to date,p_unit uuid,p_dept uuid)
returns jsonb language plpgsql stable security definer set search_path='' set row_security=on as $$
declare
  actor_id uuid := public.current_hris_user_id();
  actor_scope jsonb;
  scope_type text;
  actor_bu uuid;
  result jsonb;
begin
  if actor_id is null or public.has_feature_permission('Manpower','view') is not true then
    raise exception 'You do not have permission to view manpower costs.' using errcode = '42501';
  end if;
  if (
    public.has_active_role('Board of Director')
    or public.has_active_role('GeneralManager')
    or public.has_active_role('Operations Director')
    or public.has_active_role('HR Manager')
    or public.has_active_role('HR Staff')
    or public.has_active_role('Business Unit Manager')
    or public.has_active_role('Manager')
  ) is not true then
    raise exception 'This dashboard is limited to authorized HR and management roles.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception 'Choose a valid date range of 93 days or less.' using errcode = '22023';
  end if;

  actor_scope := public.current_data_scope();
  scope_type := actor_scope->>'type';
  select business_unit_id into actor_bu from public.hris_users where id = actor_id;

 if p_unit is null then raise exception 'Choose a business unit'; end if;
 with actor as (select * from public.hris_users where id=actor_id),
 allowed as (
 select a.* from actor a where scope_type in ('GLOBAL','DIRECT_REPORTS','DEPARTMENT')
 or (scope_type='HOME_ONLY' and p_unit=actor_bu)
 or (scope_type='SPECIFIC' and (actor_scope->'allowedBuIds') ? p_unit::text)
 ), versions as (
 select distinct on (p.employee_id,p.effective_from) p.employee_id,p.business_unit_id,p.snapshot
 from public.payroll_schedule_publications p
 where p.effective_from between p_from-6 and p_to
 and (not p.approval_required or exists(select from public.payroll_schedule_overrides o where o.publication_id=p.id and o.decision='approve'))
 order by p.employee_id,p.effective_from,p.version desc
 ), shifts as (
 select distinct e.id emp,(x->>'date')::date d
 from versions v join public.hris_users e on e.id=v.employee_id
 cross join allowed a cross join lateral jsonb_array_elements(v.snapshot) x
 where v.business_unit_id=p_unit and e.business_unit_id=p_unit
 and (p_dept is null or e.department_id=p_dept)
 and (scope_type<>'DEPARTMENT' or e.department_id=a.department_id)
 and (scope_type<>'DIRECT_REPORTS' or e.id=a.id or e.reports_to in (a.id::text,a.auth_user_id::text,a.employee_id::text))
 and x->>'kind'='work' and coalesce(x->>'name','') !~* '^(holidays?|holiday off|rest day|suspended|absence)$'
 and (x->>'date')::date between p_from and p_to
 ), clocks as (
 select distinct employee_id emp,(occurred_at at time zone 'Asia/Manila')::date d
 from public.attendance_clock_events where action='CLOCK_IN'
 and occurred_at>=p_from::timestamp at time zone 'Asia/Manila'
 and occurred_at<(p_to+1)::timestamp at time zone 'Asia/Manila'
 ), roster as (
 select s.d,count(*) planned,count(c.emp) reported,
 count(*) filter(where c.emp is null and
 (exists(select from public.leave_requests l where l.employee_id=s.emp and l.status='Approved' and s.d between l.start_date and l.end_date and coalesce(l.duration_days,1)>=1 and nullif(l.start_time,'') is null and nullif(l.end_time,'') is null)
 or exists(select from public.schedule_day_statuses t where t.employee_id=s.emp and t.work_date=s.d and t.tag::text in ('rest','suspended','company_holiday')))) excused
 from shifts s left join clocks c using(emp,d) group by s.d
 ), requests as (
 select m.*,a.department_id viewer_dept from public.manpower_requests m cross join allowed a
 where m.business_unit_id=p_unit and m.status='Approved'
 and (scope_type<>'DIRECT_REPORTS' or m.requester_id=a.id)
 ), lines as (
 select m.id,(j->>'date')::date d,coalesce(nullif(i->>'departmentId',''),m.department_id::text) dept,m.viewer_dept,
 coalesce(nullif(i->>'onCallNeeded','')::numeric,nullif(i->>'requestedCount','')::numeric,0) slots,
 nullif(i->>'totalItemCost','')::numeric cost
 from requests m cross join lateral jsonb_array_elements(case when jsonb_typeof(m.coverage_days::jsonb)='array' and m.coverage_days::jsonb<>'[]'::jsonb then m.coverage_days::jsonb
 else jsonb_build_array(jsonb_build_object('date',m.date_needed,'items',m.items)) end) j
 cross join lateral jsonb_array_elements(case when jsonb_typeof(j->'items')='array' then j->'items' else '[]' end) i
 where coalesce(j->>'coverageRequired','true')<>'false' and (j->>'date')::date between p_from and p_to
 ), calls as (
 select d,sum(slots) slots,sum(cost) committed,count(*) filter(where cost is null) missing
 from lines where slots>0 and (p_dept is null or dept=p_dept::text)
 and (scope_type<>'DEPARTMENT' or dept=viewer_dept::text) group by d
 ), actual as (
 select r.work_date d,count(*) verified,sum(r.actual_cost) spend,count(*) filter(where r.actual_cost is null) unknown
 from public.on_call_replacements r join requests m on r.request_id=m.id
 where r.status='Verified Actual' and r.work_date between p_from and p_to
 and (p_dept is null or m.department_id=p_dept)
 and (scope_type<>'DEPARTMENT' or m.department_id=m.viewer_dept)
 and ((scope_type<>'DEPARTMENT' and p_dept is null) or not exists(select from lines l where l.id=m.id and l.d=r.work_date and l.dept is distinct from m.department_id::text))
 group by r.work_date
 ), days as (select p_from+n d from generate_series(0,p_to-p_from) n where exists(select from allowed))
 select coalesce(jsonb_agg(jsonb_build_object('date',d,'planned',coalesce(planned,0),'reported',coalesce(reported,0),'excused',coalesce(excused,0),
 'slots',coalesce(slots,0),'commitment',case when missing>0 then null else coalesce(committed,0) end,
 'verified',coalesce(verified,0),'spend',case when unknown>0 then null else spend end,
 'period',case when d<(now() at time zone 'Asia/Manila')::date then 'past' when d=(now() at time zone 'Asia/Manila')::date then 'today' else 'future' end) order by d),'[]'::jsonb) into result
 from days left join roster using(d) left join calls using(d) left join actual using(d);
 return result;
end $$;
revoke all on function public.manpower_attendance_review(date,date,uuid,uuid) from public,anon;
grant execute on function public.manpower_attendance_review(date,date,uuid,uuid) to authenticated;