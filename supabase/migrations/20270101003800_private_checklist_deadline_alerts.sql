-- No default opt-in. Pin each approved recipient, rule and display label privately.
create table operations_private.checklist_deadline_channels (
  rule_id uuid primary key references operations_private.department_edge_rules(rule_id) on delete cascade,
  recipient uuid not null references public.hris_users(id),
  label text not null check (length(label) between 1 and 100 and label !~ '[[:cntrl:]]'),
  enabled_at timestamptz not null default now()
);
alter table operations_private.checklist_deadline_channels enable row level security;
revoke all on operations_private.checklist_deadline_channels from public,anon,authenticated;

-- Re-evaluate the live scope at enqueue and again before delivery or retry.
create function telegram_private.checklist_deadline_payload(who uuid, chat bigint, review_id uuid)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('label',c.label,'deadline',to_char(o.due_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))
  from operations_private.reviews r
  join public.ops_checklist_runs cr on cr.id=r.run_id and cr.business_unit_id=r.business_unit_id
  join public.ops_occurrences o on o.shared_run_id=cr.id and o.business_unit_id=r.business_unit_id
  join operations_private.department_edge_rules e on e.rule_id=o.rule_id and e.unit_id=o.business_unit_id
  join operations_private.checklist_deadline_channels c on c.rule_id=e.rule_id and c.recipient=e.recipient
  join telegram_private.accounts a on a.user_id=c.recipient and a.chat_id=chat and a.chat_id>0
  where r.id=review_id and c.recipient=who and r.state<>'Cancelled'
    and o.status not in ('Cancelled','Skipped') and o.due_at>=c.enabled_at and o.due_at<now()
    and o.due_at=coalesce(r.execution_due,r.original_due)
    and (cr.submitted_at is null or cr.submitted_at>o.due_at)
    and telegram_private.alert_mode(who)='all'
    and operations_private.member(who,e.unit_id) and operations_private.unit_lead(who,e.unit_id)
    and exists(select from public.ops_assignments x where x.checklist_run_id=cr.id and x.occurrence_id=o.id
               and x.status<>'Cancelled' and not x.accountability_trial)
    and not exists(select from operations_private.checklist_cases k where k.work_id=cr.id
                   and (k.test or k.cancelled or k.discarded_at is not null or k.decision='Excuse'))
$$;
revoke all on function telegram_private.checklist_deadline_payload(uuid,bigint,uuid) from public,anon,authenticated;

-- Reclassify the existing notification before batch_routine_insert runs.
-- The two review workers already deduplicate by recipient and shared review.
create function telegram_private.classify_checklist_deadline() returns trigger
language plpgsql security definer set search_path='' as $$
declare details jsonb;
begin
  if not exists (
    select from public.notifications n
    where n.user_id=new.user_id::text and n.dedupe_key='ops-review:work-overdue:'||new.entity_id
      and new.event_key='notification:'||n.id and n.link=new.path
  ) then return new; end if;
  details:=telegram_private.checklist_deadline_payload(new.user_id,new.chat_id,new.entity_id);
  if details is not null then
    new.category:='checklist_missed';
    new.event_key:='checklist-missed:'||new.entity_id;
    new.payload:=details;
  end if;
  return new;
end $$;
revoke all on function telegram_private.classify_checklist_deadline() from public,anon,authenticated;
create trigger alert_checklist_deadline before insert on telegram_private.jobs
for each row when (new.kind='notification' and new.category='operations_review' and new.entity_id is not null
  and new.path='/operations?view=Review&review='||new.entity_id)
execute function telegram_private.classify_checklist_deadline();

alter function telegram_private.deliverable(telegram_private.jobs) rename to deliverable_before_checklist_deadlines;
create function telegram_private.deliverable(j telegram_private.jobs) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if j.category='checklist_missed' then
    return coalesce(j.kind='notification' and j.event_key='checklist-missed:'||j.entity_id
      and j.path='/operations?view=Review&review='||j.entity_id
      and j.payload=telegram_private.checklist_deadline_payload(j.user_id,j.chat_id,j.entity_id),false);
  end if;
  return telegram_private.deliverable_before_checklist_deadlines(j);
end $$;
revoke all on function telegram_private.deliverable(telegram_private.jobs),
  telegram_private.deliverable_before_checklist_deadlines(telegram_private.jobs) from public,anon,authenticated;
