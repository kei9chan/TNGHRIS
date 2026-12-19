-- Read-only pilot overlay. Never use the staffing counts to authorize a decision.
set local lock_timeout='3s';
create function private.payroll_review_tracker(p_scope uuid,p_from date,p_to date,p_run_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $body$
declare
  unit public.payroll_access_scopes;
  saved public.payroll_approval_runs;
  state jsonb; details jsonb; coverage jsonb; reviewers jsonb;
  decision integer; active boolean:=false; sender text;
begin
  if auth.uid() is null or private.payroll_actor_id() is null
    or private.payroll_gross_permission(p_scope,'view') is not true
  then raise exception 'Scoped payroll view required' using errcode='42501'; end if;
  select * into unit from public.payroll_access_scopes where id=p_scope and kind='business_unit';
  if unit.name is distinct from 'Gootopia - SM MOA' or
    (select count(*) from public.payroll_access_scopes where kind='business_unit' and name=unit.name)<>1
    then return null; end if;
  if p_from is null or p_to is null or p_to-p_from not between 0 and 30 then
    raise exception 'Select a payroll cutoff' using errcode='22023';
  end if;

  if p_run_id is not null then
    select * into saved from public.payroll_approval_runs
    where id=p_run_id and scope_id=p_scope and net_run_id is not null and special_run_id is null
      and source_snapshot->>'kind'='regular'
      and source_snapshot->>'from'=p_from::text and source_snapshot->>'to'=p_to::text;
    if not found then raise exception 'Version unavailable' using errcode='42501';end if;
    -- This is the same reader used for the decision itself, including per-employee restrictions.
    state:=private.payroll_approval_state(p_run_id);
    if state->>'id' is distinct from p_run_id::text or state->>'scopeId' is distinct from p_scope::text
      then raise exception 'Version unavailable' using errcode='42501';end if;
    decision:=(state->>'step')::integer;
    active:=coalesce(decision between 0 and 5 and state->>'current'='true' and state->>'paid'='false'
      and state->>'returned'='false' and private.payroll_approval_mode(p_scope)=saved.mode
      and (saved.mode='shadow' or (saved.mode='live' and private.payroll_live_window(p_scope,p_from,p_to))),false);
    select u.full_name into sender from public.hris_users u
      where u.id=saved.submitted_by and public.can_access_hris_user(u.id);
    details:=jsonb_build_object('id',p_run_id,'mode',saved.mode,'version',state#>'{source,version}',
      'step',decision,'stage',state->>'stage','current',state->'current','paid',state->'paid',
      'returned',state->'returned','active',active,'canAct',state->'canAct',
      'submittedAt',saved.submitted_at,'submittedBy',sender,'actions',state->'actions',
      'payDate',state#>>'{source,payDate}','employees',jsonb_array_length(state#>'{source,employees}'),
      'gross',state#>>'{source,gross}','deductions',state#>>'{source,deductions}','net',state#>>'{source,net}');
  end if;

  -- Count distinct active, linked assignments, including inherited organization grants.
  -- These are configuration warnings. Directory visibility and full salary scope
  -- are checked again for the signed-in reviewer by payroll_approval_state.
  with assigned as materialized (
    select distinct u.id, g.permission
    from public.payroll_access_grants g join public.hris_users u on u.auth_user_id=g.auth_user_id
    where g.revoked_at is null and private.payroll_scope_covers(g.scope_id,p_scope)
      and lower(u.status)='active' and not coalesce(u.is_duplicate,false)
      and case g.permission
        when 'review_endorse' then private.workflow_user_has_role(u.id,'HR Staff') or private.workflow_user_has_role(u.id,'HR Manager')
        when 'authorize_hr' then private.workflow_user_has_role(u.id,'HR Manager')
        when 'authorize_finance' then private.workflow_user_has_role(u.id,'Finance Staff')
        when 'approve_bod' then private.workflow_user_has_role(u.id,'Board of Director')
        else false end
      and exists(select from public.user_roles ur join public.roles r on r.id=ur.role_id and r.is_active
        join public.role_sensitive_permissions sp on sp.role_id=ur.role_id
        where ur.user_id=u.id and ur.is_active and sp.field_key='salary_compensation' and 'view'=any(sp.permissions))
      and exists(select from private.effective_role_ids(u.id) e
        join public.role_permissions rp on rp.role_id=e.role_id
        join public.resources res on res.id=rp.resource_id and res.is_active
        where rp.resource_id='Timekeeping' and rp.permissions && array['view','manage']::text[])
  ), candidates as (
    select a.id, case when public.can_access_hris_user(a.id) then u.full_name end label
    from assigned a join public.hris_users u on u.id=a.id
    where active and a.permission=(array['review_endorse','review_endorse','authorize_hr',
      'authorize_finance','approve_bod','approve_bod'])[decision+1]
    and case
      when decision<3 then not (saved.source_snapshot->'editors' @> jsonb_build_array(a.id))
      when decision=3 then not exists(select from jsonb_array_elements(saved.source_snapshot->'employees') e
            where e->>'employeeId'=a.id::text)
        and (not (saved.source_snapshot->'editors' @> jsonb_build_array(a.id))
          or exists(select from public.payroll_approval_actions prior where prior.run_id=p_run_id
            and prior.step=2 and prior.action='approve' and prior.actor_id<>a.id))
      else not exists(select from public.payroll_approval_actions prior where prior.run_id=p_run_id
        and prior.step in (4,5) and prior.actor_id=a.id)
        and not exists(select from jsonb_array_elements(saved.source_snapshot->'employees') e
            where e->>'employeeId'=a.id::text)
    end
  )
  select (select jsonb_build_array(count(*) filter(where permission='review_endorse'),
      count(*) filter(where permission='authorize_hr'),count(*) filter(where permission='authorize_finance'),
      count(*) filter(where permission='approve_bod')) from assigned),
    (select jsonb_build_object('count',count(*),'names',coalesce(jsonb_agg(label order by label)
        filter(where label is not null),'[]'::jsonb)) from candidates)
    into coverage,reviewers;

  return jsonb_build_object('scope',p_scope,'name',unit.name,'from',p_from,'to',p_to,'mode',unit.processing_mode,
    'checkedAt',statement_timestamp(),'coverage',coverage,'reviewers',reviewers,'run',details);
end $body$;

create function public.get_payroll_review_tracker(p_scope uuid,p_from date,p_to date,p_run_id uuid)
returns jsonb language sql stable security invoker set search_path=''
return private.payroll_review_tracker(p_scope,p_from,p_to,p_run_id);

revoke all on function private.payroll_review_tracker(uuid,date,date,uuid),
 public.get_payroll_review_tracker(uuid,date,date,uuid) from public,anon,authenticated;
grant execute on function private.payroll_review_tracker(uuid,date,date,uuid),
 public.get_payroll_review_tracker(uuid,date,date,uuid) to authenticated;
