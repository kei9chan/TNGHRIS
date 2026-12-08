-- A dashboard only needs to know whether its signed-in employee has a real issued case.
create function inventory_recon.has_own_charge() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from inventory_recon.charge_cases c
    where c.employee_id = (select inventory_recon.actor())
  )
$$;
create function public.has_my_inventory_charge() returns boolean
language sql stable security invoker set search_path = ''
return inventory_recon.has_own_charge();
revoke all on function inventory_recon.has_own_charge(), public.has_my_inventory_charge() from public, anon, authenticated;
grant execute on function inventory_recon.has_own_charge(), public.has_my_inventory_charge() to authenticated;
notify pgrst, 'reload schema';
