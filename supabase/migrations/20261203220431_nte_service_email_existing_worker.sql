-- Reuse the existing notification function to stay within the hosting function limit.
create or replace function private.dispatch_nte_service_emails() returns void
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
  perform net.http_post(url:='https://hris.thenextperience.com/api/cron/approval-reminders',body:=jsonb_build_object('kind','nte-service','token',t),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=60000);
 end loop;
end $$;

create or replace function public.retry_nte_service_email(p_nte_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare d private.nte_service_emails; recipients jsonb;
begin
 if auth.uid() is null or not private.can_issue_nte() or not private.can_view_nte(p_nte_id)
 or exists(select 1 from public.ntes where id=p_nte_id and recipient_employee_id=public.current_hris_user_id()) then raise exception 'Only authorized HR/Admin may retry this email' using errcode='42501';end if;
 if not exists(select 1 from private.nte_service_email_settings where singleton and enabled) then raise exception 'Service email delivery is temporarily paused';end if;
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
 perform net.http_post(url:='https://hris.thenextperience.com/api/cron/approval-reminders',body:=jsonb_build_object('kind','nte-service','token',d.token),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=60000);
end $$;

create policy nte_service_email_settings_no_direct_access on private.nte_service_email_settings for all to public using(false) with check(false);
create policy nte_service_emails_no_direct_access on private.nte_service_emails for all to public using(false) with check(false);
