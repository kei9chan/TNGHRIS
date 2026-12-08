-- A work assignment follows an issued version. Receipt and response dates remain in the existing NTE workflow.
create table private.nte_service_commands (
  id uuid primary key, actor uuid not null references public.hris_users(id), action text not null,
  arguments jsonb not null, result jsonb, created_at timestamptz not null default now()
);
create table private.nte_service_assignments (
  nte_id uuid references public.ntes(id) on delete cascade, version integer not null,
  assignee uuid references public.hris_users(id), assigned_at timestamptz, assigned_by uuid references public.hris_users(id),
  reminded_at timestamptz, staff_command uuid references private.nte_service_commands(id),
  employee_command uuid references private.nte_service_commands(id), revision integer not null default 0,
  primary key (nte_id,version)
);
create index nte_service_staff_command_idx on private.nte_service_assignments(staff_command,assignee);
alter table private.nte_service_assignments enable row level security;
alter table private.nte_service_commands enable row level security;
revoke all on private.nte_service_assignments,private.nte_service_commands from public,anon,authenticated;

create function private.nte_service_mode(p_user uuid) returns text
language sql stable security definer set search_path='' as $$
  select case when exists(select from private.effective_role_ids(p_user) where role_id='Board of Director') then 'monitor'
    when exists(select from private.effective_role_ids(p_user) where role_id='HR Manager') then 'manager'
    when exists(select from private.effective_role_ids(p_user) where role_id='HR Staff') then 'staff'
    when exists(select from private.effective_role_ids(p_user) where role_id='Admin') then 'monitor' end
  from public.hris_users h where h.id=p_user and h.status='Active'
$$;

create function private.nte_service_eligible(p_user uuid,p_nte uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.ntes n
    join public.incident_reports i on i.id=n.incident_report_id
    join public.hris_users h on h.id=p_user and h.status='Active'
    join auth.users au on au.id=h.auth_user_id and au.deleted_at is null and (au.banned_until is null or au.banned_until<=now())
    where n.id=p_nte and n.recipient_employee_id<>p_user
      and private.nte_service_mode(p_user) in ('manager','staff')
      and operations_private.role_unit(p_user,i.business_unit_id,array['HR Manager','HR Staff'])
      and (n.recipient_employee_id=any(i.involved_employee_ids) or n.issued_by_user_id=p_user or i.assigned_to_id=p_user
           or exists(select from public.nte_approvals a where a.nte_id=n.id and a.approver_user_id=p_user))
      and exists(select from private.effective_role_ids(p_user) e
        join public.role_permissions rp on rp.role_id=e.role_id
        join public.resources res on res.id=rp.resource_id and res.is_active
        where rp.resource_id='NTEs' and rp.permissions && array['create','manage']::text[]))
$$;

