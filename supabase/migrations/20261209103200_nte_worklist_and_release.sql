CREATE OR REPLACE FUNCTION private.nte_service_report(p_day date, p_weekly boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with workload as (
    select c.*,coalesce(p.sent,0) as reminders,coalesce(p.service_due,(f.required_at at time zone 'Asia/Manila')::date) service_due,
      (f.nte_id is not null or (c.awaiting and (coalesce(p.sent,0)>=3 or coalesce(p.attempt_days,0)>=3))) as serve
    from private.nte_followup_cases c left join private.nte_formal_service f on f.nte_id=c.id and f.version=c.version and f.completed_at is null left join private.nte_ack_progress(p_day) p
      on p.nte_id=c.id and p.version=c.version
  ), tasks as (
    select w.*,case
      when serve then 'Serve personally and record the service time and proof in HRIS'
      when awaiting then 'Awaiting receipt — employee reminders in progress'
      when decision_status in ('Draft','Rejected') then 'Review and complete the decision draft'
      when decision_status='Pending Approval' then 'Follow up on decision approval'
      when decision_status in ('Issued','Pending Acknowledgement','Approved','Acknowledged') then coalesce(implementation,'Follow up on the decision and its implementation')
      when closed_at is not null then 'Review the case for decision'
      when status='Response Submitted' then 'Review the written explanation'
      when status='Hearing Scheduled' then 'Follow up on the scheduled hearing'
      when deadline_exclusive is not null then 'Monitor the written-explanation deadline'
      when status='PendingApproval' then 'Follow up on NTE approval'
      when status='Draft' then 'Complete or revise the NTE draft'
      when status='Approved' then 'Check issuance of the approved NTE'
      else 'Review case status in HRIS' end as action
    from workload w where serve or p_weekly
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'number',nte_number,'employee',employee,
    'serve',serve,'ageDays',greatest(0,p_day-(age_from at time zone 'Asia/Manila')::date),'ageBasis',age_basis,
    'serviceDays',p_day-service_due,'reminders',reminders,'action',action,'deadline',case when closed_at is null then deadline_exclusive-interval '1 millisecond' end)
    order by serve desc,action,age_from,id),'[]'::jsonb) from tasks
$function$;

CREATE OR REPLACE FUNCTION private.nte_service_worklist()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := public.current_hris_user_id();
  mode text := private.nte_service_mode(actor);
  roster_ids uuid[] := '{}';
  result jsonb;
