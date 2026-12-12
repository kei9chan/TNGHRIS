-- A request with no clock interval can be a distinct occurrence; the form's stable ID protects retries for those.
create or replace function private.prevent_repeat_ot_filing() returns trigger
language plpgsql security definer set search_path='' as $$
declare existing_id uuid;
begin
  if new.status not in ('Submitted','PendingGM') or new.start_time is null or new.end_time is null then return new; end if;
  if tg_op='UPDATE' and old.status<>'Draft' then return new; end if;
  -- The manual evidence guard takes this same employee/week lock before normalizing the times.
  perform pg_advisory_xact_lock(hashtextextended('ot-week:'||new.employee_id||':'||date_trunc('week',new.date)::date,0));
  select o.id into existing_id from public.ot_requests o
  where o.employee_id=new.employee_id and o.date=new.date and o.id<>new.id
    and o.status in ('Submitted','PendingGM','PendingBOD','Approved')
    and o.start_time=new.start_time and o.end_time=new.end_time
    and coalesce(o.end_date,o.date+case when o.end_time<o.start_time then 1 else 0 end)
        =coalesce(new.end_date,new.date+case when new.end_time<new.start_time then 1 else 0 end)
    and o.ot_type is not distinct from new.ot_type and o.paid_ot_type is not distinct from new.paid_ot_type
    and coalesce(o.requested_minutes,round(o.hours*60)::integer)=new.requested_minutes
    and coalesce(o.unpaid_break_minutes,0)=coalesce(new.unpaid_break_minutes,0)
    and lower(btrim(o.reason))=lower(btrim(new.reason))
    and coalesce(o.attachment_url,'')=coalesce(new.attachment_url,'')
  order by o.created_at,o.id limit 1;
  if found then
    raise exception 'This overtime request is already filed as OT-%. Open the existing request to check its status.',upper(left(existing_id::text,8)) using errcode='23505';
  end if;
  return new;
end $$;
revoke all on function private.prevent_repeat_ot_filing() from public,anon,authenticated;
create trigger b_prevent_repeat_ot_filing before insert or update of status on public.ot_requests
for each row execute function private.prevent_repeat_ot_filing();

-- Preserve the complete redundant record and its routing evidence during administrative reconciliation.
create table private.ot_duplicate_archive (
  duplicate_id uuid primary key,
  canonical_id uuid not null,
  archived_at timestamptz not null default now(),
  original_request jsonb not null,
  original_handoff jsonb,
  original_notifications jsonb not null,
  reason text not null
);
revoke all on private.ot_duplicate_archive from public,anon,authenticated;