create function private.nte_service_can_record(p_nte uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select private.nte_service_eligible(public.current_hris_user_id(),p_nte) and private.can_view_nte(p_nte)
    and (private.nte_service_mode(public.current_hris_user_id())='manager' or coalesce((
      select a.assignee=public.current_hris_user_id() from private.nte_service_assignments a
      join public.ntes n on n.id=a.nte_id and coalesce(n.approval_version,1)=a.version where a.nte_id=p_nte),
      not exists(select from jsonb_array_elements(private.nte_service_report((now() at time zone 'Asia/Manila')::date,false)) i
        where i->>'id'=p_nte::text)))
$$;

-- The digest and dashboard share the escalation date. Completed work remains visible for 30 days.
create function private.nte_service_worklist() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id(); mode text:=private.nte_service_mode(actor);
  cases jsonb; roster jsonb:='[]';
begin
  if auth.uid() is null or mode is null then return jsonb_build_object('mode','none','cases','[]'::jsonb,'staff','[]'::jsonb); end if;
  with due as materialized (
    select (item->>'id')::uuid id,(item->>'serviceDays')::int days,(item->>'ageDays')::int age
    from jsonb_array_elements(private.nte_service_report((now() at time zone 'Asia/Manila')::date,false)) item
  ), ids as (
    select id from due union
    select r.nte_id from private.nte_receipts r join public.ntes n on n.id=r.nte_id
    where r.received_at>=now()-interval '30 days' and (
      r.proof like 'Served personally — %' or exists(select from private.nte_service_assignments sa
      where sa.nte_id=n.id and sa.version=coalesce(n.approval_version,1)))
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'version',coalesce(n.approval_version,1),'revision',coalesce(a.revision,0),
    'number',n.nte_number,'employee',n.recipient_name_snapshot,'recipient',n.recipient_employee_id,'unitId',i.business_unit_id,
    'unit',coalesce(b.name,'Unspecified business unit'),'days',due.days,'assignee',a.assignee,'owner',owner.full_name,
    'remindedAt',a.reminded_at,'receivedAt',r.received_at,'recordedBy',recorder.full_name,'method',r.method,
    'employeeTelegram',tj.state,'canRecord',mode in ('staff','manager') and r.nte_id is null)
    order by (r.nte_id is not null),due.days desc nulls last,due.age desc nulls last,r.received_at desc nulls last,n.id),'[]')
  into cases from ids join public.ntes n on n.id=ids.id join public.incident_reports i on i.id=n.incident_report_id
    left join public.business_units b on b.id=i.business_unit_id left join due on due.id=n.id
    left join private.nte_receipts r on r.nte_id=n.id
    left join private.nte_service_assignments a on a.nte_id=n.id and a.version=coalesce(n.approval_version,1)
    left join public.hris_users owner on owner.id=a.assignee left join public.hris_users recorder on recorder.id=r.recorded_by
    left join telegram_private.jobs tj on tj.user_id=n.recipient_employee_id and tj.event_key='nte-service-link:'||a.employee_command
  where n.recipient_employee_id<>actor and private.can_view_nte(n.id) and private.nte_is_published(n.id)
    and (mode='monitor' or (private.nte_service_eligible(actor,n.id) and (mode='manager' or a.assignee=actor)));
  if mode='manager' then
    select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.full_name,'eligible',s.eligible) order by s.full_name),'[]') into roster
    from (select h.id,h.full_name,jsonb_agg(c->>'id') eligible from public.hris_users h
      cross join jsonb_array_elements(cases) c where c->>'receivedAt' is null
      and h.status='Active' and exists(select from public.user_roles ur where ur.user_id=h.id and ur.is_active and ur.role_id in ('HR Manager','HR Staff'))
      and private.nte_service_eligible(h.id,(c->>'id')::uuid) group by h.id,h.full_name) s;
  end if;
  return jsonb_build_object('mode',mode,'cases',cases,'staff',roster);
end $$;

create function public.get_nte_service_worklist() returns jsonb language sql stable security invoker set search_path='' as $$
  select private.nte_service_worklist()
$$;
-- Older clients only show the service form. Keep monitor accounts out of that legacy work queue.
create or replace function public.get_nte_personal_service_tasks() returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(c),'[]') from jsonb_array_elements(private.nte_service_worklist()->'cases') c
  where (c->>'canRecord')::boolean and c->>'receivedAt' is null
$$;