begin
  if auth.uid() is null or mode is null then
    return jsonb_build_object('mode','none','cases','[]'::jsonb,'staff','[]'::jsonb);
  end if;
  if mode = 'manager' then
    select array(select distinct ur.user_id from public.user_roles ur
      where ur.is_active and ur.role_id in ('HR Manager','HR Staff')) into roster_ids;
  end if;

  with due as materialized (
    select (v->>'id')::uuid id, (v->>'serviceDays')::int days, (v->>'ageDays')::int age
    from jsonb_array_elements(private.nte_service_report((now() at time zone 'Asia/Manila')::date,false)) v
  ), ids as (
    select id from due union
    select r.nte_id from private.nte_receipts r join public.ntes n on n.id=r.nte_id
    where r.received_at >= now()-interval '30 days' and (
      r.proof like 'Served personally — %' or exists(select from private.nte_formal_service f where f.nte_id=r.nte_id) or exists(select from private.nte_service_assignments a
        where a.nte_id=n.id and a.version=coalesce(n.approval_version,1)))
  ), candidates as materialized (
    select n.id, coalesce(n.approval_version,1) as version, coalesce(a.revision,0) as revision,
      private.nte_reference(n) as nte_number, n.recipient_name_snapshot, n.recipient_employee_id, i.business_unit_id,
      coalesce(b.name,'Unspecified business unit') as unit, due.days, due.age,
      a.assignee, owner.full_name as owner_name, a.reminded_at, case when due.id is null then r.received_at end received_at,
      (r.nte_id is not null and due.id is null) as has_receipt, recorder.full_name as recorded_by, r.method, tj.state as telegram_state
    from ids join public.ntes n on n.id=ids.id join public.incident_reports i on i.id=n.incident_report_id
    left join public.business_units b on b.id=i.business_unit_id left join due on due.id=n.id
    left join private.nte_receipts r on r.nte_id=n.id
    left join private.nte_service_assignments a on a.nte_id=n.id and a.version=coalesce(n.approval_version,1)
    left join public.hris_users owner on owner.id=a.assignee left join public.hris_users recorder on recorder.id=r.recorded_by
    left join telegram_private.jobs tj on tj.user_id=n.recipient_employee_id and tj.event_key='nte-service-link:'||a.employee_command
    where n.recipient_employee_id<>actor and (mode<>'staff' or a.assignee=actor)
  ), visible as materialized (
    -- Keep the existing case visibility and publication checks, limited to service candidates.
    select c.* from candidates c where private.can_view_nte(c.id) and private.nte_is_published(c.id)
  ), eligible as materialized (
    select e.* from private.nte_service_eligible_pairs(array_append(roster_ids,actor),array(select id from visible)) e
    where mode in ('manager','staff')
  ), work as materialized (
    select v.* from visible v where mode='monitor'
      or exists(select from eligible e where e.staff_id=actor and e.notice_id=v.id)
  ), roster as (
    select h.id, h.full_name, jsonb_agg(w.id order by w.id) as notices
    from eligible e join work w on w.id=e.notice_id join public.hris_users h on h.id=e.staff_id
    where mode='manager' and h.id=any(roster_ids) and w.received_at is null
    group by h.id,h.full_name
  )
  select jsonb_build_object('mode',mode,
    'cases',coalesce((select jsonb_agg(jsonb_build_object(
      'id',w.id,'version',w.version,'revision',w.revision,'number',w.nte_number,'employee',w.recipient_name_snapshot,
      'recipient',w.recipient_employee_id,'unitId',w.business_unit_id,'unit',w.unit,'days',w.days,
      'assignee',w.assignee,'owner',w.owner_name,'remindedAt',w.reminded_at,'receivedAt',w.received_at,
      'recordedBy',w.recorded_by,'method',w.method,'employeeTelegram',w.telegram_state,
      'canRecord',mode in ('staff','manager') and not w.has_receipt)
      order by w.has_receipt,w.days desc nulls last,w.age desc nulls last,w.received_at desc nulls last,w.id) from work w),'[]'),
    'staff',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'eligible',notices)
      order by full_name,id) from roster),'[]')
  ) into result;
  return result;
end $function$;

