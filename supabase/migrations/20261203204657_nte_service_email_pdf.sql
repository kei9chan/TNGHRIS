-- Service emails are distinct from acknowledgment/deadline reminders. No
-- historical receipts are backfilled. Activation follows the API deployment.
create table private.nte_service_email_settings (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  hr_email text not null
);
alter table private.nte_service_email_settings enable row level security;
revoke all on private.nte_service_email_settings from public,anon,authenticated;
insert into private.nte_service_email_settings(singleton,hr_email)
select true,hr_email from private.nte_followup_recipients where singleton;

create table private.nte_service_emails (
  id uuid primary key default gen_random_uuid(),
  nte_id uuid not null unique references public.ntes(id),
  snapshot jsonb not null,
  status text not null default 'queued' check(status in ('queued','sending','sent','failed','review')),
  created_at timestamptz not null default now(),
  token uuid unique, lease_until timestamptz, attempts int not null default 0,
  attempted_at timestamptz, provider_attempt_at timestamptz,
  payload jsonb, pdf_hash text, provider_id text, sent_at timestamptz, error_code text
);
alter table private.nte_service_emails enable row level security;
revoke all on private.nte_service_emails from public,anon,authenticated;
create index nte_service_email_queue on private.nte_service_emails(created_at) where status in ('queued','sending');

