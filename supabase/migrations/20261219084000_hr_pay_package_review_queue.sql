-- Read-only live HR action item, constrained to existing package-view permissions.
create function private.hr_pay_package_review_queue() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor_id uuid; result jsonb;
begin
  actor_id:=public.current_hris_user_id();
  if auth.uid() is null or actor_id is null or private.payroll_actor_id() is null
    or not (public.has_active_role('HR Manager') or public.has_active_role('Admin')) then
    raise exception 'HR Manager or Admin access required' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'packageId',p.id,'employeeId',p.employee_id,'employeeName',coalesce(h.full_name,'Employee'),
    'employeeStatus',coalesce(h.status,'Unknown'),'effectiveFrom',p.effective_from,'version',p.version_no,
    'missing',to_jsonb(p.errors),
    'canEdit',private.payroll_package_permission(p.employee_id,p.scope_id,'edit'),
    'historical',exists(select 1 from public.payroll_pay_packages q where q.employee_id=p.employee_id and q.scope_id=p.scope_id and q.engagement_key=p.engagement_key and q.status='approved' and q.stream=p.stream and q.effective_from<=(now() at time zone 'Asia/Manila')::date and (q.effective_from,q.version_no)>(p.effective_from,p.version_no))
  ) order by h.full_name,p.effective_from desc,p.version_no desc),'[]'::jsonb) into result
  from (
    select pkg.*,private.pay_package_readiness_errors(pkg.treatment,pkg.components,true) errors
    from public.payroll_pay_packages pkg
    where pkg.status='approved' and pkg.stream='employee_payroll' and pkg.source_kind<>'approved_pan'
      and private.payroll_package_permission(pkg.employee_id,pkg.scope_id,'view')
  ) p join public.hris_users h on h.id=p.employee_id
  where cardinality(p.errors)>0;
  return result;
end $$;
revoke all on function private.hr_pay_package_review_queue() from public,anon,authenticated;
grant execute on function private.hr_pay_package_review_queue() to authenticated;

-- SQL-standard body resolves the private function at creation; no private-schema
-- USAGE grant to authenticated is required for this narrowly scoped wrapper.
create function public.get_hr_pay_package_review_queue() returns jsonb
language sql stable security invoker set search_path=''
return private.hr_pay_package_review_queue();
revoke all on function public.get_hr_pay_package_review_queue() from public,anon,authenticated;
grant execute on function public.get_hr_pay_package_review_queue() to authenticated;