create function private.manage_nte_service(p_command uuid,p_action text,p_cases jsonb,p_assignee uuid,p_telegram boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id(); mode text:=private.nte_service_mode(actor);
  args jsonb:=jsonb_build_array(p_action,p_cases,p_assignee,p_telegram); previous private.nte_service_commands;
  item jsonb; notice public.ntes; assignment private.nte_service_assignments; eligible_ids uuid[];
  target uuid; job_key text; affected integer:=0; alerted integer:=0; queued integer:=0; v_result jsonb;
begin
  if auth.uid() is null or mode is null or mode not in ('manager','staff') or p_action is null
    or p_action not in ('assign','remind','employee_link') or (p_action<>'employee_link' and mode<>'manager') then
    raise exception 'Only authorized HR can perform this action.' using errcode='42501';
  end if;
  if p_command is null or p_cases is null or jsonb_typeof(p_cases)<>'array' or jsonb_array_length(p_cases)=0
    or (p_action='employee_link' and jsonb_array_length(p_cases)<>1)
    or (p_action='assign' and p_assignee is null) then raise exception 'Select the notices and an eligible staff member for assignment.'; end if;
  if (select count(distinct x->>'id') from jsonb_array_elements(p_cases) x)<>jsonb_array_length(p_cases) then
    raise exception 'Each selected notice must appear once.'; end if;
  insert into private.nte_service_commands(id,actor,action,arguments) values(p_command,actor,p_action,args)
    on conflict(id) do nothing;
  if not found then
    select * into previous from private.nte_service_commands where id=p_command;
    if previous.actor<>actor or previous.arguments<>args then raise exception 'Action reference already used.'; end if;
    return previous.result;
  end if;
  select array_agg((v->>'id')::uuid) into eligible_ids from jsonb_array_elements(
    private.nte_service_report((now() at time zone 'Asia/Manila')::date,false)) v;
  for item in select value from jsonb_array_elements(p_cases) order by value->>'id' loop
    select * into notice from public.ntes where id=(item->>'id')::uuid for update;
    if not found or not private.can_view_nte(notice.id) or not private.nte_service_eligible(actor,notice.id)
      or not private.nte_is_published(notice.id) then raise exception 'A selected notice is unavailable.' using errcode='42501'; end if;
    if not coalesce(notice.id=any(eligible_ids),false) or not exists(select from private.nte_followup_cases f where f.id=notice.id and f.awaiting)
      or coalesce(notice.approval_version,1) is distinct from (item->>'version')::int then
      raise exception 'A notice has changed or has already been received. Refresh this list.'; end if;
    insert into private.nte_service_assignments(nte_id,version) values(notice.id,coalesce(notice.approval_version,1))
      on conflict(nte_id,version) do nothing;
    select * into strict assignment from private.nte_service_assignments where nte_id=notice.id and version=coalesce(notice.approval_version,1) for update;
    if assignment.revision is distinct from (item->>'revision')::int then raise exception 'Another person updated a selected notice. Refresh this list.'; end if;
    if mode='staff' and assignment.assignee is distinct from actor then raise exception 'This notice is assigned to another staff member.' using errcode='42501'; end if;
    if p_action='assign' then
      if not private.nte_service_eligible(p_assignee,notice.id) then raise exception 'Select an HR staff member with access to every selected notice.'; end if;
      if assignment.assignee=p_assignee then continue; end if;
      update private.nte_service_assignments set assignee=p_assignee,assigned_by=actor,assigned_at=now(),reminded_at=null,staff_command=p_command,revision=revision+1
        where nte_id=notice.id and version=assignment.version;
      perform private.nte_event(notice.id,'Personal service assigned',jsonb_build_object('assignee',p_assignee,'previousAssignee',assignment.assignee));
    elsif p_action='remind' then
      if assignment.assignee is null or not private.nte_service_eligible(assignment.assignee,notice.id) then
        raise exception 'Assign all selected notices to eligible HR staff before sending reminders.'; end if;
      update private.nte_service_assignments set reminded_at=now(),staff_command=p_command,revision=revision+1 where nte_id=notice.id and version=assignment.version;
      perform private.nte_event(notice.id,'Personal service reminder requested',jsonb_build_object('assignee',assignment.assignee));
    else
      target:=notice.recipient_employee_id;
      job_key:='nte-service-link:'||p_command;
      perform telegram_private.enqueue(target,'nte_service_link',job_key,notice.id,'/feedback/nte/'||notice.id,jsonb_build_object('version',assignment.version));
      if not exists(select from telegram_private.jobs where user_id=target and event_key=job_key and chat_id>0) then
        raise exception 'The employee needs a linked private Telegram account with HRIS alerts enabled. Personal service is still available.'; end if;
      update private.nte_service_assignments set employee_command=p_command,revision=revision+1 where nte_id=notice.id and version=assignment.version;
      perform private.nte_event(notice.id,'Employee Telegram notice queued',jsonb_build_object('recipient',target));
      queued:=queued+1;
    end if;
    affected:=affected+1;
  end loop;
  if p_action in ('assign','remind') then
    for target in select distinct assignee from private.nte_service_assignments where staff_command=p_command loop
      insert into public.notifications(user_id,type,title,message,link,is_read,related_entity_id,dedupe_key)
        values(target::text,'NTE_SERVICE_TASK',case p_action when 'assign' then 'Personal service assigned' else 'Personal service reminder' end,
        'Open the personal service list on your dashboard to review your assigned notices.','/dashboard#nte-personal-service',false,p_command::text,'nte-service:'||p_command);
      alerted:=alerted+1;
      if p_telegram then
        job_key:='nte-service-staff:'||p_command;
        perform telegram_private.enqueue(target,case p_action when 'assign' then 'hr_service_assigned' else 'hr_service_reminder' end,
          job_key,p_command,'/dashboard#nte-personal-service');
        if exists(select from telegram_private.jobs where user_id=target and event_key=job_key and chat_id>0) then queued:=queued+1; end if;
      end if;
    end loop;
  end if;
  v_result:=jsonb_build_object('affected',affected,'notified',alerted,'telegramQueued',queued);
  update private.nte_service_commands set result=v_result where id=p_command;
  return v_result;
end $$;

create function public.manage_nte_service(p_command uuid,p_action text,p_cases jsonb,p_assignee uuid default null,p_telegram boolean default true)
returns jsonb language sql security invoker set search_path='' as $$
  select private.manage_nte_service(p_command,p_action,p_cases,p_assignee,p_telegram)
$$;

-- Recheck the live assignment when the bot is about to send. Old or completed assignments expire.
alter function telegram_private.deliverable(telegram_private.jobs) rename to deliverable_before_nte_service;
create function telegram_private.deliverable(j telegram_private.jobs) returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  if j.category in ('hr_service_assigned','hr_service_reminder','nte_service_link') then
    if telegram_private.alert_mode(j.user_id)='approvals' or not exists(select from telegram_private.accounts a
      join public.hris_users h on h.id=a.user_id and h.status='Active'
      where a.user_id=j.user_id and a.chat_id=j.chat_id and a.chat_id>0) then return false; end if;
    if j.category='nte_service_link' then
      return exists(select from private.nte_followup_cases f join private.nte_service_assignments a on a.nte_id=f.id and a.version=f.version
        where f.id=j.entity_id and f.recipient_employee_id=j.user_id and f.awaiting and 'nte-service-link:'||a.employee_command=j.event_key);
    end if;
    return exists(select from private.nte_service_assignments a join private.nte_followup_cases f on f.id=a.nte_id and f.version=a.version and f.awaiting
      where a.staff_command=j.entity_id and a.assignee=j.user_id and private.nte_service_eligible(j.user_id,a.nte_id));
  end if;
  return telegram_private.deliverable_before_nte_service(j);
end $$;
revoke all on function telegram_private.deliverable(telegram_private.jobs),telegram_private.deliverable_before_nte_service(telegram_private.jobs) from public,anon,authenticated;


CREATE OR REPLACE FUNCTION public.record_nte_receipt(p_nte_id uuid, p_received_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_proof text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n public.ntes; actual timestamptz; deadline timestamptz; method text; issued timestamptz; actor uuid:=public.current_hris_user_id();
begin
 if auth.uid() is null or not private.can_view_nte(p_nte_id) then raise exception 'NTE unavailable' using errcode='42501'; end if;
 select * into n from public.ntes where id=p_nte_id for update;
 if not private.nte_is_published(n.id) or n.status::text='Closed' then raise exception 'Only an issued NTE may be acknowledged or served'; end if;
 if exists(select 1 from private.nte_receipts where nte_id=n.id) then return; end if;
 select max((h->>'timestamp')::timestamptz) into issued from jsonb_array_elements(coalesce(n.workflow_history,'[]')) h where h->>'newStatus'='Issued';
 if actor=n.recipient_employee_id then actual:=clock_timestamp();method:='Employee acknowledgment';p_proof:='Employee acknowledged receipt in HRIS';
 else
  if not private.nte_service_can_record(n.id) then raise exception 'Only the HR manager or authorized HR staff may record service' using errcode='42501';end if;
  actual:=p_received_at;method:='Documented service';
  if actual is null or actual>clock_timestamp() or actual<coalesce(issued,n.created_at) or nullif(trim(p_proof),'') is null then raise exception 'Provide the actual service time and proof; future or pre-issuance receipt is invalid';end if;
 end if;
 deadline:=(((actual at time zone 'Asia/Manila')::date+6)::timestamp at time zone 'Asia/Manila');
 insert into private.nte_receipts(nte_id,received_at,recorded_by,method,proof,deadline_exclusive) values(n.id,actual,actor,method,p_proof,deadline);
 perform set_config('app.nte_response_rpc','on',true);
 update public.ntes set response_deadline=deadline-interval '1 millisecond',receipt_recorded_at=now(),response_stage='Awaiting Employee Explanation' where id=n.id;
 perform private.nte_event(n.id,'Receipt documented',jsonb_build_object('receivedAt',actual,'method',method,'proof',p_proof,'deadlineExclusive',deadline));
 perform private.nte_notify(n.id,'NTE received — written explanation requested','Please submit your explanation by '||to_char((deadline-interval '1 second') at time zone 'Asia/Manila','DD Mon YYYY HH24:MI')||' Philippine time. Acknowledgment is receipt, not admission.',n.id||':receipt');
end $function$;

CREATE OR REPLACE FUNCTION public.get_nte_response_workflow(p_nte_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
 if auth.uid() is null or not private.can_view_nte(p_nte_id) then raise exception 'NTE unavailable' using errcode='42501';end if;
 select jsonb_build_object('receipt',to_jsonb(r),'canRecordService',private.nte_service_can_record(n.id),
 'published',private.nte_is_published(n.id),'isRecipient',n.recipient_employee_id=public.current_hris_user_id(),
 'canRespond',r.nte_id is not null and r.closed_at is null and now()<r.deadline_exclusive and nullif(trim(n.employee_response),'') is null and n.recipient_employee_id=public.current_hris_user_id(),
 'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.id) from private.nte_case_events e where e.nte_id=n.id and (n.recipient_employee_id<>public.current_hris_user_id() or e.event in ('Receipt documented','Employee explanation submitted','Employee dashboard notification delivered','For Notice of Decision Drafting','Employee opened notice in HRIS') or (e.event='Telegram alert sent' and e.details->>'recipient'=public.current_hris_user_id()::text))),'[]'::jsonb)) into result from public.ntes n left join private.nte_receipts r on r.nte_id=n.id where n.id=p_nte_id;
 return result;
end $function$;

revoke all on function private.nte_service_mode(uuid),private.nte_service_eligible(uuid,uuid),private.nte_service_can_record(uuid),private.nte_service_worklist(),private.manage_nte_service(uuid,text,jsonb,uuid,boolean), public.get_nte_service_worklist(),public.manage_nte_service(uuid,text,jsonb,uuid,boolean) from public,anon,authenticated;
grant execute on function private.nte_service_worklist(),private.manage_nte_service(uuid,text,jsonb,uuid,boolean),public.get_nte_service_worklist(),public.manage_nte_service(uuid,text,jsonb,uuid,boolean) to authenticated;
notify pgrst,'reload schema';
