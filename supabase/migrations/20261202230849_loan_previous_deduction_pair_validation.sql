alter table public.payroll_debts drop constraint loan_prior_payment_check;
alter table public.payroll_debts add constraint loan_prior_payment_check check(
 (prior_deduction_date is null and prior_deduction_amount is null) or
 (prior_deduction_date is not null and prior_deduction_amount is not null and prior_deduction_amount>0 and prior_deduction_amount<=amount_already_paid and prior_deduction_date<=balance_as_of));