-- One original delivery per employee-specific case. Authorized resends have independent send keys.
alter table private.nte_service_emails drop constraint nte_service_emails_nte_id_key,
 add column original_id uuid references private.nte_service_emails(id), add column requested_by uuid references public.hris_users(id),
 add column resend_reason text, add column provider_state text check(provider_state in ('delivered','bounced')),
 add column provider_reason text;
create unique index nte_service_one_original on private.nte_service_emails(nte_id) where original_id is null;
create index nte_service_mail_case on private.nte_service_emails(nte_id,created_at);
drop trigger nte_service_email on private.nte_receipts;
drop function private.queue_nte_service_email();
create or replace function private.nte_service_recipients(p_employee uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare e public.hris_users; head_id uuid; candidates uuid[]; head_email text;
 cfg private.nte_service_email_settings; copies text[]; problem text; bod_email text;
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
 select lower(trim(h.email)) into bod_email from private.nte_followup_recipients f join public.hris_users h on lower(trim(h.email))=lower(trim(f.copy_email))
 where f.singleton and h.status='Active' and exists(select from public.user_roles ur where ur.user_id=h.id and ur.is_active and ur.role_id='Board of Director') limit 1;
 if bod_email is null then problem:=coalesce(problem,'Designated BOD recipient is missing or inactive');end if;
 if nullif(trim(e.first_name),'') is null or nullif(trim(e.last_name),'') is null then problem:=coalesce(problem,'Employee first or last name is missing');end if;
 if coalesce(e.email,'') !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then problem:=coalesce(problem,'Employee registered email is missing or invalid');end if;
 if coalesce(head_email,'') !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then problem:=coalesce(problem,'Department/reporting head email is missing or invalid');end if;
 if coalesce(cfg.hr_email,'') !~ '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$' then problem:=coalesce(problem,'Designated HR email is missing or invalid');end if;
 select coalesce(array_agg(x order by x),'{}') into copies from (
 select distinct lower(trim(x)) x from unnest(array[head_email,cfg.hr_email,bod_email]) x
 where nullif(trim(x),'') is not null and lower(trim(x))<>lower(trim(e.email))) q;
 return jsonb_build_object('firstName',e.first_name,'lastName',e.last_name,'replyTo',lower(trim(cfg.hr_email)),'to',jsonb_build_array(lower(trim(e.email))),
 'cc',to_jsonb(copies),'headId',head_id,'routingError',problem);
end $$;

create function public.complete_nte_service(p_nte_id uuid,p_attempt uuid) returns void language plpgsql security definer set search_path='' as $$
declare n public.ntes; a private.nte_service_attempts; f private.nte_formal_service; actor uuid:=public.current_hris_user_id();
 route jsonb; ref text; d private.nte_service_emails; bu text;
begin
 n:=private.nte_staff_case(p_nte_id);
 select * into strict a from private.nte_service_attempts where id=p_attempt and nte_id=n.id and version=coalesce(n.approval_version,1);
 select * into strict f from private.nte_formal_service where nte_id=n.id for update;
 if f.completed_at is not null then
  if f.completed_attempt=p_attempt then return;end if;
  raise exception 'This case was already marked served';
 end if;
 if a.outcome not in ('documented','signed','refused_signature','refused_copy','courier_received') and not
 (a.outcome='external_ack' and a.source='Electronic receipt reviewed by HR' and f.required_at=a.entered_at) then raise exception 'Record delivery or review the tender and refusal before marking served';end if;
 if a.outcome in ('refused_signature','refused_copy') and private.nte_service_mode(actor)<>'manager' then raise exception 'An HR manager must review this refusal';end if;
 perform private.establish_nte_receipt(n,a.actual_at,actor,'Documented service','Recorded by HR: '||a.outcome);
 update private.nte_formal_service set completed_at=clock_timestamp(),completed_by=actor,completed_attempt=a.id where nte_id=n.id;
 perform private.nte_event(n.id,'HR marked NTE served',jsonb_build_object('attemptId',a.id,'outcome',a.outcome,'actualAt',a.actual_at,'version',a.version));
 ref:=private.nte_reference(n); route:=private.nte_service_recipients(n.recipient_employee_id);
 select b.name into bu from public.incident_reports i join public.business_units b on b.id=i.business_unit_id where i.id=n.incident_report_id;
 insert into private.nte_service_emails(nte_id,snapshot) values(n.id,route||jsonb_build_object('nteId',n.id,'number',ref,'html',n.body,
 'subject','NOTICE TO EXPLAIN: '||ref||' | '||upper(coalesce(route->>'lastName',''))||', '||upper(coalesce(route->>'firstName','')),
 'businessUnit',coalesce(bu,'TNG'),'servedAt',a.actual_at,'approvalVersion',a.version,'employeeId',n.recipient_employee_id))
 on conflict(nte_id) where original_id is null do nothing returning * into d;
 if found then perform private.nte_service_email_event(d,'Served NTE email queued');end if;
end $$;

create or replace function public.claim_nte_service_email(p_token uuid) returns jsonb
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
 return jsonb_build_object('id',d.id,'snapshot',d.snapshot,'payload',d.payload,'archivedPdf',case when d.payload is null then (select pdf from private.nte_document_archive where nte_id=d.nte_id and version=coalesce((d.snapshot->>'approvalVersion')::int,1)) end);
end $$;
create or replace function public.prepare_nte_service_email(p_token uuid,p_payload jsonb,p_pdf_hash text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails;
begin
 select * into d from private.nte_service_emails where token=p_token and status='sending' and lease_until>now() for update;
 if not found then return null;end if;
 if d.payload is not null then return d.payload;end if;
 if d.provider_attempt_at is not null then raise exception 'Cannot replace attempted email';end if;
 if p_payload->'to' is distinct from d.snapshot->'to' or p_payload->'cc' is distinct from d.snapshot->'cc'
 or p_payload->>'subject' is distinct from coalesce(d.snapshot->>'subject','Confidential | Notice to Explain')
 or (d.snapshot ? 'replyTo' and p_payload->>'reply_to' is distinct from d.snapshot->>'replyTo')
 or jsonb_array_length(p_payload->'attachments')<>1 or coalesce(p_payload->'attachments'->0->>'content','') not like 'JVBERi0%'
 or p_pdf_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid served email payload';end if;
 perform public.archive_nte_pdf(d.nte_id,coalesce((d.snapshot->>'approvalVersion')::int,1),p_payload->'attachments'->0->>'content');
 -- Use the first archived bytes even if the employee downloaded while the worker rendered.
 select jsonb_set(p_payload,'{attachments,0,content}',to_jsonb(a.pdf)),a.sha256 into p_payload,p_pdf_hash
 from private.nte_document_archive a where a.nte_id=d.nte_id and a.version=coalesce((d.snapshot->>'approvalVersion')::int,1);
 update private.nte_service_emails set payload=p_payload,pdf_hash=p_pdf_hash where id=d.id;
 return p_payload;
end $$;
create or replace function private.nte_service_email_event(d private.nte_service_emails,p_event text) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform private.nte_event(d.nte_id,p_event,jsonb_build_object('serviceEmail',true,'deliveryId',d.id,
 'status',coalesce(d.provider_state,d.status),'subject',coalesce(d.payload->>'subject',d.snapshot->>'subject','Confidential | Notice to Explain'),'originalId',d.original_id,'to',d.snapshot->'to','cc',d.snapshot->'cc','servedAt',d.snapshot->'servedAt',
 'attemptedAt',d.attempted_at,'sentAt',d.sent_at,'providerId',d.provider_id,'pdfSha256',d.pdf_hash,'error',d.error_code),
 d.id||':'||p_event||':'||d.attempts);
end $$;
create or replace function public.get_nte_service_email(p_nte_id uuid,p_include_pdf boolean default false) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d private.nte_service_emails; is_employee boolean; can_retry boolean;
begin
 if auth.uid() is null or not private.can_view_nte(p_nte_id) then raise exception 'NTE unavailable' using errcode='42501';end if;
 select recipient_employee_id=public.current_hris_user_id() into is_employee from public.ntes where id=p_nte_id;
 select * into d from private.nte_service_emails where nte_id=p_nte_id and original_id is null;
 if not found then return null;end if;
 can_retry:=not is_employee and private.can_issue_nte() and d.status in ('failed','review') and (d.provider_attempt_at is null or d.provider_attempt_at>=now()-interval '23 hours');
 return jsonb_build_object('id',d.id,'status',coalesce(d.provider_state,d.status),'subject',coalesce(d.payload->>'subject',d.snapshot->>'subject','Confidential | Notice to Explain'),'providerId',case when not is_employee then d.provider_id end,'servedAt',d.snapshot->'servedAt','sentAt',d.sent_at,
 'attemptedAt',d.attempted_at,'to',d.snapshot->'to','cc',case when is_employee then null else d.snapshot->'cc' end,
 'error',case when is_employee then null else coalesce(d.provider_reason,d.error_code) end,
 'canResend',not is_employee and private.can_issue_nte() and d.status='sent' and d.pdf_hash is not null,
 'history',case when not is_employee then (select jsonb_agg(jsonb_build_object('id',x.id,'subject',coalesce(x.payload->>'subject',x.snapshot->>'subject','Confidential | Notice to Explain'),
 'to',x.snapshot->'to','cc',x.snapshot->'cc','sentAt',x.sent_at,'providerId',x.provider_id,'status',coalesce(x.provider_state,x.status),'reason',coalesce(x.provider_reason,x.error_code),
 'attachment',x.payload->'attachments'->0->>'filename','sha256',x.pdf_hash,'resend',x.original_id is not null,'requestedBy',u.full_name,'resendReason',x.resend_reason)
 order by x.created_at) from private.nte_service_emails x left join public.hris_users u on u.id=x.requested_by where x.nte_id=p_nte_id) end,'canRetry',can_retry,
 'hasPdf',d.pdf_hash is not null,'pdfSha256',d.pdf_hash,'attachment',case when p_include_pdf then d.payload->'attachments'->0 else null end);
end $$;
create or replace function public.retry_nte_service_email(p_nte_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails; recipients jsonb;
begin
 if auth.uid() is null or not private.can_issue_nte() or not private.can_view_nte(p_nte_id)
 or exists(select 1 from public.ntes where id=p_nte_id and recipient_employee_id=public.current_hris_user_id()) then raise exception 'Only authorized HR/Admin may retry this email' using errcode='42501';end if;
 if not exists(select 1 from private.nte_service_email_settings where singleton and enabled) then raise exception 'Service email delivery is temporarily paused';end if;
 select * into d from private.nte_service_emails where nte_id=p_nte_id and original_id is null for update;
 if not found or d.status not in ('failed','review') then raise exception 'Only a failed service email can be retried';end if;
 if d.provider_attempt_at<now()-interval '23 hours' then raise exception 'Safe retry window ended. Check provider history before any further action; automatic resend is blocked to prevent a duplicate.';end if;
 if d.provider_attempt_at is null then
  select private.nte_service_recipients(recipient_employee_id) into recipients from public.ntes where id=p_nte_id;
  if nullif(recipients->>'routingError','') is not null then raise exception '%',recipients->>'routingError';end if;
  -- Routing corrections are allowed before any provider attempt; preserve the
  -- original service date/document and any already rendered PDF bytes.
  if d.snapshot ? 'subject' and d.payload is null and (nullif(d.snapshot->>'firstName','') is null or nullif(d.snapshot->>'lastName','') is null) then
   update private.nte_service_emails set snapshot=snapshot||jsonb_build_object('firstName',recipients->'firstName','lastName',recipients->'lastName','subject','NOTICE TO EXPLAIN: '||(snapshot->>'number')||' | '||upper(recipients->>'lastName')||', '||upper(recipients->>'firstName')) where id=d.id;
  end if;
  update private.nte_service_emails set snapshot=snapshot||(recipients-'firstName'-'lastName'),
   payload=case when payload is null then null else payload||jsonb_build_object('to',recipients->'to','cc',recipients->'cc') || case when snapshot ? 'subject' then jsonb_build_object('reply_to',recipients->'replyTo') else '{}'::jsonb end end
  where id=d.id;
 end if;
 update private.nte_service_emails set status='queued',token=null,lease_until=null,error_code=null where id=d.id returning * into d;
 -- New dispatch attempts remain monotonic for activity-log deduplication.
 perform private.nte_event(d.nte_id,'Served NTE email retry requested',jsonb_build_object('serviceEmail',true,'status','queued','to',d.snapshot->'to','cc',d.snapshot->'cc'));
 -- A manual retry is itself authorized even if earlier worker reachability
 -- failures exceeded the automatic dispatch limit.
 update private.nte_service_emails set lease_until=now()+interval '5 minutes',token=gen_random_uuid(),attempted_at=now(),attempts=attempts+1 where id=d.id returning * into d;
 perform net.http_post(url:='https://hris.thenextperience.com/api/cron/approval-reminders',body:=jsonb_build_object('kind','nte-service','token',d.token),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=60000);
end $$;

create function public.resend_nte_copy(p_nte_id uuid,p_command uuid,p_reason text) returns uuid language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails; orig private.nte_service_emails; route jsonb; actor uuid:=public.current_hris_user_id();
begin
 if auth.uid() is null or not private.can_issue_nte() or not private.can_view_nte(p_nte_id) or exists(select from public.ntes where id=p_nte_id and recipient_employee_id=actor) then raise exception 'Only authorized HR may resend' using errcode='42501';end if;
 if nullif(trim(p_reason),'') is null or length(p_reason)>1000 or p_command is null then raise exception 'Enter the reason for this resend';end if;
 select * into strict orig from private.nte_service_emails where nte_id=p_nte_id and original_id is null for update;
 select * into d from private.nte_service_emails where id=p_command;
 if found then
  if d.original_id=orig.id and d.requested_by=actor then return d.id;end if;
  raise exception 'Resend reference already used';
 end if;
 if orig.status<>'sent' or orig.pdf_hash is null then raise exception 'The original copy has not been sent';end if;
 if exists(select from private.nte_service_emails where original_id=orig.id and status in ('queued','sending','review')) then raise exception 'An earlier resend is pending review or delivery';end if;
 select private.nte_service_recipients(recipient_employee_id) into route from public.ntes where id=p_nte_id;
 if route->>'routingError' is not null then raise exception '%',route->>'routingError';end if;
 insert into private.nte_service_emails(id,nte_id,original_id,snapshot,payload,pdf_hash,requested_by,resend_reason)
 values(p_command,p_nte_id,orig.id,orig.snapshot||(route-'firstName'-'lastName'),
 orig.payload||jsonb_build_object('to',route->'to','cc',route->'cc','reply_to',route->>'replyTo'),
 orig.pdf_hash,actor,trim(p_reason)) returning * into d;
 perform private.nte_service_email_event(d,'HR requested resend of served PDF');
 return d.id;
end $$;

create function public.update_nte_email_delivery(p_provider_id text,p_state text,p_reason text default null) returns void
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails;
begin
 if p_state not in ('delivered','bounced') or p_state is null then return;end if;
 update private.nte_service_emails set provider_state=p_state,provider_reason=left(p_reason,250)
 where provider_id=p_provider_id and status='sent' and provider_state is distinct from p_state and provider_state is distinct from 'bounced' returning * into d;
 if found then perform private.nte_service_email_event(d,'Email provider reported '||p_state);end if;
end $$;
revoke all on function public.complete_nte_service(uuid,uuid),public.resend_nte_copy(uuid,uuid,text),public.update_nte_email_delivery(text,text,text) from public,anon,authenticated;
grant execute on function public.complete_nte_service(uuid,uuid),public.resend_nte_copy(uuid,uuid,text) to authenticated;
grant execute on function public.update_nte_email_delivery(text,text,text) to service_role;

create function public.complete_nte_electronic_service(p_nte_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare n public.ntes; actor uuid:=public.current_hris_user_id(); receipt private.nte_receipts; entry uuid; reviewed timestamptz:=clock_timestamp();
begin
 n:=private.nte_staff_case(p_nte_id);
 if exists(select from private.nte_formal_service where nte_id=n.id and completed_at is not null) then return;end if;
 if exists(select from private.nte_formal_service where nte_id=n.id) then raise exception 'Complete the required formal service';end if;
 select * into strict receipt from private.nte_receipts where nte_id=n.id and method in ('Employee acknowledgment','Employee explanation','External acknowledgment');
 insert into private.nte_formal_service(nte_id,version,required_by,required_at) values(n.id,coalesce(n.approval_version,1),actor,reviewed);
 insert into private.nte_service_attempts(id,nte_id,version,employee_id,outcome,actual_at,entered_at,entered_by,server_name,location,notes,source)
 values(gen_random_uuid(),n.id,coalesce(n.approval_version,1),n.recipient_employee_id,'external_ack',receipt.received_at,reviewed,actor,(select full_name from public.hris_users where id=actor),'HRIS',receipt.proof,'Electronic receipt reviewed by HR') returning id into entry;
 perform public.complete_nte_service(n.id,entry);
end $$;
revoke all on function public.complete_nte_electronic_service(uuid) from public,anon; grant execute on function public.complete_nte_electronic_service(uuid) to authenticated;
create or replace function public.retry_nte_copy_delivery(p_delivery uuid) returns void
language plpgsql security definer set search_path='' as $$
declare p_nte_id uuid; d private.nte_service_emails; recipients jsonb;
begin
 select nte_id into strict p_nte_id from private.nte_service_emails where id=p_delivery;
 if auth.uid() is null or not private.can_issue_nte() or not private.can_view_nte(p_nte_id)
 or exists(select 1 from public.ntes where id=p_nte_id and recipient_employee_id=public.current_hris_user_id()) then raise exception 'Only authorized HR/Admin may retry this email' using errcode='42501';end if;
 if not exists(select 1 from private.nte_service_email_settings where singleton and enabled) then raise exception 'Service email delivery is temporarily paused';end if;
 select * into d from private.nte_service_emails where id=p_delivery for update;
 if not found or d.status not in ('failed','review') then raise exception 'Only a failed service email can be retried';end if;
 if d.provider_attempt_at<now()-interval '23 hours' then raise exception 'Safe retry window ended. Check provider history before any further action; automatic resend is blocked to prevent a duplicate.';end if;
 if d.provider_attempt_at is null then
  select private.nte_service_recipients(recipient_employee_id) into recipients from public.ntes where id=p_nte_id;
  if nullif(recipients->>'routingError','') is not null then raise exception '%',recipients->>'routingError';end if;
  -- Routing corrections are allowed before any provider attempt; preserve the
  -- original service date/document and any already rendered PDF bytes.
  update private.nte_service_emails set snapshot=snapshot||(recipients-'firstName'-'lastName'),
   payload=case when payload is null then null else payload||jsonb_build_object('to',recipients->'to','cc',recipients->'cc') || case when snapshot ? 'subject' then jsonb_build_object('reply_to',recipients->'replyTo') else '{}'::jsonb end end
  where id=d.id;
 end if;
 update private.nte_service_emails set status='queued',token=null,lease_until=null,error_code=null where id=d.id returning * into d;
 -- New dispatch attempts remain monotonic for activity-log deduplication.
 perform private.nte_event(d.nte_id,'Served NTE email retry requested',jsonb_build_object('serviceEmail',true,'status','queued','to',d.snapshot->'to','cc',d.snapshot->'cc'));
 -- A manual retry is itself authorized even if earlier worker reachability
 -- failures exceeded the automatic dispatch limit.
 update private.nte_service_emails set lease_until=now()+interval '5 minutes',token=gen_random_uuid(),attempted_at=now(),attempts=attempts+1 where id=d.id returning * into d;
 perform net.http_post(url:='https://hris.thenextperience.com/api/cron/approval-reminders',body:=jsonb_build_object('kind','nte-service','token',d.token),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=60000);
end $$;
revoke all on function public.retry_nte_copy_delivery(uuid) from public,anon; grant execute on function public.retry_nte_copy_delivery(uuid) to authenticated;
