create table private.nte_followup_recipients (
  singleton boolean primary key default true check(singleton),
  hr_email text not null, copy_email text not null, check(hr_email<>copy_email)
);
alter table private.nte_followup_recipients enable row level security;
revoke all on private.nte_followup_recipients from public,anon,authenticated;

alter table private.nte_email_deliveries
  drop constraint nte_email_deliveries_kind_check,
  alter column nte_id drop not null,
  add column followup_day date,
  add column notice_version integer,
  add constraint nte_email_kind_and_target check (
    (kind in ('issued','reminder') and nte_id is not null)
    or (kind='ack_reminder' and nte_id is not null and followup_day is not null and notice_version is not null)
    or (kind in ('service_report','weekly_report') and nte_id is null and followup_day is not null)
  );
create index nte_ack_history on private.nte_email_deliveries(nte_id,notice_version,followup_day)
  where kind='ack_reminder';

-- A later decision, a written response, or either form of documented service ends receipt chasing.
create view private.nte_followup_cases as
select n.id,n.nte_number,n.recipient_name_snapshot as employee,n.recipient_employee_id,
  coalesce(n.approval_version,1) as version,n.status::text as status,n.response_date,
  r.deadline_exclusive,r.closed_at,d.status::text as decision_status,i.status as implementation,
  coalesce(issue.issued_at,original.created_at,n.created_at) as age_from,
  case when coalesce(issue.issued_at,original.created_at) is null then 'on file' else 'since issue' end as age_basis,
  n.status::text in ('Issued','Hearing Scheduled') and n.receipt_recorded_at is null and r.nte_id is null
    and n.response_date is null and nullif(trim(n.employee_response),'') is null and d.id is null as awaiting,
  coalesce(nullif(trim(u.email),''),'') as email
from public.ntes n
left join public.hris_users u on u.id=n.recipient_employee_id
left join private.nte_receipts r on r.nte_id=n.id
left join lateral (
  select x.id,x.status from public.resolutions x where x.nte_id=n.id
    or (x.nte_id is null and x.incident_report_id=n.incident_report_id and x.employee_id=n.recipient_employee_id)
  order by (x.nte_id is not null) desc,x.created_at desc limit 1
) d on true
left join private.nte_implementation i on i.resolution_id=d.id
left join lateral (
  select max((h->>'timestamp')::timestamptz) as issued_at
  from jsonb_array_elements(coalesce(n.workflow_history,'[]')) h where h->>'newStatus'='Issued'
) issue on true
left join private.nte_email_deliveries original on original.event_key=n.id||':issued:'||coalesce(n.approval_version,1)
where n.status::text not in ('Closed','Rejected');
revoke all on private.nte_followup_cases from public,anon,authenticated;

create function private.nte_ack_progress(p_day date)
returns table (nte_id uuid,version integer,sent bigint,attempt_days bigint,service_due date) language sql stable set search_path='' as $$
  select nte_id,notice_version,count(*) filter(where status='sent'),count(*) filter(where attempts>0),
    ((array_agg(followup_day order by followup_day) filter(where attempts>0))[3])+1
  from private.nte_email_deliveries
  where kind='ack_reminder' and followup_day<p_day
  group by nte_id,notice_version
$$;

create function private.nte_service_report(p_day date,p_weekly boolean) returns jsonb
language sql stable set search_path='' as $$
  with workload as (
    select c.*,coalesce(p.sent,0) as reminders,p.service_due,
      c.awaiting and (coalesce(p.sent,0)>=3 or coalesce(p.attempt_days,0)>=3) as serve
    from private.nte_followup_cases c left join private.nte_ack_progress(p_day) p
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
$$;

create function private.queue_nte_ack_followups() returns void
language plpgsql security definer set search_path='' as $$
declare local_time timestamp:=now() at time zone 'Asia/Manila'; today date:=local_time::date; report_type text;
begin
  if local_time::time<time '09:00' then return; end if;
  insert into private.nte_email_deliveries(nte_id,kind,event_key,notice_version,followup_day)
  select c.id,'ack_reminder',c.id||':ack:'||c.version||':'||today,c.version,today
  from private.nte_followup_cases c left join private.nte_ack_progress(today) p on p.nte_id=c.id and p.version=c.version
  where c.awaiting and (c.age_from at time zone 'Asia/Manila')::date<today and coalesce(p.sent,0)<3
  on conflict(event_key) do nothing;
  report_type:=case when extract(isodow from today)=1 then 'weekly_report' else 'service_report' end;
  if report_type='weekly_report' or jsonb_array_length(private.nte_service_report(today,false))>0 then
    insert into private.nte_email_deliveries(kind,event_key,followup_day)
      values(report_type,report_type||':'||today,today) on conflict(event_key) do nothing;
  end if;
end $$;

-- Keep the original eligibility and claim paths for publication and response-deadline emails.
alter function private.nte_email_eligible(private.nte_email_deliveries) rename to nte_original_email_eligible;
create function private.nte_email_eligible(d private.nte_email_deliveries) returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  if d.kind in ('issued','reminder') then return private.nte_original_email_eligible(d); end if;
  if d.followup_day<>(now() at time zone 'Asia/Manila')::date then return false; end if;
  if d.kind='ack_reminder' then
    return exists(select 1 from private.nte_followup_cases c where c.id=d.nte_id and c.version=d.notice_version and c.awaiting);
  end if;
  return d.kind='weekly_report' or jsonb_array_length(private.nte_service_report(d.followup_day,false))>0;
end $$;

alter function public.claim_nte_employee_email(uuid) rename to claim_original_nte_employee_email;
alter function public.claim_original_nte_employee_email(uuid) set schema private;
create function public.claim_nte_employee_email(p_token uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d private.nte_email_deliveries; msg jsonb; cases jsonb;
begin
  select * into d from private.nte_email_deliveries where token=p_token and status='queued' and expires_at>now() for update;
  if not found then return null; end if;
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
end $$;

create or replace function public.finish_nte_employee_email(p_token uuid,p_provider text,p_error text) returns boolean
language plpgsql security definer set search_path='' as $$
declare d private.nte_email_deliveries;
begin
  update private.nte_email_deliveries set status=case when p_provider is not null then 'sent' else 'failed' end,
    provider_id=p_provider,error_code=left(p_error,160),sent_at=case when p_provider is not null then now() end
    where token=p_token and status='sending' returning * into d;
  if not found then return false; end if;
  if p_provider is not null and d.nte_id is not null then
    perform private.nte_event(d.nte_id,'Employee email accepted by provider',jsonb_build_object('kind',d.kind,'deliveryId',d.id),'nte-email:'||d.id);
  end if;
  return true;
end $$;
revoke all on function private.nte_ack_progress(date), private.nte_service_report(date,boolean),
  private.queue_nte_ack_followups(), private.nte_email_eligible(private.nte_email_deliveries),
  private.claim_original_nte_employee_email(uuid), public.claim_nte_employee_email(uuid) from public,anon,authenticated,service_role;
grant execute on function public.claim_nte_employee_email(uuid) to service_role;
select cron.schedule('nte-acknowledgment-followups','*/10 * * * *','select private.queue_nte_ack_followups()');
