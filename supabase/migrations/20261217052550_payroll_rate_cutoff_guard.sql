-- Gross calculation sorts valid packages by approval timestamp, then effective date.
-- A bad historic import cannot be used if a strictly later approved version covers
-- every day of this cutoff. Preserve both records in the fingerprint and keep
-- blocking every unresolved conflict, including gaps or a mid-period change.
do $migration$
declare body text:=pg_get_functiondef('private.payroll_gross_snapshot(uuid)'::regprocedure);
 needle text:='if rate_issue is not null then raise exception';
begin
 if strpos(body,needle)=0 then raise exception 'Unexpected gross rate validation';end if;
 if strpos(pg_get_functiondef('private.calculate_payroll_gross_without_service_charge_phase3(jsonb)'::regprocedure),
   'order by (value->>''approved_at'')::timestamptz desc nulls last,(value->>''effective_from'')::date desc')=0 then
    raise exception 'Inspect current package ordering first';
 end if;
 execute replace(body,needle,$new$if rate_issue is not null and not exists(
    select 1 from jsonb_array_elements(snap->'packages') x
    where x->>'employee_id'=rate_package->>'employee_id'
      and x->>'scope_id'=rate_package->>'scope_id'
      and x->>'engagement_key'=rate_package->>'engagement_key'
      and x->>'engagement_key'='employee' and x->>'stream'='employee_payroll'
      and x->>'status'='approved' and x->>'approval_state'='approved'
      and (x->>'approved_at')::timestamptz>(rate_package->>'approved_at')::timestamptz
      and (x->>'effective_from')::date>(rate_package->>'effective_from')::date
      and (x->>'effective_from')::date<=(snap->>'dateFrom')::date
      and (nullif(x->>'effective_until','') is null or (x->>'effective_until')::date>(snap->>'dateTo')::date)
      and private.payroll_package_rate_issue(x) is null
   ) then raise exception$new$);
end $migration$;
