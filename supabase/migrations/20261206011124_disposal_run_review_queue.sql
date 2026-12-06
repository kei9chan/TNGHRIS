-- Keep the first count exception until a reviewer makes a decision, even if later
-- deliveries change the current reconciliation. A staff bag flag remains separate.
create table disposal.run_review_tasks (
  run_id uuid primary key references disposal.checks(id),
  check_at timestamptz,
  opened_at timestamptz,
  first_result jsonb,
  resolved_at timestamptz
);
alter table disposal.run_review_tasks enable row level security;
revoke all on disposal.run_review_tasks from public, anon, authenticated;
create index disposal_due_run_reviews on disposal.run_review_tasks(check_at) where check_at is not null;
create index disposal_review_navigation on disposal.checks(unit_id, finished_at desc, id desc)
  where stage = 'submitted' and camera_enabled;

create function disposal.schedule_run_review() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.stage = 'submitted' and new.camera_enabled then
    insert into disposal.run_review_tasks(run_id,check_at)
    values(new.id,new.finished_at + make_interval(mins => new.match_minutes))
    on conflict(run_id) do update set check_at = excluded.check_at;
  end if;
  return null;
end $$;
create trigger schedule_disposal_run_review after insert or update of stage, actual_at, finished_at on disposal.checks
for each row execute function disposal.schedule_run_review();
insert into disposal.run_review_tasks(run_id,check_at)
select id, finished_at + make_interval(mins => match_minutes) from disposal.checks where stage='submitted' and camera_enabled;

create function disposal.recheck_event_runs() returns trigger
language plpgsql security definer set search_path = '' as $$
declare prior uuid;
begin
  if tg_op = 'UPDATE' then prior := old.run_id; end if;
  update disposal.run_review_tasks t
  set check_at = greatest(now(), c.finished_at + make_interval(mins => c.match_minutes))
  from disposal.checks c where c.id=t.run_id and t.check_at is null and t.opened_at is null
   and c.exit_id = new.exit_id and c.generation = new.generation and c.stream = new.stream
   and (c.id in (prior,new.run_id) or (c.actual_at <= new.until_time + make_interval(mins => c.match_minutes)
        and c.finished_at >= new.captured - make_interval(mins => c.match_minutes)));
  return null;
end $$;
create trigger recheck_disposal_event after insert or update of run_id,disposition,review_quality,reviewed_count
on disposal.camera_events for each row execute function disposal.recheck_event_runs();

alter function disposal.camera_tick() rename to match_pending_crossings;
create function disposal.camera_tick() returns void language plpgsql security definer set search_path = '' as $$
declare task record; outcome jsonb;
begin
  perform disposal.match_pending_crossings();
  for task in select t.run_id,c as run from disposal.run_review_tasks t join disposal.checks c on c.id=t.run_id
    where t.check_at<=now() order by t.check_at limit 500 for update of t skip locked
  loop
    outcome := disposal.summary(task.run);
    if outcome->>'status' in ('mismatch','unverifiable') then
      update disposal.run_review_tasks set check_at=null,opened_at=coalesce(opened_at,clock_timestamp()),
        first_result=coalesce(first_result,outcome) where run_id=task.run_id;
    else
      update disposal.run_review_tasks set check_at=null where run_id=task.run_id;
    end if;
  end loop;
end $$;

create function disposal.resolve_run_review() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.run_id is not null and new.event_id is null and new.bag_id is null
     and new.action in ('verify_run_count','run_inconclusive','escalate') then
    update disposal.run_review_tasks set resolved_at=new.at_time,check_at=null,
      opened_at=coalesce(opened_at,new.at_time),first_result=coalesce(first_result,new.info->'previous')
      where run_id=new.run_id and (first_result is not null or new.info->'previous'->>'status' in ('mismatch','unverifiable'));
  end if;
  return null;
end $$;
create trigger resolve_disposal_run_review after insert on disposal.reviews for each row execute function disposal.resolve_run_review();

create function disposal.review_queue(p_unit uuid,p_test boolean,p_before timestamptz,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare who uuid := operations_private.actor(); result jsonb;
begin
  if p_unit is null or not disposal.in_unit(who,p_unit) or not operations_private.manager(p_unit) then
    raise exception 'BU reviewer access required' using errcode='42501';
  end if;
  if (p_before is null) <> (p_id is null) then raise exception 'Incomplete review cursor'; end if;
  with page as materialized (
    select c as run,t.first_result,t.opened_at,t.resolved_at,c.finished_at,c.id
    from disposal.checks c join disposal.run_review_tasks t on c.id=t.run_id
    where c.unit_id=p_unit and c.stage='submitted' and c.camera_enabled and (c.stream='test')=p_test
    and (p_before is null or (c.finished_at,c.id)<(p_before,p_id))
    and ((t.opened_at is not null and t.resolved_at is null) or exists (
      select 1 from disposal.bag_marks m where m.run_id=c.id and m.active and m.kind='flagged'
      and not exists(select 1 from disposal.reviews v where v.bag_id=m.id and v.action in('opening_verified','opening_inconclusive'))
    ))
    order by c.finished_at desc,c.id desc limit 26
  ), shown as (select * from page order by finished_at desc,id desc limit 25)
  select jsonb_build_object('more',(select count(*)>25 from page),'items',coalesce((
    select jsonb_agg(jsonb_build_object('run',disposal.run_json(s.run,who),
      'open_count',s.opened_at is not null and s.resolved_at is null,'opened_at',s.opened_at,
      'initial_status',s.first_result->>'status','initial_observed',s.first_result->'observed')
      order by s.finished_at desc,s.id desc) from shown s),'[]'::jsonb)) into result;
  return result;
end $$;
create function public.ops_disposal_review_queue(p_unit uuid,p_test boolean,p_before timestamptz,p_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$ select disposal.review_queue(p_unit,p_test,p_before,p_id) $$;
revoke all on function disposal.schedule_run_review(),disposal.recheck_event_runs(),disposal.camera_tick(),disposal.resolve_run_review(),
  disposal.review_queue(uuid,boolean,timestamptz,uuid),public.ops_disposal_review_queue(uuid,boolean,timestamptz,uuid)
  from public,anon,authenticated;
grant execute on function disposal.review_queue(uuid,boolean,timestamptz,uuid),public.ops_disposal_review_queue(uuid,boolean,timestamptz,uuid) to authenticated;
