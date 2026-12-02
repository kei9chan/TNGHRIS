do $$
declare definition text;
begin
 select pg_get_constraintdef(oid) into definition from pg_constraint where conrelid='public.payroll_debts'::regclass and conname='payroll_debts_nte_shape';
 definition:=replace(definition,'ARRAY[''existing_loan''::text, ''inventory_charge''::text]','ARRAY[''existing_loan''::text, ''previous_debt''::text, ''external_nte_deduction''::text, ''inventory_charge''::text]');
 alter table public.payroll_debts drop constraint payroll_debts_nte_shape;
 execute 'alter table public.payroll_debts add constraint payroll_debts_nte_shape '||definition;
end $$;