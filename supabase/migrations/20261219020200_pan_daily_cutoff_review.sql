-- A PAN can contain a basic amount without a frequency. Its generated
-- package inherits the employee profile's frequency. A later approval is
-- not enough to establish that a large inherited daily amount is correct.
-- Check only the package the gross engine would select on each work date.
set local lock_timeout='5s';
create function private.payroll_pan_cutoff_issues(packages jsonb, first_day date, last_day date)
returns jsonb language sql stable security definer set search_path='' as $$
 with eligible as materialized (
   select (p->>'employee_id')::uuid employee,p->>'id' package_id,p->>'source_kind' origin,
     p->>'rate_type' basis,(p->>'base_amount')::numeric amount,
     (p->>'effective_from')::date starts,nullif(p->>'effective_until','')::date ends,
     (p->>'approved_at')::timestamptz approved,(p->>'created_at')::timestamptz created
   from jsonb_array_elements(packages) p
   where p->>'engagement_key'='employee' and p->>'stream'='employee_payroll' and p->>'status'='approved'
 ), suspects as (
   select distinct e.employee,h.full_name from eligible e join public.hris_users h on h.id=e.employee
   where e.origin='approved_pan' and e.basis='Daily' and h.rate_type='Daily' and h.rate_amount>0
     and e.amount>=10*h.rate_amount and e.starts<=last_day and (e.ends is null or e.ends>first_day)
 ), chosen as (
   select distinct on(s.employee,d.day) s.employee,s.full_name,e.package_id,e.origin,e.basis,e.amount
   from suspects s join eligible e on e.employee=s.employee
   cross join generate_series(first_day::timestamp,last_day::timestamp,interval '1 day') d(day)
   where e.starts<=d.day::date and (e.ends is null or e.ends>d.day::date)
   order by s.employee,d.day,e.approved desc nulls last,e.starts desc,e.created desc nulls last,e.package_id desc
 ), conflict as (
   select distinct c.employee,c.full_name,c.package_id from chosen c join public.hris_users h on h.id=c.employee
   where c.origin='approved_pan' and c.basis='Daily' and h.rate_type='Daily' and h.rate_amount>0 and c.amount>=10*h.rate_amount
 )
 select coalesce(jsonb_agg(jsonb_build_object('employeeId',employee,'employeeName',full_name,'code','pan_daily_rate',
   'message',coalesce(full_name,'Employee')||' has a PAN daily rate at least 10 times the daily profile rate. Verify the amount and pay frequency, then approve a correction covering the affected dates in Pay Package Builder.')
   order by full_name,employee,package_id),'[]'::jsonb) from conflict
$$;
revoke all on function private.payroll_pan_cutoff_issues(jsonb,date,date) from public,anon,authenticated;

-- Keep the existing payroll permissions, import guard, receipt checks and
-- historical snapshots. P0001 is handled by get_payroll_gross_run as a
-- non-current draft, including when opening an already saved gross version.
do $migration$
declare
 gross text:=pg_get_functiondef('private.payroll_gross_snapshot(uuid)'::regprocedure);
 checks text:=pg_get_functiondef('public.get_payroll_calculation_preflight(uuid,date,date)'::regprocedure);
 marker text:='snap:=private.payroll_quarter_receipt_source(p_time_id);';
 final_check text:='return jsonb_build_object(''issues'',issues,''compensationSource''';
begin
 if strpos(gross,marker)=0 or strpos(gross,'private.payroll_package_rate_issue(rate_package)')=0
    or strpos(checks,final_check)=0 or strpos(checks,'private.payroll_package_permission')=0
    or strpos(pg_get_functiondef('private.calculate_payroll_gross_without_service_charge_phase3(jsonb)'::regprocedure),
      'order by (value->>''approved_at'')::timestamptz desc nulls last,(value->>''effective_from'')::date desc,(value->>''created_at'')::timestamptz desc nulls last,value->>''id'' desc')=0
 then raise exception 'Review current gross and preflight selection before applying PAN validation';end if;
 execute replace(gross,marker,marker||$guard$
   rate_issue:=private.payroll_pan_cutoff_issues(snap->'packages',(snap->>'dateFrom')::date,(snap->>'dateTo')::date)#>>'{0,message}';
   if rate_issue is not null then raise exception '%',rate_issue;end if;
 $guard$);
 execute replace(checks,final_check,$preflight$
   issues:=issues||private.payroll_pan_cutoff_issues((
     select coalesce(jsonb_agg(to_jsonb(pkg)),'[]'::jsonb) from public.payroll_pay_packages pkg
     where pkg.status='approved' and pkg.stream='employee_payroll' and pkg.effective_from<=t.date_to
       and exists(select from jsonb_array_elements(t.source_snapshot->'employees') emp where emp->>'id'=pkg.employee_id::text)
       and private.payroll_package_permission(pkg.employee_id,pkg.scope_id,'view')
   ),t.date_from,t.date_to);
 $preflight$||final_check);
end $migration$;
