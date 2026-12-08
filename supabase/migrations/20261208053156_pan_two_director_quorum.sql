-- Eligible directors share one stage. Count documented decisions, never the roster size.
create function private.pan_board_votes(steps jsonb) returns integer
language sql immutable set search_path = '' as $$
  select count(distinct s->>'userId')::integer
  from jsonb_array_elements(steps) s
  where s->>'role' = 'Board of Director' and s->>'status' = 'Approved'
    and nullif(s->>'timestamp', '') is not null;
$$;

create or replace function private.pan_parallel_bod_steps(p_steps jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  steps jsonb := coalesce(p_steps, '[]');
  result jsonb := '[]';
  board_complete boolean := private.pan_board_votes(steps) >= 2;
  board_ready boolean;
  prior_open boolean := false;
  s jsonb;
begin
  if not board_complete then
    select steps || coalesce(jsonb_agg(jsonb_build_object(
      'id', 'bod-' || h.id, 'userId', h.id, 'name', h.full_name,
      'role', 'Board of Director', 'status', 'Waiting') order by h.id), '[]'::jsonb)
    into steps
    from public.hris_users h
    where private.pan_user_is_bod(h.id::text) and not exists (
      select 1 from jsonb_array_elements(steps) existing where existing->>'userId' = h.id::text
    );
  end if;

  select not exists (
    select 1 from jsonb_array_elements(steps) earlier
    where earlier->>'role' is distinct from 'Board of Director'
      and earlier->>'status' is distinct from 'Approved'
  ) into board_ready;
  for s in select value from jsonb_array_elements(steps) loop
    s := s - 'approverUnavailable';
    if s->>'role' = 'Board of Director' and s->>'status' in ('Waiting', 'Pending') then
      -- Only unused invitations disappear. The audit retains the previous route.
      -- Finalized routes contain just the actual signers for payroll, PDF and acknowledgement.
      if board_complete or not private.pan_user_is_bod(s->>'userId') then continue; end if;
      s := s || jsonb_build_object('status', case when board_ready then 'Pending' else 'Waiting' end);
    elsif s->>'role' is distinct from 'Board of Director' and s->>'status' in ('Waiting', 'Pending') then
      if not exists (select 1 from public.hris_users h where h.id::text = s->>'userId' and lower(h.status::text) = 'active') then
        s := s || '{"status":"Waiting","approverUnavailable":true}'::jsonb;
      elsif not prior_open then
        s := s || '{"status":"Pending"}'::jsonb;
      end if;
      prior_open := true;
    end if;
    result := result || jsonb_build_array(s || jsonb_build_object('order', jsonb_array_length(result)));
  end loop;
  return result;
end $$;

create or replace function public.submit_pan(p_pan_id uuid) returns public.pans
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := public.current_hris_user_id();
  item public.pans;
  steps jsonb;
  eligible integer;
begin
  if actor is null or not private.pan_actor_can_create() then
    raise exception 'PAN submission permission is required.' using errcode = '42501';
  end if;
  select * into strict item from public.pans where id = p_pan_id for update;
  if item.status::text not in ('Draft', 'Declined', 'Returned for Edits') then
    raise exception 'Only a draft, rejected, or returned PAN can be submitted.';
  end if;
  if jsonb_array_length(coalesce(item.routing_steps, '[]')) = 0 then
    raise exception 'Add at least one approver before submitting the PAN.';
  end if;
  if exists (select 1 from jsonb_array_elements(item.routing_steps) s
             group by s->>'userId' having nullif(s->>'userId', '') is null or count(*) > 1) then
    raise exception 'Each PAN approver must have a distinct user account.';
  end if;

  -- An editable draft cannot supply its own decisions or designate someone as a director.
  select jsonb_agg((s - 'notes' - 'timestamp') || jsonb_build_object(
    'role', case when private.pan_user_is_bod(s->>'userId') then 'Board of Director'
                 when s->>'role' in ('Recommender', 'Endorser', 'Acknowledger') then s->>'role' else 'Approver' end,
    'status', 'Waiting') order by ord)
  into steps from jsonb_array_elements(item.routing_steps) with ordinality r(s, ord);
  steps := private.pan_parallel_bod_steps(steps);
  if exists (select 1 from jsonb_array_elements(steps) s where s->>'approverUnavailable' = 'true') then
    raise exception 'An assigned approver is inactive. Select an active approver before submitting.';
  end if;
  select count(distinct s->>'userId') into eligible from jsonb_array_elements(steps) s
  where s->>'role' = 'Board of Director';
  if eligible < 2 then raise exception 'Two distinct active directors are required to submit this PAN.'; end if;

  update public.pans set status = 'Pending Approval', workflow_version = 2,
    routing_steps = steps, rejection_reason = null, approval_completed_at = null, updated_at = now()
  where id = p_pan_id returning * into item;
  -- The existing routing trigger notifies each newly actionable approver.
  perform private.pan_audit('SUBMIT', p_pan_id, jsonb_build_object(
    'status', item.status, 'workflowVersion', 2, 'requiredBodSteps', 2, 'eligibleDirectors', eligible));
  return item;
end $$;

-- Callers hold the PAN row lock. Reconciliation uses the same downstream transition as an actual vote.
create function private.pan_apply_board_route(p_id uuid, p_steps jsonb, p_reconcile boolean)
returns public.pans language plpgsql security definer set search_path = '' as $$
declare
  item public.pans;
  steps jsonb := private.pan_parallel_bod_steps(p_steps);
begin
  if p_reconcile and exists (
    select 1 from public.pans p where p.id = p_id and
      (coalesce((p.action_taken->>'salaryIncrease')::boolean, false) or p.approval_completed_at is not null)
  ) then raise exception 'Automatic reconciliation is restricted to open non-compensation PANs.'; end if;
  if private.pan_board_votes(steps) >= 2 and not exists (
    select 1 from jsonb_array_elements(steps) s where s->>'status' is distinct from 'Approved'
  ) then
    update public.pans set routing_steps = steps, status = 'Pending Employee',
      approval_completed_at = now(), updated_at = now()
    where id = p_id and status = 'Pending Approval' returning * into strict item;
    perform private.pan_audit('BOARD_QUORUM_REACHED', p_id, jsonb_build_object(
      'reconciled', p_reconcile, 'required', 2, 'previousRoute', p_steps, 'completedRoute', steps));
    perform private.pan_notify(item.employee_id, 'PAN_UPDATE', 'PAN for Acknowledgement',
      format('PAN %s is approved and ready for your acknowledgement and acceptance.', p_id),
      format('/employees/pan?item=%s', p_id), p_id, format('pan:%s:employee-acknowledgement', p_id));
  else
    update public.pans set routing_steps = steps, updated_at = now()
    where id = p_id and status = 'Pending Approval' and routing_steps is distinct from steps
    returning * into item;
    if not found then select * into strict item from public.pans where id = p_id; end if;
  end if;
  return item;
end $$;

create or replace function public.approve_pan(p_pan_id uuid, p_comment text default null)
returns public.pans language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := public.current_hris_user_id();
  item public.pans;
  steps jsonb;
  actor_index integer;
begin
  if actor is null then raise exception 'Authentication required.' using errcode = '42501'; end if;
  select * into strict item from public.pans where id = p_pan_id for update;
  if item.status::text <> 'Pending Approval' then raise exception 'This PAN is not pending approval.'; end if;
  steps := private.pan_parallel_bod_steps(item.routing_steps);
  select ord::integer - 1 into actor_index from jsonb_array_elements(steps) with ordinality r(s, ord)
  where s->>'userId' = actor::text and s->>'status' = 'Pending' limit 1;
  if actor_index is null then
    raise exception 'You are not the current assigned approver for this PAN.' using errcode = '42501';
  end if;
  steps := jsonb_set(steps, array[actor_index::text], (steps->actor_index) || jsonb_build_object(
    'status', 'Approved', 'timestamp', now(), 'notes', nullif(btrim(p_comment), '')));
  item := private.pan_apply_board_route(p_pan_id, steps, false);
  perform private.pan_audit('APPROVE', p_pan_id, jsonb_build_object('comment', nullif(btrim(p_comment), ''), 'status', item.status));
  return item;
end $$;

-- Resolve action notifications without removing their history. A finalized PAN exits all approval inboxes.
create or replace function private.pan_parallel_bod_route_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s jsonb;
begin
  if tg_op = 'UPDATE' and old.status = 'Pending Approval' then
    update public.notifications n set is_read = true
    where n.related_entity_id = new.id::text and n.type = 'PAN_APPROVAL_REQUEST'
      and not n.is_read and (new.status <> 'Pending Approval' or not exists (
        select 1 from jsonb_array_elements(new.routing_steps) step
        where step->>'userId' = n.user_id and step->>'status' = 'Pending'));
  end if;
  if new.status = 'Pending Approval' and (tg_op = 'INSERT' or new.routing_steps is distinct from old.routing_steps) then
    perform private.pan_audit('ROUTING_UPDATED', new.id, jsonb_build_object(
      'previous', case when tg_op = 'UPDATE' then old.routing_steps end, 'new', new.routing_steps, 'requiredBodSteps', 2));
    for s in select value from jsonb_array_elements(new.routing_steps) loop
      if s->>'status' = 'Pending' and (tg_op = 'INSERT' or old.status <> 'Pending Approval' or not exists (
        select 1 from jsonb_array_elements(old.routing_steps) prev
        where prev->>'userId' = s->>'userId' and prev->>'status' = 'Pending')) then
        perform private.pan_notify((s->>'userId')::uuid, 'PAN_APPROVAL_REQUEST', 'PAN Approval Required',
          format('PAN for %s is awaiting your approval.', new.employee_name),
          format('/approvals?type=pan&item=%s', new.id), new.id, format('pan:%s:approval:%s', new.id, s->>'id'));
        update public.notifications set is_read = false, created_at = now()
        where user_id = s->>'userId' and dedupe_key = format('pan:%s:approval:%s', new.id, s->>'id') and is_read;
      end if;
    end loop;
  end if;
  return new;
end $$;

-- Re-evaluate only open routes when a director is added, retired or reactivated.
create function private.pan_refresh_board_routes() returns void
language sql security definer set search_path = '' as $$
  -- Roster maintenance changes invitations only. Completion always needs a recorded decision
  -- or a separately authorized, record-specific reconciliation.
  update public.pans p set routing_steps = private.pan_parallel_bod_steps(p.routing_steps), updated_at = now()
  where p.status = 'Pending Approval' and private.pan_board_votes(p.routing_steps) < 2
    and p.routing_steps is distinct from private.pan_parallel_bod_steps(p.routing_steps);
$$;

create function private.pan_on_board_membership_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'user_roles' then
    if tg_op = 'UPDATE' and (old.role_id, old.is_active, old.user_id) is not distinct from
                             (new.role_id, new.is_active, new.user_id) then return null; end if;
    if tg_op <> 'INSERT' and old.role_id = 'Board of Director' and old.is_active
      or tg_op <> 'DELETE' and new.role_id = 'Board of Director' and new.is_active then
      perform private.pan_refresh_board_routes();
    end if;
  elsif tg_op = 'UPDATE' and (old.role, old.status) is not distinct from (new.role, new.status) then
    return null;
  elsif tg_op <> 'INSERT' and old.role = 'Board of Director'
    or tg_op <> 'DELETE' and new.role = 'Board of Director'
    or exists (select 1 from public.user_roles r where r.user_id = coalesce(new.id, old.id)
               and r.role_id = 'Board of Director' and r.is_active) then
    perform private.pan_refresh_board_routes();
  elsif tg_op = 'UPDATE' and old.status is distinct from new.status then
    update public.pans p set routing_steps = private.pan_parallel_bod_steps(p.routing_steps), updated_at = now()
    where p.status = 'Pending Approval' and exists (
      select 1 from jsonb_array_elements(p.routing_steps) s
      where s->>'userId' = new.id::text and s->>'status' in ('Waiting','Pending'));
  end if;
  return null;
end $$;
create trigger pan_board_account_change after insert or update of role, status or delete on public.hris_users
for each row execute function private.pan_on_board_membership_change();
create trigger pan_board_role_change after insert or update of role_id, is_active, user_id or delete on public.user_roles
for each row execute function private.pan_on_board_membership_change();

-- These two legacy readers also counted current directory membership when checking a signed PAN.
-- Keep their existing fallback for historical rows, and accept the documented role at signing.
do $migration$
declare
  target regprocedure;
  body text;
  needle constant text := 'private.pan_user_is_bod(s->>''userId'')';
begin
  for target in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where (n.nspname, p.proname) in (('public','accept_pan'),('private','payroll_source_pay_data'))
  loop
    body := pg_get_functiondef(target);
    if strpos(body, needle) = 0 then raise exception 'Unexpected BOD predicate in %', target; end if;
    execute replace(body, needle, '(private.pan_user_is_bod(s->>''userId'') or (s->>''role'' = ''Board of Director'' and s->>''status'' = ''Approved'' and nullif(s->>''timestamp'', '''') is not null))');
  end loop;
end $migration$;

revoke all on function private.pan_board_votes(jsonb), private.pan_apply_board_route(uuid,jsonb,boolean),
  private.pan_refresh_board_routes(), private.pan_on_board_membership_change() from public, anon, authenticated;
select private.pan_refresh_board_routes();
