CREATE OR REPLACE FUNCTION private.payroll_debt_paydate(p_start date, p_offset integer)
 RETURNS date
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare d date:=p_start;i integer:=0;begin while i<p_offset loop d:=case when extract(day from d)<=5 then make_date(extract(year from d)::int,extract(month from d)::int,20) else (date_trunc('month',d)+interval '1 month'+interval '4 days')::date end;i:=i+1;end loop;return d;end$function$;

CREATE OR REPLACE FUNCTION private.payroll_debt_rebuild_schedule(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d public.payroll_debts;remaining numeric;regular numeric;amount numeric;i integer;paydate date;posted_count integer;planned integer;begin
 select * into strict d from public.payroll_debts where id=p_id for update;
 select count(*) into posted_count from public.payroll_debt_schedule where debt_id=p_id and status='Posted';
 delete from public.payroll_debt_schedule where debt_id=p_id and status<>'Posted';
 remaining:=case when posted_count=0 then d.opening_balance else d.current_balance end;
 if d.deduction_basis='fixed_per_cutoff' then regular:=d.installment;planned:=ceil(remaining/regular)::int;
 elsif d.deduction_basis='fixed_per_month' then regular:=round(d.installment/2,2);planned:=ceil(remaining/regular)::int;
 else planned:=d.cutoff_count;regular:=round(remaining/planned,2);end if;
 planned:=greatest(1,least(planned,240));
 for i in 1..planned loop
  paydate:=private.payroll_debt_paydate(d.first_deduction_date,i-1);amount:=case when i=planned then remaining else least(regular,remaining) end;remaining:=greatest(round(remaining-amount,2),0);
  insert into public.payroll_debt_schedule(debt_id,sequence_no,payroll_date,scheduled_amount,balance_after) values(d.id,posted_count+i,paydate,amount,remaining);
 end loop;
 update public.payroll_debts set cutoff_count=planned,installment=regular,expected_final_date=private.payroll_debt_paydate(first_deduction_date,planned-1),updated_at=clock_timestamp() where id=d.id;
end$function$;
