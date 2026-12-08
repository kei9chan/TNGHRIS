-- Connection status belongs to the private bot account linked to an HRIS user.
-- A pending link or membership of a Telegram group does not establish that link.
create function telegram_private.unlinked_employee_roster() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := telegram_private.actor();
  global_scope boolean;
  report jsonb;
begin
  if not private.is_employee_self_service_eligible(actor)
     or not (public.current_hris_roles() && array['Board of Director','HR Manager','HR Staff','Admin'])
     or not (public.has_feature_permission('Employees','view')
             or public.has_feature_permission('EmployeeList','view')
             or public.has_feature_permission('UserManagement','view')) then
    raise exception 'You do not have access to the Telegram staff list.' using errcode = '42501';
  end if;

  global_scope := public.current_data_scope()->>'type' = 'GLOBAL';
  with visible as materialized (
    select u.id, coalesce(nullif(trim(u.full_name),''), nullif(trim(concat_ws(' ',u.first_name,u.last_name)),''), 'Name unavailable') as name,
           coalesce(nullif(b.name,''), nullif(trim(u.business_unit),''), 'No business unit assigned') as unit,
           a.user_id is not null as linked
    from public.hris_users u
    left join public.business_units b on b.id = u.business_unit_id
    left join telegram_private.accounts a on a.user_id = u.id
    where private.is_employee_self_service_eligible(u.id)
      and case when global_scope then true else private.user_is_within_current_scope(u.id) end
  ), units as (
    select unit, jsonb_agg(name order by lower(name), id) as names
    from visible where not linked group by unit
  )
  select jsonb_build_object(
    'total', (select count(*) from visible),
    'checkedAt', statement_timestamp(),
    'units', coalesce((select jsonb_agg(jsonb_build_object('unit',unit,'names',names) order by lower(unit),unit) from units),'[]'::jsonb)
  ) into report;
  return report;
end;
$$;

create function public.faq_unlinked_telegram_roster() returns jsonb
language sql stable security invoker set search_path = ''
return telegram_private.unlinked_employee_roster();

revoke all on function telegram_private.unlinked_employee_roster(), public.faq_unlinked_telegram_roster() from public, anon, authenticated;
grant execute on function telegram_private.unlinked_employee_roster(), public.faq_unlinked_telegram_roster() to authenticated;

-- Search only published memos addressed to the signed-in employee, returning
-- the document fields needed by the FAQ instead of acknowledgement records.
create function public.faq_published_memos()
returns table(id uuid, title text, body text, tags text[])
language sql stable security invoker set search_path = '' as $$
  select m.id, m.title, m.body, m.tags
  from public.memos m
  join public.hris_users u on u.id = (select public.current_hris_user_id())
  where m.status = 'Published'
    and (coalesce(cardinality(m.target_business_units),0) = 0
         or 'All' = any(m.target_business_units) or u.business_unit = any(m.target_business_units)
         or u.business_unit_id::text = any(m.target_business_units))
    and (coalesce(cardinality(m.target_departments),0) = 0
         or 'All' = any(m.target_departments) or u.department = any(m.target_departments)
         or u.department_id::text = any(m.target_departments))
    and (coalesce(cardinality(m.target_employee_ids),0) = 0
         or u.id = any(m.target_employee_ids) or u.auth_user_id = any(m.target_employee_ids))
  order by m.id
$$;

revoke all on function public.faq_published_memos() from public, anon, authenticated;
grant execute on function public.faq_published_memos() to authenticated;
notify pgrst, 'reload schema';
