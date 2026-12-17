-- Only the existing designated Finance preparer with a current organization
-- grant can replace the inactive duplicate. A BU-only grant must never fan out.
-- Retain the existing BOD/Admin branch and the separate approval/payment gates.
create or replace function private.payroll_calculation_operator() returns boolean
language sql stable security definer set search_path='' as $$
 select private.payroll_actor_id() is not null and (
   private.payroll_offset_role(auth.uid(),'Admin')
   or private.payroll_offset_role(auth.uid(),'Board of Director')
   or (private.payroll_offset_role(auth.uid(),'Finance Staff')
     and private.payroll_debt_is_designated_finance() is true
     and exists(select 1 from public.payroll_access_grants g
       join public.payroll_access_scopes s on s.id=g.scope_id
       where g.auth_user_id=auth.uid() and g.permission='prepare_pr'
         and g.revoked_at is null and s.kind='organization')))
$$;
