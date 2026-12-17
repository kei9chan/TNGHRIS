-- One signed-in entry point. Staff see only their own assignments and the
-- outstanding reminders escalated to them. Managers get the team view.
create function deliverables.api(p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare who uuid:=public.current_hris_user_id(); boss boolean; today date:=(now() at time zone 'Asia/Manila')::date;
 first_day date; last_day date; selected uuid; result jsonb; payload jsonb; my_rows jsonb; my_alerts jsonb;
begin
 if auth.uid() is null or not deliverables.active(who) then raise exception 'Active HRIS account required.' using errcode='42501';end if;
 boss:=deliverables.manager(who);
 if p_action='submit' then
  return deliverables.submit(who,(p_data->>'cycle')::uuid,p_data->>'note',coalesce((p_data->>'clear')::boolean,false),'hris');
 end if;
 if p_action='home' then
   return jsonb_build_object('manager',boss,'open',(select count(*) from deliverables.entries where person=who and submitted_at is null and cancelled_at is null),
     'late',(select count(*) from deliverables.entries e join deliverables.cycles c on c.id=e.cycle where e.person=who and e.submitted_at is null and e.cancelled_at is null and c.due_at<now()),
     'escalations',(select count(*) from deliverables.cycles c where c.escalate_to=who and c.escalated_at is not null
       and exists(select from deliverables.entries e where e.cycle=c.id and e.submitted_at is null and e.cancelled_at is null)));
 end if;
 if p_action='mine' then
   selected:=nullif(p_data->>'cycle','')::uuid;
   select coalesce(jsonb_agg(to_jsonb(x) order by x.submitted_at desc nulls first,x.due_at),'[]') into my_rows from (
    select c.id cycle,c.day,c.snapshot->>'name' name,c.snapshot->>'instructions' instructions,c.snapshot->>'source' source,
      c.due_at,e.submitted_at,e.note,e.no_items,e.channel,case when e.submitted_at is null
        then deliverables.pending_count(who,c.snapshot->>'source') end as pending_count
    from deliverables.entries e join deliverables.cycles c on c.id=e.cycle
    where e.person=who and e.cancelled_at is null and (e.submitted_at is null or c.id=selected or c.day>=today-90)
   ) x;
   select coalesce(jsonb_agg(to_jsonb(x) order by x.due_at),'[]') into my_alerts from (
    select c.id cycle,c.snapshot->>'name' name,c.due_at,array_agg(h.full_name order by h.full_name) waiting
    from deliverables.cycles c join deliverables.entries e on e.cycle=c.id join public.hris_users h on h.id=e.person
    where c.escalate_to=who and c.escalated_at is not null and e.submitted_at is null and e.cancelled_at is null
    group by c.id
   ) x;
   return jsonb_build_object('manager',boss,'rows',my_rows,'escalations',my_alerts);
 end if;
 if not boss then raise exception 'Only Admin and the HR Head can manage deliverables.' using errcode='42501';end if;
 case p_action
 when 'save' then
   return jsonb_build_object('id',deliverables.save_plan(who,p_data));
 when 'settings' then
   return jsonb_build_object('head',private.evaluation_hr_head(),'linked',exists(select from telegram_private.accounts where user_id=who),
    'rooms',coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title,'enabled',enabled) order by title) from deliverables.rooms),'[]'::jsonb),
    'employees',coalesce((select jsonb_agg(jsonb_build_object('id',h.id,'name',coalesce(h.full_name,h.employee_id),
     'unit',h.business_unit,'code',h.employee_id,'linked',a.user_id is not null) order by h.full_name)
     from public.hris_users h left join telegram_private.accounts a on a.user_id=h.id where lower(h.status)='active' and not coalesce(h.is_duplicate,false)
      and h.auth_user_id is not null),'[]'::jsonb),
    'plans',coalesce((select jsonb_agg(to_jsonb(p) order by (state='active') desc,name) from deliverables.plans p where state<>'deleted'),'[]'::jsonb));
 when 'monitor' then
   first_day:=coalesce((p_data->>'from')::date,today);last_day:=coalesce((p_data->>'to')::date,today);
   if last_day-first_day not between 0 and 92 then raise exception 'Select up to 93 reporting days.';end if;
   select coalesce(jsonb_agg(to_jsonb(d) order by d.due_at,d.name,d.employee),'[]') into result from (
    select c.id cycle,c.plan,c.day,c.snapshot->>'name' name,c.due_at,c.remind_at,c.escalated_at,c.snapshot->>'source' source,
      e.person,h.full_name employee,e.submitted_at,e.note,e.channel,e.no_items,r.title room,
      (select status from deliverables.jobs where cycle=c.id and kind='reminder') reminder,
      (select status from deliverables.jobs where cycle=c.id and kind='follow_up') follow_up
    from deliverables.cycles c join deliverables.entries e on e.cycle=c.id join public.hris_users h on h.id=e.person
    join deliverables.rooms r on r.id=c.room where e.cancelled_at is null and
      case when p_data->>'range'='open' then e.submitted_at is null else c.day between first_day and last_day end
   ) d;
   return jsonb_build_object('rows',result,'now',now());
 when 'activity' then
   select coalesce(jsonb_agg(to_jsonb(d) order by d.id desc),'[]') into result from (
    select ev.id,ev.action,ev.at,h.full_name actor,coalesce(c.snapshot->>'name',p.name,ev.detail->>'title') as name,
      ev.detail,c.day,ev.cycle from deliverables.events ev left join public.hris_users h on h.id=ev.actor
      left join deliverables.plans p on p.id=ev.plan left join deliverables.cycles c on c.id=ev.cycle
    where (p_data->>'before' is null or ev.id<(p_data->>'before')::bigint)
     and (nullif(p_data->>'plan','') is null or ev.plan=(p_data->>'plan')::uuid)
    order by ev.id desc limit 75
   ) d;
   return result;
 else raise exception 'Unknown deliverable action.' using errcode='22023';
 end case;
end $$;
create function public.hris_deliverables(p_action text,p_data jsonb default '{}')
returns jsonb language sql security invoker set search_path='' begin atomic
 select deliverables.api(p_action,p_data);
end;
revoke all on function public.hris_deliverables(text,jsonb),deliverables.api(text,jsonb) from public,anon;
grant execute on function public.hris_deliverables(text,jsonb),deliverables.api(text,jsonb) to authenticated;
notify pgrst,'reload schema';
