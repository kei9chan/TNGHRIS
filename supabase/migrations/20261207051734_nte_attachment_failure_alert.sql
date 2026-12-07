create or replace function private.nte_service_email_failure(d private.nte_service_emails) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform private.nte_service_email_event(d,'Served NTE email needs HR attention');
 insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
 select distinct u.id::text,'GENERAL','NTE service email needs attention',
 case when d.provider_attempt_at is null and left(d.error_code,4)='pdf_'
 then 'HRIS could not create the PDF attachment. The email has not been sent. Open the NTE for the attachment status.'
 else 'The served NTE email was not confirmed sent. Open the NTE to review the status and retry when safe.' end,
 '/feedback/nte/'||d.nte_id,d.nte_id::text,d.id||':service-email-failed:'||d.attempts||':'||u.id
 from public.hris_users u join public.user_roles ur on ur.user_id=u.id and ur.is_active
 join public.roles r on r.id=ur.role_id and r.is_active
 where lower(u.status)='active' and not coalesce(u.is_duplicate,false) and ur.role_id in ('HR Manager','HR Staff','Admin')
 on conflict do nothing;
end $$;
