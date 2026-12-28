create table private.holiday_duty_plans(
 event_id uuid not null, event_revision int not null, manager uuid not null, unit_id uuid not null,
 required int not null check(required between 0 and 5000), selected uuid[] not null,
 revision int not null, saved_at timestamptz not null default now(),
 primary key(event_id,event_revision,manager,unit_id)
);
alter table private.holiday_duty_plans enable row level security;
revoke all on private.holiday_duty_plans from public,anon,authenticated;

create function private.holiday_duty_people(p_manager uuid,p_unit uuid,p_day date)
returns table(employee uuid,person text,detail text,ready boolean)
language sql stable security definer set search_path='' as $$
 select h.id,h.full_name,
 case when f.blocked then 'Unavailable'
      when f.partial_day then 'Partial leave · review hours'
      when w.label is null then 'Needs published shift'
      else w.label end,
 not f.blocked and not f.partial_day and w.label is not null
 from public.hris_users h
 join public.hris_users m on m.id=p_manager
 cross join lateral (
   select exists(select 1 from public.leave_requests l where l.employee_id=h.id and l.status='Approved' and p_day between l.start_date and l.end_date and coalesce(l.duration_days,1)<>0.5 and nullif(l.start_time,'') is null and nullif(l.end_time,'') is null)
   or coalesce((select s.tag::text in ('absence','suspended','rest') from public.schedule_day_statuses s where s.employee_id=h.id and s.work_date=p_day order by revision desc limit 1),false) blocked,
   exists(select 1 from public.leave_requests l where l.employee_id=h.id and l.status='Approved' and p_day between l.start_date and l.end_date and (l.duration_days=0.5 or nullif(l.start_time,'') is not null or nullif(l.end_time,'') is not null)) partial_day
 ) f
 left join lateral (
   select string_agg(coalesce(nullif(x->>'name',''),'Shift')||case when (x->>'flexible')='true' then ' · flexible' else ' · '||left(x->>'start',5)||'–'||left(x->>'end',5) end,', ') label
   from (select p.snapshot from public.payroll_schedule_publications p where p.employee_id=h.id and p.effective_from=date_trunc('week',p_day::timestamp)::date
    and (not p.approval_required or exists(select from public.payroll_schedule_overrides o where o.publication_id=p.id and o.decision='approve')) order by p.version desc limit 1) z
   cross join lateral jsonb_array_elements(z.snapshot) x where x->>'date'=p_day::text and x->>'kind'='work'
   and coalesce(x->>'name','') !~* '^(holidays?|holiday off|rest day|suspended|absence)$'
 ) w on true
 where h.business_unit_id=p_unit and h.id<>m.id and lower(h.status)='active'
 and h.reports_to in (m.id::text,m.auth_user_id::text)
 and (h.date_hired is null or h.date_hired<=p_day) and (h.end_date is null or h.end_date>=p_day)
$$;
revoke all on function private.holiday_duty_people(uuid,uuid,date) from public,anon,authenticated;

