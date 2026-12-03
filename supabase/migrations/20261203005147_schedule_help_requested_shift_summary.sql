-- Include the requested shift in the authorized review summary. Approval still validates the saved template hash.
create or replace function public.get_schedule_help() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id();result jsonb;begin
 if private.payroll_actor_id() is null then raise exception 'Active account required' using errcode='42501';end if;
 select jsonb_build_object('today',(now() at time zone 'Asia/Manila')::date,'actor',actor,
 'eligible',schedule_help.manager(actor) is not null and schedule_help.hr(actor) is not null,
 'managerName',(select full_name from public.hris_users where id=schedule_help.manager(actor)),
 'templates',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'start',t.start_time,'end',t.end_time,'flexible',t.is_flexible,'minutes',t.paid_minutes) order by t.name)
 from public.shift_templates t join public.hris_users e on e.business_unit_id=t.business_unit_id where e.id=actor and t.schedule_kind='work' and private.schedule_preset_visible(t.created_by)),'[]'),
 'requests',coalesce((select jsonb_agg(to_jsonb(r)||jsonb_build_object('employeeName',e.full_name,'unitName',e.business_unit,
 'managerName',(select full_name from public.hris_users where id=schedule_help.manager(r.employee_id)),
 'requestedShift',(select jsonb_build_object('name',t.name,'start',t.start_time,'end',t.end_time,'flexible',t.is_flexible) from public.shift_templates t where t.id=r.template_id),
 'isOwn',r.employee_id=actor,'isManager',actor=schedule_help.manager(r.employee_id) and actor<>r.employee_id,'isHr',actor=schedule_help.hr(r.employee_id) and actor<>r.employee_id,
 'history',coalesce((select jsonb_agg(jsonb_build_object('action',a.action,'note',a.note,'at',a.at,'actorName',u.full_name) order by a.id) from schedule_help.history a join public.hris_users u on u.id=a.actor where a.request_id=r.id),'[]')) order by r.created_at desc)
 from schedule_help.requests r join public.hris_users e on e.id=r.employee_id where schedule_help.can_read(r.employee_id)),'[]'),
 'credits',coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object('employeeName',e.full_name,'unitName',e.business_unit,'offDate',r.off_date,'requestStatus',r.status,
 'state',case when c.used_at is not null then 'Taken' when r.status='scheduled' then 'Scheduled' when c.reserved_by is not null then 'Pending approval' else 'Available' end,
 'overdue',c.used_at is null and c.reserved_by is null and c.target_date<(now() at time zone 'Asia/Manila')::date) order by c.work_date desc)
 from schedule_help.credits c join public.hris_users e on e.id=c.employee_id left join schedule_help.requests r on r.id=c.reserved_by where schedule_help.can_read(c.employee_id)),'[]')) into result;
 return result;
end $$;
