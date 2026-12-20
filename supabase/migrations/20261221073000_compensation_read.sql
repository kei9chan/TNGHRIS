-- Reporting only. No payroll jobs, new tables, triggers, or changes to payment functions.
create function private.tng_cost_allowed(emp uuid, sc uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(private.payroll_package_scope_permission(emp,sc,'view','employee_payroll')
   and (private.workflow_user_has_role(public.current_hris_user_id(),'HR Manager')
     or exists(select 1 from unnest(array['authorize_hr','authorize_finance','approve_bod']) duty
       where private.payroll_has_access(duty,sc))),false)
$$;

-- Annualized illustration, never a source for a pay run. Daily employees need
-- an explicit annual workday assumption, never an inferred monthly salary.
create function private.tng_pay_projection(pkg jsonb, days integer, internal boolean, asof date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 t jsonb:=pkg->'treatment'; c jsonb; daily boolean:=pkg->>'rate_type'='Daily';
 basic numeric:=(pkg->>'base_amount')::numeric; fixed numeric:=0; eligible numeric;
 val numeric; benefits numeric:=0; annual numeric; statutory jsonb; sss numeric; ph numeric; pag numeric;
 review boolean:=coalesce(t->>'thirteenthMonth','unreviewed') not in ('included','excluded');
 partial boolean:=false; result jsonb; base_s numeric; base_h numeric; base_p numeric;
begin
 if pkg is null then return jsonb_build_object('reason','No approved employee package for this date.'); end if;
 if coalesce(t->>'payBasis','')<>'gross' or coalesce(t->>'coverageMode','gross')<>'gross'
    or coalesce(pkg->>'currency','PHP')<>'PHP' or basic is null or basic<=0
    or pkg->>'rate_type' not in ('Daily','Monthly') then
  return jsonb_build_object('reason','A reviewed gross rate is needed to project annual pay.'); end if;
 if daily and (days is null or days not between 1 and 366) then
  return jsonb_build_object('reason','Daily rate. Enter planned paid days for a yearly illustration.'); end if;
 if daily then basic:=basic*days/12; end if;
 eligible:=case when t->>'thirteenthMonth'='excluded' then 0 else basic end;
 base_s:=basic; base_h:=basic; base_p:=basic;
 for c in select value from jsonb_array_elements(pkg->'components') loop
   if c->>'status' in ('rejected','not_payable') then continue; end if;
   if coalesce(c->>'recurrence','recurring')='one_time' or coalesce(nullif(c->>'frequency',''),'Monthly') not in ('Monthly','Per cutoff','Daily')
      or nullif(c->>'effectiveDate','')>asof::text then partial:=true; continue; end if;
   val:=coalesce(nullif(c->>'amount','')::numeric,0);
   if c->>'frequency'='Daily' and (days is null or days not between 1 and 366) then partial:=true; continue; end if;
   val:=val*case c->>'frequency' when 'Per cutoff' then 2 when 'Daily' then days::numeric/12 else 1 end;
   if c->>'category' in ('fixed_allowance','de_minimis') or (c->>'category' is null and c->>'legacyField'='deminimis') then
     if c->>'includedInGuaranteedPay'='false' or coalesce(c->>'classification','guaranteed') not in ('guaranteed','guaranteed_benefit')
        or c->>'receiptRequired'='true' then partial:=true; continue; end if;
     fixed:=fixed+val;
     if c->>'thirteenthMonth'='included' and t->>'thirteenthMonth' is distinct from 'excluded' then eligible:=eligible+val;
     elsif c->>'thirteenthMonth' is distinct from 'excluded' then review:=true; end if;
     if c->>'sss'='included' then base_s:=base_s+val; end if;
     if c->>'philhealth'='included' then base_h:=base_h+val; end if;
     if c->>'pagibig'='included' then base_p:=base_p+val; end if;
   elsif c->>'category'='employee_paid_benefit' then
     benefits:=benefits+coalesce(nullif(c->>'employerShare','')::numeric,0);
   elsif c->>'category'='employer_paid_benefit' then
     benefits:=benefits+coalesce(nullif(c->>'employerShare','')::numeric,val);
   elsif c->>'category' not in ('employee_deduction','employee_paid_benefit') or c->>'category' is null then
     partial:=true;
   end if;
   benefits:=benefits+coalesce(nullif(c->>'companyPaidEmployeeShare','')::numeric,0);
 end loop;
 annual:=round((basic+fixed)*12,2)+round(eligible,2);
 result:=jsonb_build_object('forecast',jsonb_build_object('basic',round(basic,2),'fixed',fixed,
   'eligible',round(eligible,2),'regular',round((basic+fixed)*12,2),'annual',annual,'average',round(annual/12,2),
   'daily',daily,'days',days,'review',review),'reason','');
 if not internal then return result; end if;
 -- This is a labeled 2026 planning scenario. Actual costs always come from the released run.
 -- Reuse the approved contribution table. Only employer shares leave this function.
 statutory:=private.payroll_contributions_2026(jsonb_build_object('sssBase',round(base_s,2),
   'philhealthBase',round(base_h,2),'pagibigBase',round(base_p,2),
   'sssCovered',coalesce(t->>'sss','')<>'excluded','philhealthCovered',coalesce(t->>'philhealth','')<>'excluded',
   'pagibigCovered',coalesce(t->>'pagibig','')<>'excluded'));
 sss:=(statutory->>'sssER')::numeric+(statutory->>'mpfER')::numeric+(statutory->>'ecER')::numeric;
 ph:=(statutory->>'philhealthER')::numeric; pag:=(statutory->>'pagibigER')::numeric;
 annual:=annual+12*(sss+ph+pag+benefits);
 return result||jsonb_build_object('budget',jsonb_build_object('sss',sss,'phil',ph,'pag',pag,'benefits',benefits,
    'annual',annual,'monthly',round(annual/12,2),'partial',partial or review or daily));
exception when invalid_text_representation or numeric_value_out_of_range then
 return jsonb_build_object('reason','Package values need HR review.');
end $$;

create function private.tng_released_summary(emp uuid, cutoff date, internal boolean)
returns jsonb language sql stable security definer set search_path='' as $$
 with released as (
   select s.id, s.payload p, (s.payload->>'to')::date ends, a.special_run_id is not null special,
     case when a.special_run_id is not null then
       case when b.id is not null then (private.payroll_employee_payment(b.id,emp,(s.payload->>'net')::numeric)->>'complete')='true'
       else exists(select 1 from public.payroll_disbursements d where d.run_id=a.id) end end paid
   from public.payroll_released_payslips s
   join public.payroll_approval_runs a on a.id=s.run_id
   left join public.payroll_payment_batches b on b.run_id=a.id
   where s.employee_id=emp and a.mode='live' and private.confirmed_slip_visible(s.id)
     and (not internal or private.tng_cost_allowed(emp,a.scope_id))
     and (s.payload->>'to')::date between date_trunc('year',cutoff)::date and cutoff
 ), current_slips as (
   select r.* from released r where not exists (
     select 1 from public.payroll_employee_issues i join public.payroll_issue_corrections c on c.issue_id=i.id
     join released replacement on replacement.id=c.corrected_payslip_id
     where i.payslip_id=r.id and c.correction_kind='revised')
 ), per_slip as (
   select r.*,l.basic,l.extra,l.ambiguous from current_slips r cross join lateral (
    select round(sum(case when not r.special and (
       (v->'component' is null and v->>'label' in ('Calendar-prorated semi-monthly basic','Regular base / approved paid leave / grace','Reviewed unpaid minutes'))
       or v#>>'{component,thirteenthMonth}'='included')
       and coalesce(nullif(v->>'date','')::date,r.ends) between date_trunc('year',cutoff)::date and cutoff
       then (case when v->>'rounding'='employee_total_half_up' then coalesce(v->>'unrounded',v->>'amount') else v->>'amount' end)::numeric end),2) basic,
      sum(case when r.special and v->>'sourceKey'='13th:'||left(cutoff::text,4) then (v->>'remaining')::numeric else 0 end) extra,
      bool_or((v ? 'component' and coalesce(v#>>'{component,thirteenthMonth}','') not in ('included','excluded'))
        or (r.special and v->>'kind'='earning' and coalesce(v->>'sourceKey','') not like '13th:%')) ambiguous
    from jsonb_array_elements(nullif(r.p->'lines','null'::jsonb)) v
   ) l
 )
 select jsonb_build_object('count',count(*),'periods',coalesce(jsonb_agg(distinct extract(month from ends)) filter(where not special),'[]'),
    'through',max(ends),'basic',sum(basic),'earned',round(sum(basic)/12,2),
    'latest',round(sum(basic) filter(where ends=(select max(ends) from per_slip where not special))/12,2),
    'review',coalesce(bool_or(ambiguous or (not special and basic is null)),false),
    'paid',coalesce(sum(extra) filter(where paid),0),'special',coalesce(bool_or(special and extra>0),false))
   || case when internal then jsonb_build_object(
    'gross',sum((p->>'gross')::numeric),'employer',sum((p->>'employer')::numeric),
    'cost',case when count(*)=count(p->>'gross') and count(*)=count(p->>'employer')
      then sum((p->>'gross')::numeric+(p->>'employer')::numeric) end)
   else '{}'::jsonb end
 from per_slip
$$;

create function public.tng_my_pay(p_cutoff date default null,p_days integer default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare emp uuid:=public.current_hris_user_id(); today date:=(now() at time zone 'Asia/Manila')::date;
 cutoff date:=least(today,p_cutoff); pkg jsonb;
begin
 if emp is null then raise exception 'Sign in required' using errcode='42501'; end if;
 select to_jsonb(x) into pkg from public.payroll_pay_packages x join public.hris_users u on u.id=x.employee_id
 where x.employee_id=emp and x.status='approved' and x.stream='employee_payroll' and x.effective_from<=cutoff
   and (u.end_date is null or u.end_date>=cutoff)
 order by x.effective_from desc,x.created_at desc limit 1;
 return private.tng_pay_projection(pkg,p_days,false,cutoff) ||
   jsonb_build_object('asOf',cutoff,'history',private.tng_released_summary(emp,cutoff,false));
end $$;

create function public.tng_employer_costs(p_employee uuid default null,p_days integer default null)
returns jsonb language sql stable security definer set search_path='' as $$
 with dates as (select (now() at time zone 'Asia/Manila')::date d),
 latest as materialized (
   select distinct on (x.employee_id) x.*,d from public.payroll_pay_packages x cross join dates
   where x.status='approved' and x.stream='employee_payroll' and x.effective_from<=d
     and (p_employee is null or x.employee_id=p_employee)
   order by x.employee_id,x.effective_from desc,x.created_at desc
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',x.employee_id,'name',u.full_name,
    'unit',coalesce(u.business_unit,'Unassigned'),'scope',x.scope_id,
    'history',private.tng_released_summary(x.employee_id,x.d,true))
    || private.tng_pay_projection(to_jsonb(x),p_days,true,x.d) order by u.full_name),'[]')
 from latest x join public.hris_users u on u.id=x.employee_id
 where (u.end_date is null or u.end_date>=x.d)
   and private.tng_cost_allowed(x.employee_id,x.scope_id)
$$;
revoke all on function private.tng_cost_allowed(uuid,uuid),private.tng_pay_projection(jsonb,integer,boolean,date),
 private.tng_released_summary(uuid,date,boolean),public.tng_my_pay(date,integer),public.tng_employer_costs(uuid,integer) from public,anon,authenticated;
grant execute on function public.tng_my_pay(date,integer),public.tng_employer_costs(uuid,integer) to authenticated;
notify pgrst,'reload schema';

create function public.tng_can_view_costs(p_employee uuid default null) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.payroll_pay_packages p where (p_employee is null or p.employee_id=p_employee)
 and p.status='approved' and p.stream='employee_payroll' and private.tng_cost_allowed(p.employee_id,p.scope_id))
$$;
revoke all on function public.tng_can_view_costs(uuid) from public,anon;
grant execute on function public.tng_can_view_costs(uuid) to authenticated;