create function public.holiday_builder_week(p_scope text,p_week date,p_save jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id(); allowed jsonb; e record; plan private.holiday_duty_plans; people jsonb; picked uuid[]; result jsonb:='[]'; saved boolean:=false;
begin
 if actor is null then raise exception 'Active account required';end if;
 allowed:=public.get_schedule_builder_data(p_scope,p_week)->'people';
 for e in select n.*,b.id unit,b.name branch from private.staff_calendar_events n join public.business_units b on cardinality(n.units)=0 or b.id=any(n.units)
 where n.state='Published' and n.holiday_date between p_week and p_week+6
 and exists(select from jsonb_array_elements(allowed) u where u->>'business_unit_id'=b.id::text)
 order by n.holiday_date,b.name for share of n loop
  select coalesce(jsonb_agg(to_jsonb(t) order by person),'[]') into people from private.holiday_duty_people(actor,e.unit,e.holiday_date) t
   where exists(select from jsonb_array_elements(allowed) u where u->>'id'=t.employee::text and u->>'can_edit'='true');
  select * into plan from private.holiday_duty_plans where event_id=e.id and event_revision=e.revision and manager=actor and unit_id=e.unit;
  if p_save->>'event'=e.id::text and p_save->>'unit'=e.unit::text and (p_save->>'version')::int=e.revision then
   if jsonb_array_length(people)=0 or e.holiday_date<(now() at time zone 'Asia/Manila')::date or jsonb_typeof(p_save->'selected') is distinct from 'array' then raise exception 'This plan is not editable.'; end if;
   picked:=array(select distinct v::uuid from jsonb_array_elements_text(p_save->'selected') v);
   if cardinality(picked)<>(select count(*) from jsonb_array_elements(people) x where (x->>'employee')::uuid=any(picked) and x->>'detail'<>'Unavailable') then raise exception 'Check staff eligibility again.'; end if;
   if (p_save->>'revision')::int is distinct from coalesce(plan.revision,0) then raise exception 'Plan changed. Reload and review.';end if;
   if plan.revision is null then
    insert into private.holiday_duty_plans values(e.id,e.revision,actor,e.unit,(p_save->>'required')::int,picked,1,now()) returning * into plan;
   else
    update private.holiday_duty_plans set selected=picked,required=(p_save->>'required')::int,revision=revision+1,saved_at=now()
     where event_id=e.id and event_revision=e.revision and manager=actor and unit_id=e.unit and revision=plan.revision returning * into plan;
    if not found then raise exception 'Plan changed. Reload and review.';end if;
   end if;
   saved:=true;
  end if;
  result:=result||jsonb_build_array(jsonb_build_object('event',e.id,'unit',e.unit,'branch',e.branch,'version',e.revision,'date',e.holiday_date,'title',e.title,'people',people,'revision',coalesce(plan.revision,0),'required',plan.required,'selected',coalesce(plan.selected,'{}'::uuid[])));
 end loop;
 if p_save is not null and not saved then raise exception 'Holiday changed or outside scope. Reload.';end if;
 return result;
end $$;
revoke all on function public.holiday_builder_week(text,date,jsonb) from public,anon;
grant execute on function public.holiday_builder_week(text,date,jsonb) to authenticated;
create function private.remind_holiday_duty() returns void
language plpgsql security definer set search_path='' as $$
declare today date:=(now() at time zone 'Asia/Manila')::date; item record; gap text; message_text text; dedupe text;
begin
 for item in
 with teams as (
  select distinct n.id,n.revision,n.holiday_date,n.title,m.id manager,m.full_name manager_name,b.name branch,b.id unit
  from private.staff_calendar_events n join public.business_units b on cardinality(n.units)=0 or b.id=any(n.units)
  join public.hris_users h on h.business_unit_id=b.id and lower(h.status)='active'
  join public.hris_users m on h.reports_to in(m.id::text,m.auth_user_id::text) and h.id<>m.id and lower(m.status)='active' and m.auth_user_id is not null
  where n.state='Published' and n.holiday_date-today in(14,7,2,1)
 )
 select t.*,p.required,s.ready from teams t left join private.holiday_duty_plans p on p.event_id=t.id and p.event_revision=t.revision and p.manager=t.manager and p.unit_id=t.unit
 cross join lateral(select count(*) filter(where d.ready and d.employee=any(p.selected)) ready,count(*) total from private.holiday_duty_people(t.manager,t.unit,t.holiday_date) d) s
 where s.total>0 and (p.required is null or p.required>s.ready)
 loop
 gap:=case when item.required is null then 'Set the required headcount and choose duty staff.' else item.ready||' of '||item.required||' have a published working shift. Review coverage.' end;
 message_text:=item.branch||' · '||item.title||' · '||item.holiday_date||'. '||gap;
 dedupe:='holiday-duty:'||item.id||':'||item.revision||':'||item.manager||':'||item.unit||':'||today;
 insert into public.notifications(user_id,type,title,message,link,is_read,dedupe_key)
 values(item.manager::text,'HOLIDAY_DUTY','Holiday staffing review',message_text,'/payroll/timekeeping?week='||item.holiday_date,false,dedupe)
 on conflict(user_id,dedupe_key) do nothing;
 if item.holiday_date=today+1 then
  insert into public.notifications(user_id,type,title,message,link,is_read,dedupe_key)
  select distinct h.id::text,'HOLIDAY_DUTY','Holiday coverage needs review tomorrow',coalesce(item.manager_name,'Manager')||' · '||message_text,
   '/payroll/timekeeping?week='||item.holiday_date,false,dedupe
  from public.hris_users h join public.user_roles u on u.user_id=h.id and u.is_active join public.roles r on r.id=u.role_id and r.is_active
  where lower(h.status)='active' and h.auth_user_id is not null and h.id<>item.manager
  and (u.role_id='Board of Director' or (u.role_id='GeneralManager' and h.business_unit_id=item.unit))
  on conflict(user_id,dedupe_key) do nothing;
 end if;
 end loop;
end $$;
revoke all on function private.remind_holiday_duty() from public,anon,authenticated;
select cron.schedule('staff-holiday-duty-reminders','0 0 * * *','select private.remind_holiday_duty()');
