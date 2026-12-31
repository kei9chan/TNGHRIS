-- Separate from builder data: a wider read must never feed bulk edit or publish.
create function public.get_unit_published_schedule(p_start date, p_unit uuid default null, p_employee uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 actor uuid := public.current_hris_user_id();
 home uuid;
 permitted uuid[];
 selected uuid;
 last_date date;
begin
 if actor is null or auth.uid() is null or private.payroll_actor_id() is null then
  raise exception 'Active account required' using errcode='42501';
 end if;
 select h.business_unit_id, case when ur.scope_type='SPECIFIC' then ur.allowed_business_unit_ids
   else array[h.business_unit_id] end into home,permitted
 from public.hris_users h join public.user_roles ur on ur.user_id=h.id and ur.is_active
 join public.roles r on r.id=ur.role_id and r.is_active
 where h.id=actor and h.auth_user_id=auth.uid() and lower(h.status)='active' and not coalesce(h.is_duplicate,false)
 and ur.role_id='Business Unit Manager';
 selected := coalesce(p_unit,case when home=any(permitted) then home else permitted[1] end);
 if selected is null or not coalesce(selected=any(permitted),false) then
  raise exception 'Unit schedules unavailable' using errcode='42501';
 end if;
 if p_start is null or not isfinite(p_start) or
    (p_employee is null and extract(isodow from p_start)<>1) or
    (p_employee is not null and extract(day from p_start)<>1) then
  raise exception 'Choose a Monday or the first day of a month' using errcode='22023';
 end if;
 last_date := case when p_employee is null then p_start+6 else (p_start+interval '1 month')::date-1 end;

 return (
 with roster as materialized (
  select h.id,h.full_name,h.department,h.position,
    greatest(p_start,h.date_hired)::date lo,least(last_date,h.end_date)::date hi,
    h.id<>actor and nullif(trim(h.reports_to),'') is not null and private.is_direct_reporting_manager(actor,h.id) direct,
    private.schedule_team_can_manage(h.id) and private.payroll_schedule_can_edit(h.id) editable
  from public.hris_users h where h.business_unit_id=selected and lower(h.status)='active'
    and not coalesce(h.is_duplicate,false) and (p_employee is null or h.id=p_employee)
    and (h.date_hired is null or h.date_hired<=last_date) and (h.end_date is null or h.end_date>=p_start)
 ), published as (
  select distinct on (p.employee_id,p.effective_from) p.employee_id,p.snapshot,p.effective_from,p.effective_to
  from public.payroll_schedule_publications p join roster h on h.id=p.employee_id
  where p.business_unit_id=selected and p.effective_from<=h.hi and p.effective_to>=h.lo
   and (not p.approval_required or exists (
    select 1 from public.payroll_schedule_overrides o where o.publication_id=p.id and o.decision='approve'))
  order by p.employee_id,p.effective_from,p.version desc
 ), shifts as (
  select h.id,jsonb_agg(jsonb_build_object(
   'date',x->>'date','kind',x->>'kind','area',a.name,
   'compensatory',nullif(x->>'compensatoryRequest','') is not null,
   'start',left(x->>'start',5),'end',left(x->>'end',5),'endDayOffset',x->'endDayOffset',
   'flexible',x->'flexible','paidMinutes',x->'paidMinutes'
  ) order by x->>'date',x->>'start') entries
  from published p join roster h on h.id=p.employee_id
  cross join lateral jsonb_array_elements(p.snapshot) x
  left join public.service_areas a on a.id::text=x->>'areaId' and a.business_unit_id=selected
  where (x->>'date')::date between greatest(h.lo,p.effective_from) and least(h.hi,p.effective_to)
   and coalesce(x->>'employeeId',h.id::text)=h.id::text
   and coalesce(x->>'businessUnitId',selected::text)=selected::text
   and x->>'kind' in ('work','rest','no_schedule')
  group by h.id
 ), availability as (
  select h.id,greatest(h.lo,l.start_date) first_day,least(h.hi,l.end_date) last_day,
    case when l.duration_days=0.5 then 'Half-day leave' else 'Leave' end label,
    left(nullif(l.start_time,''),5) begins,left(nullif(l.end_time,''),5) ends
  from roster h join public.leave_requests l on l.employee_id=h.id and l.business_unit_id=selected
  where l.status='Approved' and not coalesce(l.approver_configuration_required,false)
    and l.start_date<=h.hi and l.end_date>=h.lo
  union all
  select h.id,greatest(h.lo,w.date),least(h.hi,coalesce(w.end_date,w.date)),'WFH',null,null
  from roster h join public.wfh_requests w on w.employee_id=h.id and w.business_unit_id=selected
  where w.status::text in ('Approved','WFH_FOR_TIMEKEEPING') and not coalesce(w.approver_configuration_required,false)
    and w.date<=h.hi and coalesce(w.end_date,w.date)>=h.lo
  union all
  select h.id,b.work_date,b.work_date,'Official business',
    to_char(b.starts_at at time zone 'Asia/Manila','HH24:MI'),to_char(b.ends_at at time zone 'Asia/Manila','HH24:MI')
  from roster h join public.official_business_requests b on b.employee_id=h.id and b.business_unit_id=selected
  where b.status in ('Approved','Completed') and b.work_date between h.lo and h.hi
  union all
  select h.id,o.date,o.date,'OT',to_char(o.start_time,'HH24:MI'),to_char(o.end_time,'HH24:MI')
  from roster h join public.ot_requests o on o.employee_id=h.id and o.business_unit_id=selected
  where o.status='Approved' and not coalesce(o.approver_configuration_required,false) and o.date between h.lo and h.hi
 ), events as (
  select id,jsonb_agg(jsonb_build_object('from',first_day,'to',last_day,'label',label,'start',begins,'end',ends)
    order by first_day,label,begins) items from availability group by id
 )
 select jsonb_build_object('viewer',actor,'unit',selected,
   'units',(select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name)
     from public.business_units b where b.id=any(permitted)),
   'people',coalesce(jsonb_agg(jsonb_build_object(
    'id',h.id,'name',h.full_name,'department',h.department,'position',h.position,
    'direct',h.direct,'canEdit',h.editable,'entries',coalesce(s.entries,'[]'),'events',coalesce(e.items,'[]')
   ) order by h.full_name,h.id),'[]'))
 from roster h left join shifts s using(id) left join events e using(id)
 );
end $$;
revoke all on function public.get_unit_published_schedule(date,uuid,uuid) from public,anon,authenticated;
grant execute on function public.get_unit_published_schedule(date,uuid,uuid) to authenticated;
