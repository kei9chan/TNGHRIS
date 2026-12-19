-- Optional, read-only Gootopia overview. No changes to the attendance engine,
-- the calculation preflight or the version submitted to Finance.
set local lock_timeout = '3s';
create function private.payroll_hr_overview(p_scope uuid,p_from date,p_to date,p_payday date)
returns jsonb language plpgsql stable security definer set search_path = ''
as $body$
declare
  sample jsonb; summary jsonb; days jsonb; people uuid[]; pay_ok boolean; debt_ok boolean;
  packages jsonb; conflicts jsonb; loans jsonb; reviewer uuid;
begin
  if auth.uid() is null or private.payroll_time_permission(p_scope,'view') is not true
    or not exists(select from public.payroll_access_scopes where id=p_scope and kind='business_unit' and name='Gootopia - SM MOA')
  then raise exception 'Scoped timekeeping access required' using errcode='42501'; end if;
  if p_payday is null or not exists(
    select from jsonb_array_elements(public.get_normal_payroll_periods(p_scope,extract(year from p_payday)::int)) p
    where (p->>'from')::date=p_from and (p->>'to')::date=p_to and (p->>'releaseDate')::date=p_payday
  ) then raise exception 'Select a configured payroll period' using errcode='22023'; end if;

  sample:=public.get_payroll_preparation(p_scope,p_from,p_to);
  summary:=sample->'readiness';
  -- Return only identifiers and review reasons. No time punches, sources, rates or balances.
  select array_agg(distinct (r->>'employeeId')::uuid),
    coalesce(jsonb_agg(jsonb_build_object('id',r->'employeeId','name',r->'employeeName',
      'date',r->'date','ready',r->'ready','issues',r->'issues','schedule',r#>>'{evidence,scheduleStatus}')),'[]')
    into people,days from jsonb_array_elements(sample#>'{time,result,rows}') r;
  pay_ok:=coalesce((summary->>'payVisible')::boolean,false) and people is not null and not exists(
    select from unnest(people) emp where public.can_access_hris_user(emp) is not true
      or private.payroll_package_permission(emp,p_scope,'view') is not true);
  if pay_ok then
    with eligible as materialized (
      select * from public.payroll_pay_packages where employee_id=any(people) and scope_id=p_scope
        and stream='employee_payroll' and status='approved'
    ), chosen as (
      select distinct emp, day::date as work_date, selected.id
      from unnest(people) emp cross join generate_series(p_from::timestamp,p_to::timestamp,interval '1 day') day
      left join lateral (
        select p.id from eligible p where p.employee_id=emp and p.effective_from<=day::date
        order by p.approved_at desc nulls last,p.effective_from desc,p.created_at desc nulls last,p.id desc limit 1
      ) selected on true
    ), grouped as (
      select emp,id,min(work_date) as first_day,max(work_date) as last_day from chosen group by emp,id
    )
    select coalesce(jsonb_agg(jsonb_build_object('id',g.emp,'packageId',g.id,
      'from',g.first_day,'to',g.last_day,
      'future',case when g.id is null then (select min(e.effective_from) from eligible e where e.employee_id=g.emp) end,
      'errors',case when g.id is null then null else private.pay_package_readiness_errors(p.treatment,p.components,true) end
    ) order by g.emp,g.first_day),'[]') into packages from grouped g left join eligible p on p.id=g.id;
    select private.payroll_pan_cutoff_issues(coalesce(jsonb_agg(to_jsonb(p)),'[]'),p_from,p_to)
      into conflicts from public.payroll_pay_packages p where employee_id=any(people) and scope_id=p_scope
        and stream='employee_payroll' and status='approved' and effective_from<=p_to;
  else
    summary:=summary||jsonb_build_object('payVisible',false,'savedPayEmployees',null,'reviewedPayEmployees',null);
  end if;
  -- Match the scoped loan register. An employee's personal loan access never
  -- confers access to the unit. Do not expose amounts, documents or notes.
  if public.has_feature_permission('Loans','view') then
    begin reviewer:=private.payroll_debt_designated_finance(); exception when others then reviewer:=null; end;
    debt_ok:=private.payroll_debt_creator(p_scope) or private.payroll_debt_oversight_view(p_scope)
      or public.current_hris_user_id()=reviewer;
    if debt_ok then
      select coalesce(jsonb_agg(jsonb_build_object('id',d.employee_id,'record',d.id,'status',d.status,
        'authority',d.workflow_status,'excess',s.scheduled_amount>d.current_balance) order by d.id),'[]')
      into loans from public.payroll_debts d join public.payroll_debt_schedule s on s.debt_id=d.id
      where d.scope_id=p_scope and d.employee_id=any(people) and s.payroll_date=p_payday
        and s.status='Scheduled' and s.scheduled_amount>0 and d.status not in ('Cancelled','Rejected','Completed','Paid or closed');
    end if;
  end if;
  return jsonb_build_object('scope',p_scope,'from',p_from,'to',p_to,'payday',p_payday,'summary',summary,
    'days',days,'packages',packages,'conflicts',conflicts,'loans',loans,
    'sent',exists(select from jsonb_array_elements(sample#>'{time,packages}') p
      where p->>'status'='submitted' and (p->>'current')::boolean and (p->>'blockedDays')::int=0));
end $body$;

create function public.get_payroll_hr_overview(p_scope uuid,p_from date,p_to date,p_payday date)
returns jsonb language sql stable security invoker set search_path = ''
return private.payroll_hr_overview(p_scope,p_from,p_to,p_payday);

revoke all on function private.payroll_hr_overview(uuid,date,date,date), public.get_payroll_hr_overview(uuid,date,date,date) from public,anon,authenticated;
grant execute on function private.payroll_hr_overview(uuid,date,date,date), public.get_payroll_hr_overview(uuid,date,date,date) to authenticated;