create function private.nte_service_recipients(p_employee uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare e public.hris_users; head_id uuid; candidates uuid[]; head_email text;
 cfg private.nte_service_email_settings; copies text[]; problem text; head_is_bod boolean;
begin
 select * into e from public.hris_users where id=p_employee;
 select * into cfg from private.nte_service_email_settings where singleton;
 -- Prefer the explicit approved department head. For departments without a
 -- UNIT_HEAD, follow the employee's established reporting assignment.
 select array_agg(distinct o.user_id) into candidates from public.org_chart_assignments o
 join public.hris_users h on h.id=o.user_id and lower(h.status)='active' and not coalesce(h.is_duplicate,false)
 where o.department_id=e.department_id and o.business_unit_id=e.business_unit_id
 and o.organizational_level='UNIT_HEAD' and o.is_approved
 and o.effective_from<=current_date and (o.effective_until is null or o.effective_until>=current_date)
 and o.user_id<>e.id;
 if cardinality(candidates)=1 then head_id:=candidates[1];
 elsif cardinality(candidates)>1 then problem:='Department head assignment is ambiguous; HR must correct the organizational assignment';
 else head_id:=private.resolve_direct_manager_id(e.id);
 end if;
 select lower(trim(email)) into head_email from public.hris_users where id=head_id and id<>e.id;
 select exists(select 1 from public.user_roles ur join public.roles r on r.id=ur.role_id and r.is_active
 where ur.user_id=head_id and ur.is_active and ur.role_id='Board of Director') into head_is_bod;
 if nullif(trim(e.first_name),'') is null then problem:=coalesce(problem,'Employee first name is missing');end if;
 if coalesce(e.email,'') !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then problem:=coalesce(problem,'Employee registered email is missing or invalid');end if;
 if not head_is_bod and coalesce(head_email,'') !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then problem:=coalesce(problem,'Department/reporting head email is missing or invalid');end if;
 -- BOD monitors in HRIS and must not be copied, including when a director is
 -- the employee's reporting head.
 if head_is_bod then head_email:=null;end if;
 if coalesce(cfg.hr_email,'') !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then problem:=coalesce(problem,'Designated HR email is missing or invalid');end if;
 select coalesce(array_agg(x order by x),'{}') into copies from (
 select distinct lower(trim(x)) x from unnest(array[head_email,cfg.hr_email]) x
 where nullif(trim(x),'') is not null and lower(trim(x))<>lower(trim(e.email))) q;
 return jsonb_build_object('firstName',e.first_name,'to',jsonb_build_array(lower(trim(e.email))),
 'cc',to_jsonb(copies),'headId',head_id,'routingError',problem);
end $$;

create function private.nte_service_email_event(d private.nte_service_emails,p_event text) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform private.nte_event(d.nte_id,p_event,jsonb_build_object('serviceEmail',true,'deliveryId',d.id,
 'status',d.status,'to',d.snapshot->'to','cc',d.snapshot->'cc','servedAt',d.snapshot->'servedAt',
 'attemptedAt',d.attempted_at,'sentAt',d.sent_at,'providerId',d.provider_id,'pdfSha256',d.pdf_hash,'error',d.error_code),
 d.id||':'||p_event||':'||d.attempts);
end $$;

create function private.nte_service_email_failure(d private.nte_service_emails) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform private.nte_service_email_event(d,'Served NTE email needs HR attention');
 insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
 select distinct u.id::text,'GENERAL','NTE service email needs attention',
 'The served NTE email was not confirmed sent. Open the NTE to review the status and retry when safe.',
 '/feedback/nte/'||d.nte_id,d.nte_id::text,d.id||':service-email-failed:'||d.attempts||':'||u.id
 from public.hris_users u join public.user_roles ur on ur.user_id=u.id and ur.is_active
 join public.roles r on r.id=ur.role_id and r.is_active
 where lower(u.status)='active' and not coalesce(u.is_duplicate,false) and ur.role_id in ('HR Manager','HR Staff','Admin')
 on conflict do nothing;
end $$;

create function private.queue_nte_service_email() returns trigger
language plpgsql security definer set search_path='' as $$
declare n public.ntes; d private.nte_service_emails;
begin
 select * into n from public.ntes where id=new.nte_id;
 insert into private.nte_service_emails(nte_id,snapshot)
 values(n.id,private.nte_service_recipients(n.recipient_employee_id)||jsonb_build_object(
 'nteId',n.id,'number',coalesce(n.nte_code,n.nte_number),'html',n.body,'servedAt',new.received_at,'approvalVersion',n.approval_version))
 on conflict(nte_id) do nothing returning * into d;
 if d.id is not null then perform private.nte_service_email_event(d,'Served NTE email queued');end if;
 return new;
end $$;
create trigger nte_service_email after insert on private.nte_receipts for each row execute function private.queue_nte_service_email();

create function public.claim_nte_service_email(p_token uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails;
begin
 select * into d from private.nte_service_emails where token=p_token and status='queued' and lease_until>now() for update;
 if not found then return null;end if;
 if nullif(d.snapshot->>'routingError','') is not null or nullif(d.snapshot->>'html','') is null then
  update private.nte_service_emails set status='failed',error_code=coalesce(d.snapshot->>'routingError','Saved notice is empty'),lease_until=null where id=d.id returning * into d;
  perform private.nte_service_email_failure(d);return null;
 end if;
 update private.nte_service_emails set status='sending' where id=d.id returning * into d;
 perform private.nte_service_email_event(d,'Served NTE email sending');
 return jsonb_build_object('id',d.id,'snapshot',d.snapshot,'payload',d.payload);
end $$;

create function public.prepare_nte_service_email(p_token uuid,p_payload jsonb,p_pdf_hash text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails;
begin
 select * into d from private.nte_service_emails where token=p_token and status='sending' and lease_until>now() for update;
 if not found then return null;end if;
 if d.payload is not null then return d.payload;end if;
 if d.provider_attempt_at is not null then raise exception 'Cannot replace attempted email';end if;
 if p_payload->'to' is distinct from d.snapshot->'to' or p_payload->'cc' is distinct from d.snapshot->'cc'
 or p_payload->>'subject'<>'Confidential | Notice to Explain'
 or jsonb_array_length(p_payload->'attachments')<>1 or coalesce(p_payload->'attachments'->0->>'content','') not like 'JVBERi0%'
 or p_pdf_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid served email payload';end if;
 update private.nte_service_emails set payload=p_payload,pdf_hash=p_pdf_hash where id=d.id;
 return p_payload;
end $$;

create function public.begin_nte_service_email_send(p_token uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails;
begin
 select * into d from private.nte_service_emails where token=p_token and status='sending' and lease_until>now() for update;
 if not found or d.payload is null or d.provider_attempt_at<now()-interval '23 hours' then return false;end if;
 update private.nte_service_emails set provider_attempt_at=coalesce(provider_attempt_at,clock_timestamp()) where id=d.id;
 return true;
end $$;

create function public.finish_nte_service_email(p_token uuid,p_provider text,p_error text) returns boolean
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails;
begin
 -- Accept a late confirmation for the same token, even after the lease expired.
 -- No automatic retry races with a request still finishing.
 update private.nte_service_emails set status=case when p_provider is not null then 'sent' else 'failed' end,
 provider_id=p_provider,sent_at=case when p_provider is not null then clock_timestamp() end,
 error_code=case when p_provider is not null then null else left(p_error,250) end,lease_until=null
 where token=p_token and status in ('sending','failed','review') returning * into d;
 if not found then return false;end if;
 if p_provider is null then perform private.nte_service_email_failure(d);
 else perform private.nte_service_email_event(d,'Served NTE email accepted by provider');end if;
 return true;
end $$;

create function private.dispatch_nte_service_emails() returns void
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails; t uuid;
begin
 if not exists(select 1 from private.nte_service_email_settings where singleton and enabled) then return;end if;
 for d in update private.nte_service_emails set status='failed',error_code='Delivery not confirmed; HR may retry safely within the retry window',lease_until=null
 where status='sending' and lease_until<now() returning * loop perform private.nte_service_email_failure(d);end loop;
 for d in select * from private.nte_service_emails where status='queued' and (lease_until is null or lease_until<now()) order by created_at limit 5 for update skip locked loop
  if d.provider_attempt_at<now()-interval '23 hours' then
   update private.nte_service_emails set status='review',error_code='Provider acceptance is uncertain and the safe retry window ended. Check provider history; do not resend.' where id=d.id returning * into d;
   perform private.nte_service_email_failure(d);continue;
  end if;
  if d.attempts>=3 and d.provider_attempt_at is null then
   update private.nte_service_emails set status='failed',error_code='Email worker could not be reached. HR may retry.' where id=d.id returning * into d;
   perform private.nte_service_email_failure(d);continue;
  end if;
  t:=gen_random_uuid();
  update private.nte_service_emails set token=t,lease_until=now()+interval '5 minutes',attempted_at=now(),attempts=attempts+1 where id=d.id;
  perform net.http_post(url:='https://hris.thenextperience.com/api/nte-service-email',body:=jsonb_build_object('token',t),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=60000);
 end loop;
end $$;

create function public.retry_nte_service_email(p_nte_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails; recipients jsonb;
begin
 if auth.uid() is null or not private.can_issue_nte() or not private.can_view_nte(p_nte_id)
 or exists(select 1 from public.ntes where id=p_nte_id and recipient_employee_id=public.current_hris_user_id()) then raise exception 'Only authorized HR/Admin may retry this email' using errcode='42501';end if;
 select * into d from private.nte_service_emails where nte_id=p_nte_id for update;
 if not found or d.status not in ('failed','review') then raise exception 'Only a failed service email can be retried';end if;
 if d.provider_attempt_at<now()-interval '23 hours' then raise exception 'Safe retry window ended. Check provider history before any further action; automatic resend is blocked to prevent a duplicate.';end if;
 if d.provider_attempt_at is null then
  select private.nte_service_recipients(recipient_employee_id) into recipients from public.ntes where id=p_nte_id;
  if nullif(recipients->>'routingError','') is not null then raise exception '%',recipients->>'routingError';end if;
  -- Routing corrections are allowed before any provider attempt; preserve the
  -- original service date/document and any already rendered PDF bytes.
  update private.nte_service_emails set snapshot=snapshot||(recipients-'firstName'),
   payload=case when payload is null then null else payload||jsonb_build_object('to',recipients->'to','cc',recipients->'cc') end
  where id=d.id;
 end if;
 update private.nte_service_emails set status='queued',token=null,lease_until=null,error_code=null where id=d.id returning * into d;
 -- New dispatch attempts remain monotonic for activity-log deduplication.
 perform private.nte_event(d.nte_id,'Served NTE email retry requested',jsonb_build_object('serviceEmail',true,'status','queued','to',d.snapshot->'to','cc',d.snapshot->'cc'));
 -- A manual retry is itself authorized even if earlier worker reachability
 -- failures exceeded the automatic dispatch limit.
 update private.nte_service_emails set lease_until=now()+interval '5 minutes',token=gen_random_uuid(),attempted_at=now(),attempts=attempts+1 where id=d.id returning * into d;
 perform net.http_post(url:='https://hris.thenextperience.com/api/nte-service-email',body:=jsonb_build_object('token',d.token),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=60000);
end $$;

create function public.get_nte_service_email(p_nte_id uuid,p_include_pdf boolean default false) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d private.nte_service_emails; is_employee boolean; can_retry boolean;
begin
 if auth.uid() is null or not private.can_view_nte(p_nte_id) then raise exception 'NTE unavailable' using errcode='42501';end if;
 select recipient_employee_id=public.current_hris_user_id() into is_employee from public.ntes where id=p_nte_id;
 select * into d from private.nte_service_emails where nte_id=p_nte_id;
 if not found then return null;end if;
 can_retry:=not is_employee and private.can_issue_nte() and d.status in ('failed','review') and (d.provider_attempt_at is null or d.provider_attempt_at>=now()-interval '23 hours');
 return jsonb_build_object('status',d.status,'servedAt',d.snapshot->'servedAt','sentAt',d.sent_at,
 'attemptedAt',d.attempted_at,'to',d.snapshot->'to','cc',case when is_employee then null else d.snapshot->'cc' end,
 'error',case when is_employee then null else d.error_code end,'canRetry',can_retry,
 'hasPdf',d.pdf_hash is not null,'pdfSha256',d.pdf_hash,'attachment',case when p_include_pdf then d.payload->'attachments'->0 else null end);
end $$;

revoke all on function private.nte_service_recipients(uuid),private.nte_service_email_event(private.nte_service_emails,text),private.nte_service_email_failure(private.nte_service_emails),private.queue_nte_service_email(),private.dispatch_nte_service_emails() from public,anon,authenticated;
revoke all on function public.claim_nte_service_email(uuid),public.prepare_nte_service_email(uuid,jsonb,text),public.begin_nte_service_email_send(uuid),public.finish_nte_service_email(uuid,text,text) from public,anon,authenticated;
grant execute on function public.claim_nte_service_email(uuid),public.prepare_nte_service_email(uuid,jsonb,text),public.begin_nte_service_email_send(uuid),public.finish_nte_service_email(uuid,text,text) to service_role;
revoke all on function public.get_nte_service_email(uuid,boolean),public.retry_nte_service_email(uuid) from public,anon;
grant execute on function public.get_nte_service_email(uuid,boolean),public.retry_nte_service_email(uuid) to authenticated;

-- Replace issuance emails with service emails. Other reminder types continue.
drop trigger if exists nte_issue_email on public.ntes;
update private.nte_email_deliveries set status='cancelled',error_code='Replaced by email upon documented service' where kind='issued' and status in ('queued','failed');
select cron.schedule('nte-service-email','* * * * *','select private.dispatch_nte_service_emails();');
