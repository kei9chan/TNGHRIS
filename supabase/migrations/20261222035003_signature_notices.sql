-- Resolve the actual signer from the current HRIS records. A request ID is either
-- an ordinary acknowledgment ID or the immutable ID of one HR release decision.
create function private.signature_target(request_id uuid)
returns table(recipient uuid,form_id uuid,is_supplement boolean,again boolean)
language sql stable security definer set search_path='' as $$
  select a.employee_id,a.id,false,exists(
    select 1 from private.loan_acknowledgments old_form
     where old_form.debt_id=a.debt_id and old_form.employee_id=a.employee_id
       and old_form.version<a.version and old_form.state='Acknowledged')
  from private.loan_acknowledgments a join public.payroll_debts d on a.debt_id=d.id and a.employee_id=d.employee_id
  join public.hris_users h on h.id=d.employee_id
  join public.payroll_access_scopes s on s.id=d.scope_id and s.business_unit_id=h.business_unit_id and s.kind='business_unit'
  where a.id=request_id and a.state='Pending' and a.signature is null and lower(h.status)='active'
    and h.auth_user_id is not null and d.debt_kind in ('existing_loan','previous_debt')
    and d.status not in ('Cancelled','Rejected','Completed','Paid or closed','Paused')
    and not exists(select 1 from private.loan_acknowledgments b where b.debt_id=d.id and b.version>a.version)
    and (private.loan_agency(d.debt_source) is not null or
      (coalesce((private.loan_identity(d,a.id)->>'canSign')::boolean,false) and
       not exists(select 1 from private.supplement_assignments q join private.loan_acknowledgments prior
         on prior.id=q.original_id where prior.debt_id=d.id)))
  union all
  select a.employee_id,a.id,true,true
  from private.supplement_decisions e
  join private.supplement_assignments q on q.original_id=e.original_id
  join private.supplement_decisions v on v.original_id=e.original_id and v.supplement_id=e.supplement_id
    and v.step=e.step-1 and v.action='verified' and v.actor=q.assignee and v.packet=e.packet
  join private.company_supplements su on su.id=e.supplement_id and su.original_id=e.original_id
  join private.loan_acknowledgments a on a.id=e.original_id and a.debt_id=su.debt_id
  join public.payroll_debts d on d.id=a.debt_id and d.employee_id=a.employee_id
  join public.hris_users h on h.id=d.employee_id
  join public.payroll_access_scopes s on s.id=d.scope_id and s.business_unit_id=h.business_unit_id and s.kind='business_unit'
  join public.hris_users f on f.id=q.assignee and f.auth_user_id is not null and lower(f.status)='active'
  where e.id=request_id and e.action='issued' and e.signature is not null
    and e.actor<>a.employee_id and e.actor<>q.assignee and q.assignee<>a.employee_id
    and q.assignee=private.loan_role(d.scope_id,'finance') and private.workflow_user_has_role(f.id,'Finance Staff')
    and h.auth_user_id is not null and lower(h.status)='active' and a.state='Acknowledged'
    and d.status in ('Draft','Returned for correction') and d.debt_source='Company Loan'
    and (e.packet->'schedule'->0->>'date')::date >= (now() at time zone 'Asia/Manila')::date
    and e.packet->>'employee'=h.full_name and e.packet->>'basis'=su.basis
    and not exists(select 1 from private.loan_acknowledgments b where b.debt_id=d.id and b.version>a.version)
    and not exists(select 1 from private.company_supplements newer where newer.debt_id=d.id and newer.revision>su.revision)
    and not exists(select 1 from private.supplement_decisions later where later.original_id=e.original_id and later.step>e.step)
    and su.basis=private.supplement_basis(d,a)
$$;
revoke all on function private.signature_target(uuid) from public,anon,authenticated;

-- Keep the existing daily event key for ordinary forms (including manual reminders).
-- An HR release has its own ID, so an approved reissue cannot collide with a previous one.
create function private.queue_signature_request(request_id uuid,employee uuid,supplement boolean)
returns void language plpgsql security definer set search_path='' as $$
declare
  today date:=(now() at time zone 'Asia/Manila')::date;
  key text:=(case when supplement then 'supplement-sign:' else 'loan-ack:' end)||request_id||':'||today;
begin
  if exists(select 1 from telegram_private.accounts where user_id=employee and chat_id>0)
    and not exists(select 1 from telegram_private.jobs j where j.user_id=employee and j.event_key=key)
  then
    perform telegram_private.enqueue(employee,'loan_ack',key,request_id,'/dashboard');
  end if;
end $$;
revoke all on function private.queue_signature_request(uuid,uuid,boolean) from public,anon,authenticated;

-- Phase 3 already inserts an employee notification at HR release. Personalize just that
-- notification and route it to the same private reminder channel as other signatures.
create function private.released_signature_inbox() returns trigger
language plpgsql security definer set search_path='' as $$
declare event_id uuid:=split_part(new.dedupe_key,':',2)::uuid; target record;
begin
  select * into target from private.signature_target(event_id);
  if not found or not target.is_supplement or target.recipient::text<>new.user_id
    or new.link is distinct from '/loan-acknowledgments/'||target.form_id||'#supplement' then
    raise exception 'The released supplement is unavailable to this recipient.';
  end if;
  new.title:='New signature needed for your loan';
  new.message:='Please review and sign the approved loan supplement. Your original acknowledgment stays on file. If anything is incorrect, report it to Finance before signing.';
  perform private.queue_signature_request(event_id,target.recipient,true);
  return new;