CREATE OR REPLACE FUNCTION private.manage_nte_service(p_command uuid, p_action text, p_cases jsonb, p_assignee uuid, p_telegram boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    if not coalesce(notice.id=any(eligible_ids),false) or (not exists(select from private.nte_followup_cases f where f.id=notice.id and f.awaiting) and not exists(select from private.nte_formal_service f where f.nte_id=notice.id and f.completed_at is null))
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
      perform private.nte_event(notice.id,'Personal service assigned',jsonb_build_object('assignee',p_assignee,'previousAssignee',assignment.assignee,'assigneeName',(select full_name from public.hris_users where id=p_assignee),'assignedBy',(select full_name from public.hris_users where id=actor)));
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
end $function$;

CREATE OR REPLACE FUNCTION telegram_private.enqueue(p_user uuid, p_category text, p_key text, p_entity uuid DEFAULT NULL::uuid, p_path text DEFAULT '/notifications'::text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if p_category='nte_issued' and not exists(select from telegram_private.accounts a where a.user_id=p_user and a.chat_id>0) then return;end if;
 if p_category='guest_manager_request' and not guest_pulse.manager_pending(p_user,p_entity) then return;end if;
 if p_category not in ('guest_manager_request','loan_ack','nte_issued') and telegram_private.alert_mode(p_user)='approvals' then
  if p_category='digest' then
   p_category:='approval_digest';p_payload:=telegram_private.approval_summary(p_user);p_path:='/notifications?view=actions';
   if p_payload='{}'::jsonb then return;end if;
  elsif p_category<>'oncall' then return;
  end if;
 end if;
 insert into telegram_private.jobs(user_id,chat_id,kind,category,event_key,entity_id,path,payload)
 select a.user_id,a.chat_id,'notification',p_category,p_key,p_entity,p_path,p_payload
 from telegram_private.accounts a join public.hris_users h on h.id=a.user_id
 where a.user_id=p_user and lower(h.status)='active' and (p_category<>'nte_issued' or a.chat_id>0)
 on conflict(user_id,event_key) do nothing;
end $function$
;
CREATE OR REPLACE FUNCTION telegram_private.deliverable(j telegram_private.jobs)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if j.category='nte_issued' then
    return j.chat_id>0 and exists(select from telegram_private.accounts a join public.hris_users h on h.id=a.user_id and h.status='Active' join public.ntes n on n.id=j.entity_id and n.recipient_employee_id=a.user_id
      where a.user_id=j.user_id and a.chat_id=j.chat_id and n.status::text='Issued');
  end if;
  if j.category in ('hr_service_assigned','hr_service_reminder','nte_service_link') then
    if telegram_private.alert_mode(j.user_id)='approvals' or not exists(select from telegram_private.accounts a
      join public.hris_users h on h.id=a.user_id and h.status='Active'
      where a.user_id=j.user_id and a.chat_id=j.chat_id and a.chat_id>0) then return false; end if;
    if j.category='nte_service_link' then
      return exists(select from private.nte_followup_cases f join private.nte_service_assignments a on a.nte_id=f.id and a.version=f.version
        where f.id=j.entity_id and f.recipient_employee_id=j.user_id and f.awaiting and 'nte-service-link:'||a.employee_command=j.event_key);
    end if;
    return exists(select from private.nte_service_assignments a join private.nte_followup_cases f on f.id=a.nte_id and f.version=a.version and (f.awaiting or exists(select from private.nte_formal_service r where r.nte_id=f.id and r.version=f.version and r.completed_at is null))
      where a.staff_command=j.entity_id and a.assignee=j.user_id and private.nte_service_eligible(j.user_id,a.nte_id));
  end if;
  return telegram_private.deliverable_before_nte_service(j);
end $function$
;

create table private.nte_notice_contacts (
 employee uuid primary key references public.hris_users(id), verified_email text, verified_at timestamptz,
 challenge_email text, challenge_hash text, challenge_id uuid, requested_at timestamptz, remaining smallint
);
alter table private.nte_notice_contacts enable row level security;
revoke all on private.nte_notice_contacts from public,anon,authenticated;
create function private.verified_nte_email(uid uuid) returns text language sql stable security definer set search_path='' as $$
 select lower(trim(h.email)) from public.hris_users h left join auth.users a on h.auth_user_id=a.id
 left join private.nte_notice_contacts c on c.employee=h.id
 where h.id=uid and h.status='Active' and nullif(trim(h.email),'') is not null and
 ((a.email_confirmed_at is not null and lower(trim(a.email))=lower(trim(h.email))) or lower(trim(h.email))=c.verified_email)
$$;
create function public.my_nte_notice_contact() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('employeeId',h.id,'email',h.email,'verified',private.verified_nte_email(h.id) is not null)
 from public.hris_users h where h.id=public.current_hris_user_id() and h.status='Active' and auth.uid() is not null
$$;
create function public.begin_nte_email_verification(p_employee uuid,p_code text) returns text language plpgsql security definer set search_path='' as $$
declare address text; salt uuid:=gen_random_uuid();
begin
 select lower(trim(email)) into strict address from public.hris_users where id=p_employee and status='Active';
 if address is null or address !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then raise exception 'Ask HR to correct your recorded email';end if;
 insert into private.nte_notice_contacts(employee) values(p_employee) on conflict do nothing;
 update private.nte_notice_contacts set challenge_id=salt,challenge_email=address,challenge_hash=encode(sha256(convert_to(salt::text||p_code,'UTF8')),'hex'),requested_at=clock_timestamp(),remaining=5
 where employee=p_employee and (requested_at is null or requested_at<clock_timestamp()-interval '90 seconds');
 if not found then raise exception 'Please wait 90 seconds before requesting another code';end if;
 return address;
end $$;
create function public.confirm_nte_email_code(p_code text) returns boolean language plpgsql security definer set search_path='' as $$
declare uid uuid:=public.current_hris_user_id(); c private.nte_notice_contacts;
begin
 if auth.uid() is null then return false;end if;
 select * into c from private.nte_notice_contacts where employee=uid and requested_at>now()-interval '10 minutes' and remaining>0 for update;
 if not found then return false;end if;
 update private.nte_notice_contacts set remaining=remaining-1 where employee=uid;
 if p_code is null or p_code !~ '^[0-9]{6}$' or c.challenge_hash is distinct from encode(sha256(convert_to(c.challenge_id::text||p_code,'UTF8')),'hex')
 or not exists(select from public.hris_users h where h.id=uid and h.status='Active' and lower(trim(h.email))=c.challenge_email) then return false;end if;
 update private.nte_notice_contacts set verified_email=c.challenge_email,verified_at=clock_timestamp(),remaining=0,challenge_hash=null where employee=uid;
 update private.nte_email_deliveries d set status='queued',expires_at=null,error_code=null where kind='issued' and status='review' and error_code='Awaiting employee email verification'
 and exists(select from public.ntes n where n.id=d.nte_id and n.recipient_employee_id=uid and n.status::text='Issued');
 return true;
end $$;
create trigger nte_issue_email after insert or update of status on public.ntes for each row execute function private.queue_nte_issue_email();

CREATE OR REPLACE FUNCTION public.claim_nte_employee_email(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d private.nte_email_deliveries; msg jsonb; cases jsonb;
begin
  select * into d from private.nte_email_deliveries where token=p_token and status='queued' and expires_at>now() for update;
  if not found then return null; end if;
  if d.kind='issued' and not exists(select from public.ntes n where n.id=d.nte_id and private.verified_nte_email(n.recipient_employee_id) is not null) then
   update private.nte_email_deliveries set status='review',error_code='Awaiting employee email verification' where id=d.id;
   perform private.nte_event(d.nte_id,'Release alert awaiting verified email','{}','nte-release-unverified:'||d.id);
   return null;
  end if;
  if d.kind in ('issued','reminder') then return private.claim_original_nte_employee_email(p_token); end if;
  if not private.nte_email_eligible(d) then
    update private.nte_email_deliveries set status='cancelled' where id=d.id; return null;
  end if;
  if d.kind='ack_reminder' then
    select jsonb_build_object('kind',d.kind,'email',c.email,'name',c.employee,'number',c.nte_number,'nteId',c.id)
      into msg from private.nte_followup_cases c where c.id=d.nte_id;
    if coalesce(msg->>'email','') !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then
      update private.nte_email_deliveries set status='review',error_code='Missing valid employee email' where id=d.id;return null;
    end if;
    if d.payload is not null and d.payload->>'email' is distinct from msg->>'email' then
      update private.nte_email_deliveries set status='review',error_code='Employee email changed' where id=d.id;return null;
    end if;
  else
    cases:=private.nte_service_report(d.followup_day,d.kind='weekly_report');
    select jsonb_build_object('kind',d.kind,'day',d.followup_day,'email',hr_email,'cc',copy_email,'cases',cases)
      into strict msg from private.nte_followup_recipients where singleton;
  end if;
  update private.nte_email_deliveries set status='sending',payload=coalesce(payload,msg) where id=d.id;
  return jsonb_build_object('id',d.id,'payload',coalesce(d.payload,msg));
end $function$;

revoke all on function public.my_nte_notice_contact(),public.confirm_nte_email_code(text),public.begin_nte_email_verification(uuid,text),private.verified_nte_email(uuid) from public,anon,authenticated;
grant execute on function public.my_nte_notice_contact(),public.confirm_nte_email_code(text) to authenticated;
grant execute on function public.begin_nte_email_verification(uuid,text) to service_role;
notify pgrst,'reload schema';
