-- Resolve staff-wide and branch-wide permissions once for each worklist read.
create function private.nte_service_eligible_pairs(p_users uuid[], p_notices uuid[])
returns table(staff_id uuid, notice_id uuid)
language sql stable security invoker set search_path = '' as $$
  with staff as materialized (
    select h.id
    from public.hris_users h join auth.users au on au.id = h.auth_user_id
    where h.id = any(p_users) and h.status = 'Active'
      and au.deleted_at is null and (au.banned_until is null or au.banned_until <= now())
      and private.nte_service_mode(h.id) in ('manager','staff')
      and exists (
        select from private.effective_role_ids(h.id) e
        join public.role_permissions rp on rp.role_id = e.role_id
        join public.resources res on res.id = rp.resource_id and res.is_active
        where rp.resource_id = 'NTEs' and rp.permissions && array['create','manage']::text[]
      )
  ), notices as materialized (
    select n.id, n.recipient_employee_id, n.issued_by_user_id, i.business_unit_id,
           i.assigned_to_id, i.involved_employee_ids
    from public.ntes n join public.incident_reports i on i.id = n.incident_report_id
    where n.id = any(p_notices)
  ), unit_access as materialized (
    select s.id, u.business_unit_id from staff s
    cross join (select distinct business_unit_id from notices) u
    where operations_private.role_unit(s.id, u.business_unit_id, array['HR Manager','HR Staff'])
  )
  select u.id, n.id from unit_access u join notices n
    on n.business_unit_id is not distinct from u.business_unit_id
  where n.recipient_employee_id <> u.id and (
    n.recipient_employee_id = any(n.involved_employee_ids) or n.issued_by_user_id = u.id or n.assigned_to_id = u.id
    or exists (select from public.nte_approvals a where a.nte_id = n.id and a.approver_user_id = u.id)
  )
$$;
revoke all on function private.nte_service_eligible_pairs(uuid[],uuid[]) from public, anon, authenticated;

create or replace function private.nte_service_eligible(p_user uuid, p_nte uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select from private.nte_service_eligible_pairs(array[p_user],array[p_nte]))
$$;

create or replace function private.nte_service_worklist() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := public.current_hris_user_id();
  mode text := private.nte_service_mode(actor);
  roster_ids uuid[] := '{}';
  result jsonb;
begin
  if auth.uid() is null or mode is null then
    return jsonb_build_object('mode','none','cases','[]'::jsonb,'staff','[]'::jsonb);
  end if;
  if mode = 'manager' then
    select array(select distinct ur.user_id from public.user_roles ur
      where ur.is_active and ur.role_id in ('HR Manager','HR Staff')) into roster_ids;
  end if;

  with due as materialized (
    select (v->>'id')::uuid id, (v->>'serviceDays')::int days, (v->>'ageDays')::int age
    from jsonb_array_elements(private.nte_service_report((now() at time zone 'Asia/Manila')::date,false)) v
  ), ids as (
    select id from due union
    select r.nte_id from private.nte_receipts r join public.ntes n on n.id=r.nte_id
    where r.received_at >= now()-interval '30 days' and (
      r.proof like 'Served personally — %' or exists(select from private.nte_service_assignments a
        where a.nte_id=n.id and a.version=coalesce(n.approval_version,1)))
  ), candidates as materialized (
    select n.id, coalesce(n.approval_version,1) as version, coalesce(a.revision,0) as revision,
      n.nte_number, n.recipient_name_snapshot, n.recipient_employee_id, i.business_unit_id,
      coalesce(b.name,'Unspecified business unit') as unit, due.days, due.age,
      a.assignee, owner.full_name as owner_name, a.reminded_at, r.received_at,
      r.nte_id is not null as has_receipt, recorder.full_name as recorded_by, r.method, tj.state as telegram_state
    from ids join public.ntes n on n.id=ids.id join public.incident_reports i on i.id=n.incident_report_id
    left join public.business_units b on b.id=i.business_unit_id left join due on due.id=n.id
    left join private.nte_receipts r on r.nte_id=n.id
    left join private.nte_service_assignments a on a.nte_id=n.id and a.version=coalesce(n.approval_version,1)
    left join public.hris_users owner on owner.id=a.assignee left join public.hris_users recorder on recorder.id=r.recorded_by
    left join telegram_private.jobs tj on tj.user_id=n.recipient_employee_id and tj.event_key='nte-service-link:'||a.employee_command
    where n.recipient_employee_id<>actor and (mode<>'staff' or a.assignee=actor)
  ), visible as materialized (
    -- Keep the existing case visibility and publication checks, limited to service candidates.
    select c.* from candidates c where private.can_view_nte(c.id) and private.nte_is_published(c.id)
  ), eligible as materialized (
    select e.* from private.nte_service_eligible_pairs(array_append(roster_ids,actor),array(select id from visible)) e
    where mode in ('manager','staff')
  ), work as materialized (
    select v.* from visible v where mode='monitor'
      or exists(select from eligible e where e.staff_id=actor and e.notice_id=v.id)
  ), roster as (
    select h.id, h.full_name, jsonb_agg(w.id order by w.id) as notices
    from eligible e join work w on w.id=e.notice_id join public.hris_users h on h.id=e.staff_id
    where mode='manager' and h.id=any(roster_ids) and w.received_at is null
    group by h.id,h.full_name
  )
  select jsonb_build_object('mode',mode,
    'cases',coalesce((select jsonb_agg(jsonb_build_object(
      'id',w.id,'version',w.version,'revision',w.revision,'number',w.nte_number,'employee',w.recipient_name_snapshot,
      'recipient',w.recipient_employee_id,'unitId',w.business_unit_id,'unit',w.unit,'days',w.days,
      'assignee',w.assignee,'owner',w.owner_name,'remindedAt',w.reminded_at,'receivedAt',w.received_at,
      'recordedBy',w.recorded_by,'method',w.method,'employeeTelegram',w.telegram_state,
      'canRecord',mode in ('staff','manager') and not w.has_receipt)
      order by w.has_receipt,w.days desc nulls last,w.age desc nulls last,w.received_at desc nulls last,w.id) from work w),'[]'),
    'staff',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'eligible',notices)
      order by full_name,id) from roster),'[]')
  ) into result;
  return result;
end $$;