end $$;
revoke all on function private.released_signature_inbox() from public,anon,authenticated;
create trigger released_signature_inbox before insert on public.notifications for each row
  when (new.dedupe_key like 'supplement-decision:%' and new.link like '/loan-acknowledgments/%#supplement')
  execute function private.released_signature_inbox();

-- The inbox normally enqueues a generic message. For these links, only send the
-- dedicated loan message. Resolve manual and scheduled jobs against the same form.
create function telegram_private.prepare_signature_job() returns trigger
language plpgsql security definer set search_path='' as $$
declare target record;
begin
  if new.category='general' then
    if exists(select 1 from public.notifications n where n.user_id=new.user_id::text
      and n.id::text=split_part(new.event_key,':',2) and n.link=new.path
      and (n.dedupe_key like 'signature-form:%' or n.dedupe_key like 'supplement-decision:%')) then return null;end if;
    return new;
  end if;
  select * into target from private.signature_target(new.entity_id);
  if not found or target.recipient is distinct from new.user_id or new.chat_id is null or new.chat_id<=0 then return null;end if;
  new.path:='/loan-acknowledgments/'||target.form_id||case when target.is_supplement then '#supplement' else '' end;
  new.payload:=jsonb_build_object('again',target.again,'supplement',target.is_supplement);
  return new;
end $$;
revoke all on function telegram_private.prepare_signature_job() from public,anon,authenticated;
create trigger signature_job before insert on telegram_private.jobs for each row
  when (new.category='loan_ack' or (new.category='general' and new.event_key like 'notification:%'
    and new.path like '/loan-acknowledgments/%')) execute function telegram_private.prepare_signature_job();

create function private.notify_signature_request(request_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare target record;
begin
  select * into target from private.signature_target(request_id);
  if not found then return false;end if;
  if not target.is_supplement then
    insert into public.notifications(user_id,type,title,message,link,dedupe_key)
    values(target.recipient::text,'GENERAL',
      case when target.again then 'New signature needed for your loan' else 'Loan acknowledgment ready to sign' end,
      case when target.again then 'Please review and sign the revised acknowledgment. Your earlier signed copy remains on file. Report any discrepancy to Finance before signing.'
        else 'Please review your loan details and sign the acknowledgment in HRIS. If anything is incorrect, report it to Finance before signing.' end,
      '/loan-acknowledgments/'||target.form_id,'signature-form:'||request_id)
    on conflict(user_id,dedupe_key) do nothing;
  end if;
  perform private.queue_signature_request(request_id,target.recipient,target.is_supplement);
  return true;
end $$;
revoke all on function private.notify_signature_request(uuid) from public,anon,authenticated;

-- New acknowledgments can precede the evidence review in the same import. At commit,
-- send only the last actionable version. Catch up on the morning run if delivery fails.
create function private.signature_ready() returns trigger language plpgsql security definer set search_path='' as $$
declare current_form uuid;
begin
  select id into current_form from private.loan_acknowledgments where debt_id=new.debt_id order by version desc limit 1;
  if current_form is not null then perform private.notify_signature_request(current_form);end if;
  return null;
exception when others then
  raise warning 'Signature alert deferred to the next reminder cycle (%)',sqlstate;
  return null;
end $$;
revoke all on function private.signature_ready() from public,anon,authenticated;
create constraint trigger signature_created after insert on private.loan_acknowledgments
  deferrable initially deferred for each row when(new.state='Pending') execute function private.signature_ready();
create constraint trigger signature_verified after insert on private.loan_party_reviews
  deferrable initially deferred for each row when(new.verified) execute function private.signature_ready();

-- These two internal hooks are the application's existing loan-only slots in the
-- Telegram scheduler and delivery chain. Leave all other categories on their current path.
create or replace function telegram_private.schedule_alerts_before_theft() returns void
language plpgsql security definer set search_path='' as $$
declare request_id uuid; local_now timestamp:=now() at time zone 'Asia/Manila';
begin
  perform telegram_private.schedule_alerts_before_loan_ack();
  if local_now::time<time '08:00' or local_now::time>=time '12:00' then return;end if;
  for request_id in
    select a.id from private.loan_acknowledgments a where a.state='Pending'
      and not exists(select 1 from private.loan_acknowledgments newer where newer.debt_id=a.debt_id and newer.version>a.version)
    union all
    select e.id from private.supplement_decisions e where e.action='issued'
      and not exists(select 1 from private.supplement_decisions newer where newer.original_id=e.original_id and newer.step>e.step)
  loop
    begin
      perform private.notify_signature_request(request_id);
    exception when others then
      raise warning 'Unable to queue a signature reminder (%)',sqlstate;
    end;
  end loop;
end $$;
create or replace function telegram_private.deliverable_before_theft(j telegram_private.jobs)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if j.category='loan_ack' then
    return exists(select 1 from private.signature_target(j.entity_id) t
      join telegram_private.accounts c on c.user_id=t.recipient
      where t.recipient=j.user_id and c.chat_id=j.chat_id and c.chat_id>0
       and j.path in ('/dashboard','/loan-acknowledgments/'||t.form_id||case when t.is_supplement then '#supplement' else '' end));
  end if;
  return telegram_private.deliverable_before_loan_ack(j);
end $$;
revoke all on function telegram_private.schedule_alerts_before_theft(),telegram_private.deliverable_before_theft(telegram_private.jobs)
  from public,anon,authenticated;
