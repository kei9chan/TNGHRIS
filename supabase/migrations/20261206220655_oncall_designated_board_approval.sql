-- Pin the designated final approver to the verified HRIS identity at installation.
create table private.oncall_primary_policy (
 singleton boolean primary key default true check(singleton),
 user_id uuid not null references public.hris_users(id)
);
revoke all on private.oncall_primary_policy from public,anon,authenticated;
insert into private.oncall_primary_policy(user_id)
values ((select id from public.hris_users where lower(email)='kay@thenextperience.com' and lower(status::text)='active' and auth_user_id is not null));

create function private.oncall_primary_for(p_unit uuid,p_requester uuid) returns uuid
language sql stable security definer set search_path='' as $$
 select h.id from public.hris_users h cross join private.oncall_primary_policy policy
 where h.id<>p_requester and h.auth_user_id is not null
 and operations_private.role_unit(h.id,p_unit,array['Board of Director'])
 order by (h.id=policy.user_id) desc,h.full_name,h.id limit 1
$$;
revoke all on function private.oncall_primary_for(uuid,uuid) from public,anon,authenticated;

create or replace function private.resolve_manpower_approval_route(p_requester_id uuid, p_business_unit_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  requester_is_bum boolean := false;
  direct_manager uuid;
  bum uuid;
  gm uuid;
  bod uuid;
  route jsonb := '[]'::jsonb;
  rule text;
  gm_review_required boolean := false;
begin
  if p_requester_id is null or p_business_unit_id is null then
    return jsonb_build_object('valid', false, 'message', 'Select a valid Business Unit.', 'route', route);
  end if;

  select a.reports_to_user_id into direct_manager
  from public.org_chart_assignments a
  where a.user_id = p_requester_id
    and a.business_unit_id = p_business_unit_id
    and a.is_approved
    and current_date between a.effective_from and coalesce(a.effective_until, 'infinity'::date)
  order by a.effective_from desc
  limit 1;

  requester_is_bum := private.workflow_user_has_role(p_requester_id, 'Business Unit Manager')
    and exists (
      select 1 from public.org_chart_assignments a
      where a.user_id = p_requester_id
        and a.business_unit_id = p_business_unit_id
        and a.is_approved
        and a.organizational_level = 'BUSINESS_UNIT_HEAD'
        and current_date between a.effective_from and coalesce(a.effective_until, 'infinity'::date)
    );

  if direct_manager is not null
     and direct_manager <> p_requester_id
     and private.workflow_user_has_role(direct_manager, 'Board of Director')
     and exists (
       select 1 from public.hris_users u
       where u.id = direct_manager and lower(u.status::text) = 'active' and u.auth_user_id is not null
     ) then
    -- The requester reports directly to the board; no upstream review is needed.
    rule := 'DIRECT_BOD_REPORT';
  elsif requester_is_bum then
    rule := 'BUM_REQUESTER';
  else
    select a.user_id into bum
    from public.org_chart_assignments a
    join public.hris_users u on u.id = a.user_id
    where a.business_unit_id = p_business_unit_id
      and a.is_approved
      and a.organizational_level = 'BUSINESS_UNIT_HEAD'
      and current_date between a.effective_from and coalesce(a.effective_until, 'infinity'::date)
      and lower(u.status::text) = 'active'
      and u.auth_user_id is not null
      and a.user_id <> p_requester_id
      and private.workflow_user_has_role(a.user_id, 'Business Unit Manager')
    order by a.effective_from desc, u.full_name, u.id
    limit 1;

    if bum is null then
      return jsonb_build_object(
        'valid', false,
        'rule', 'BUM_THEN_BOD',
        'message', 'A Business Unit Manager must be assigned before this request can be submitted.',
        'route', route
      );
    end if;
    select exists (
      select 1 from public.approval_authority_matrix m
      where m.request_type = 'Manpower'
        and m.organizational_level = 'GENERAL_MANAGER'
        and m.authority_kind = 'REVIEW'
        and m.higher_approval_required
        and m.is_active
        and current_date between m.effective_from and coalesce(m.effective_until, 'infinity'::date)
    ) into gm_review_required;
    if gm_review_required then
      select u.id into gm
      from public.hris_users u
      where lower(u.status::text) = 'active'
        and u.auth_user_id is not null
        and u.id not in (p_requester_id, bum)
        and private.workflow_user_has_role(u.id, 'GeneralManager')
      order by u.full_name, u.id
      limit 1;
      if gm is null then
        return jsonb_build_object('valid', false, 'rule', 'BUM_THEN_GM_THEN_BOD', 'message', 'An active General Manager must be assigned for the configured approval rule.', 'route', route);
      end if;
    end if;
    rule := case when gm is not null then 'BUM_THEN_GM_THEN_BOD' else 'BUM_THEN_BOD' end;
  end if;

  bod := private.oncall_primary_for(p_business_unit_id,p_requester_id);
  if bod is null then
    return jsonb_build_object('valid', false, 'rule', rule, 'message', 'An active Board of Director must be assigned before this request can be submitted.', 'route', route);
  end if;

  if bum is not null then
    route := route || jsonb_build_array(jsonb_build_object(
      'stepIndex', 0,
      'sequence', 10,
      'approverUserId', bum,
      'principalUserId', bum,
      'approverName', (select u.full_name from public.hris_users u where u.id = bum),
      'organizationalLevel', 'BUSINESS_UNIT_HEAD',
      'authorityKind', 'REVIEW',
      'delegated', false,
      'businessUnitId', p_business_unit_id,
      'configurationFallback', false
    ));
  end if;

  if gm is not null then
    route := route || jsonb_build_array(jsonb_build_object(
      'stepIndex', jsonb_array_length(route),
      'sequence', 15,
      'approverUserId', gm,
      'principalUserId', gm,
      'approverName', (select u.full_name from public.hris_users u where u.id = gm),
      'organizationalLevel', 'GENERAL_MANAGER',
      'authorityKind', 'REVIEW',
      'delegated', false,
      'businessUnitId', p_business_unit_id,
      'configurationFallback', false
    ));
  end if;

  route := route || jsonb_build_array(jsonb_build_object(
    'stepIndex', jsonb_array_length(route),
    'sequence', 20,
    'approverUserId', bod,
    'principalUserId', bod,
    'approverName', (select u.full_name from public.hris_users u where u.id = bod),
    'organizationalLevel', 'BOARD_OF_DIRECTORS',
    'authorityKind', 'FINAL_APPROVAL',
    'delegated', false,
    'businessUnitId', p_business_unit_id,
    'configurationFallback', false
  ));

  return jsonb_build_object('valid', true, 'rule', rule, 'message', null, 'route', route);
end
$$;
-- Replace the legacy immediate fallback pool with time-based dashboard assignments.
drop trigger if exists zz_expand_manpower_final_approval_pool on public.manpower_requests;
create function private.oncall_board_backups() returns integer
language plpgsql security definer set search_path='' as $$
declare r record; added integer; total integer:=0;
begin
 for r in
   select m.id,m.requester_id,m.business_unit_id,a.approver_user_id primary_id
   from public.manpower_requests m
   join public.manpower_request_approval_assignments a on a.request_id=m.id and a.approval_stage='BOD_GM'
    and a.status='Pending' and a.approver_user_id=(m.approval_route_snapshot->m.approval_route_step->>'approverUserId')::uuid
   cross join private.oncall_primary_policy policy
   where m.status='Pending' and m.approval_stage='BOD_GM' and m.clarification_status is distinct from 'requested'
     and (a.assigned_at<=now()-interval '3 hours' or policy.user_id=m.requester_id
          or not operations_private.role_unit(a.approver_user_id,m.business_unit_id,array['Board of Director']))
   order by m.id for update of m skip locked
 loop
   insert into public.manpower_request_approval_assignments(request_id,approval_stage,approver_user_id,approver_role,status)
   select r.id,'BOD_GM',h.id,'Board of Director','Pending' from public.hris_users h
    where h.auth_user_id is not null and h.id not in (r.primary_id,r.requester_id)
     and operations_private.role_unit(h.id,r.business_unit_id,array['Board of Director'])
   on conflict(request_id,approval_stage,approver_user_id) do update
    set status='Pending',assigned_at=now(),updated_at=now(),comments=null,decided_at=null
    where manpower_request_approval_assignments.status='Cancelled';
   get diagnostics added=row_count;total:=total+added;
 end loop;
 return total;
end $$;
revoke all on function private.oncall_board_backups() from public,anon,authenticated;

-- Both individual and batch decisions use the existing row-locked approval transaction.
create function private.check_oncall_board_decision() returns trigger
language plpgsql security definer set search_path='' as $$
declare r public.manpower_requests%rowtype; primary_id uuid; primary_time timestamptz;
begin
 select * into strict r from public.manpower_requests where id=new.request_id;
 primary_id:=(r.approval_route_snapshot->r.approval_route_step->>'approverUserId')::uuid;
 if r.status<>'Pending' or r.approval_stage<>'BOD_GM' or r.clarification_status='requested'
    or new.approver_user_id=r.requester_id
    or not operations_private.role_unit(new.approver_user_id,r.business_unit_id,array['Board of Director']) then
   raise exception 'This final approval is unavailable.' using errcode='42501';
 end if;
 if new.approver_user_id is distinct from primary_id and r.requester_id<>(select user_id from private.oncall_primary_policy)
    and operations_private.role_unit(primary_id,r.business_unit_id,array['Board of Director']) then
   select assigned_at into primary_time from public.manpower_request_approval_assignments
    where request_id=r.id and approval_stage='BOD_GM' and approver_user_id=primary_id and status='Pending';
   if primary_time is null or primary_time>now()-interval '3 hours' then
     raise exception 'The primary approver has the first three hours.' using errcode='42501';
   end if;
 end if;
 return new;
end $$;
revoke all on function private.check_oncall_board_decision() from public,anon,authenticated;
create trigger check_oncall_board_decision before update of status on public.manpower_request_approval_assignments
 for each row when(old.status='Pending' and new.approval_stage='BOD_GM' and new.status in ('Approved','Rejected'))
 execute function private.check_oncall_board_decision();

-- Update only open routes, keeping past approval actions and original route history.
do $$
declare r public.manpower_requests%rowtype; p uuid; final_step integer; revised_route jsonb; name text;
begin
 perform set_config('app.manpower_workflow_mutation','on',true);
 for r in select * from public.manpower_requests where status='Pending' order by id for update loop
  final_step:=jsonb_array_length(r.approval_route_snapshot)-1;
  if r.approval_route_snapshot->final_step->>'authorityKind' is distinct from 'FINAL_APPROVAL' then
   raise exception 'Open on-call request has no final board step';
  end if;
  p:=private.oncall_primary_for(r.business_unit_id,r.requester_id);
  if p is null then raise exception 'No eligible board approver for open on-call request';end if;
  select full_name into name from public.hris_users where id=p;
  revised_route:=jsonb_set(r.approval_route_snapshot,array[final_step::text],
    (r.approval_route_snapshot->final_step)||jsonb_build_object('approverUserId',p,'principalUserId',p,'approverName',name));
  if revised_route<>r.approval_route_snapshot then
   update public.manpower_requests set approval_route_snapshot=revised_route, approval_history=coalesce(approval_history,'[]')||
     jsonb_build_array(jsonb_build_object('stage','BOD_GM','action','Final approver reassigned','timestamp',now(),'previousApproverId',r.approval_route_snapshot->final_step->>'approverUserId','assignedApproverId',p,'assignedApproverName',name))
    where id=r.id;
   update public.request_approval_route_snapshots set route=revised_route where request_type='Manpower' and request_id=r.id;
  end if;
  if r.approval_stage='BOD_GM' then
   update public.manpower_request_approval_assignments set status='Cancelled',updated_at=now() where request_id=r.id and approval_stage='BOD_GM' and status='Pending' and approver_user_id<>p;
   insert into public.manpower_request_approval_assignments(request_id,approval_stage,approver_user_id,approver_role,status)
    values(r.id,'BOD_GM',p,'Board of Director','Pending')
    on conflict(request_id,approval_stage,approver_user_id) do update set status='Pending',assigned_at=now(),updated_at=now(),decided_at=null,comments=null where manpower_request_approval_assignments.status='Cancelled';
  end if;
 end loop;
end $$;
select cron.schedule('oncall-board-three-hour-backup','* * * * *','select private.oncall_board_backups()');
