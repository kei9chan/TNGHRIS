alter table public.payroll_debts add column prior_deduction_date date;
alter table public.payroll_debts add column prior_deduction_amount numeric(16,2);
alter table public.payroll_debts add constraint loan_prior_payment_check check(
 (prior_deduction_date is null and prior_deduction_amount is null) or
 (prior_deduction_date is not null and prior_deduction_amount>0 and prior_deduction_amount<=amount_already_paid and prior_deduction_date<=balance_as_of));
do $$
declare definition text:=pg_get_functiondef('public.create_payroll_debt_record(uuid,jsonb)'::regprocedure);
begin
 execute replace(definition,'perform private.payroll_debt_rebuild_schedule(p_id);',
 $replacement$if nullif(p_payload->>'lastDeductionDate','') is not null or nullif(p_payload->>'lastDeductionAmount','') is not null then
 update public.payroll_debts set prior_deduction_date=nullif(p_payload->>'lastDeductionDate','')::date,
 prior_deduction_amount=nullif(p_payload->>'lastDeductionAmount','')::numeric where id=p_id;
 end if;
 perform private.payroll_debt_rebuild_schedule(p_id);$replacement$);
 definition:=pg_get_functiondef('public.company_loan_register()'::regprocedure);
 execute replace(definition,
 $old$'last_deduction',(select jsonb_build_object('date',p.payroll_date,'amount',p.actual_amount) from public.payroll_debt_postings p where p.debt_id=d.id order by p.payroll_date desc limit 1)$old$,
 $new$'last_deduction',coalesce((select jsonb_build_object('date',p.payroll_date,'amount',p.actual_amount) from public.payroll_debt_postings p where p.debt_id=d.id order by p.payroll_date desc limit 1),case when d.prior_deduction_date is not null then jsonb_build_object('date',d.prior_deduction_date,'amount',d.prior_deduction_amount) end)$new$);
end $$;