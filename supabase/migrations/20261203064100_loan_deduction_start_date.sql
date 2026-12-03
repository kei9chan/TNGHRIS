-- Reuse the canonical first_deduction_date; no changes to existing loan records.
-- Keep permissions and Jed → Finance → Regine routing intact.

CREATE OR REPLACE FUNCTION public.create_payroll_debt_record(p_id uuid, p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare employee uuid:=(p_payload->>'employeeId')::uuid;scope uuid:=private.payroll_employee_bu_scope(employee);actor uuid:=public.current_hris_user_id();kind text:=p_payload->>'kind';orig numeric;opening numeric;paid numeric;installment numeric;basis text:=p_payload->>'deductionBasis';term integer:=coalesce((p_payload->>'term')::integer,0);cutoffs integer;first_date date:=(p_payload->>'firstDate')::date;issued date:=(p_payload->>'issuedOn')::date;begin
 if p_id is null or not private.payroll_debt_creator(scope) or not private.payroll_package_permission(employee,scope,'view') or employee=actor then raise exception 'Scoped HR or authorized Manager access is required; own-debt entry is prohibited.' using errcode='42501';end if;
 if kind not in('existing_loan','previous_debt','external_nte_deduction') then raise exception 'Choose Loan, Debt, or authorized NTE deduction.';end if;
 orig:=private.payroll_net_money(jsonb_build_object('amount',p_payload->>'originalAmount'),'amount');opening:=private.payroll_net_money(jsonb_build_object('amount',p_payload->>'openingBalance'),'amount');paid:=private.payroll_net_money(jsonb_build_object('amount',coalesce(p_payload->>'amountPaid','0')),'amount');installment:=private.payroll_net_money(jsonb_build_object('amount',p_payload->>'installment'),'amount');
 if opening<=0 or opening>orig or abs((orig-opening)-paid)>.01 then raise exception 'Current balance plus amount already paid must equal the original amount.';end if;
 if basis not in('fixed_per_cutoff','fixed_per_month','remaining_cutoffs','remaining_months') or installment<=0 then raise exception 'Choose a repayment method and valid deduction amount.';end if;
 if basis like 'remaining_%' and term not between 1 and 120 then raise exception 'Enter a valid number of remaining cutoffs or months.';end if;
 cutoffs:=case when basis='remaining_months' then term*2 when basis='remaining_cutoffs' then term else ceil(opening/case when basis='fixed_per_month' then installment/2 else installment end)::int end;
 if first_date is null or extract(day from first_date) not in(5,20) then raise exception 'Choose a deduction start date on the 5th or 20th, in any month or year.';end if;
 if issued is null or first_date<issued then raise exception 'Deduction start date cannot be before the original loan date.';end if;
 if kind='external_nte_deduction' and length(btrim(coalesce(p_payload->>'authorityReference','')))<3 then raise exception 'A signed authority-to-deduct reference is required.';end if;
 insert into public.payroll_debts(id,scope_id,employee_id,debt_kind,debt_source,original_amount,opening_balance,current_balance,issued_on,repayment_method,term_count,cutoff_count,installment,first_deduction_date,expected_final_date,authority_reference,status,created_by,updated_by,amount_already_paid,installments_paid,deduction_basis,signed_on,notes)
 values(p_id,scope,employee,kind,btrim(p_payload->>'source'),orig,opening,opening,issued,case when basis like '%month%' then 'months' else 'cutoffs' end,greatest(term,1),greatest(cutoffs,1),installment,first_date,first_date,nullif(btrim(p_payload->>'authorityReference'),''),'Draft',actor,actor,paid,coalesce((p_payload->>'installmentsPaid')::integer,0),basis,(p_payload->>'signedOn')::date,nullif(btrim(p_payload->>'notes'),''));
 if p_payload->>'balanceAsOf' is not null then update public.payroll_debts set balance_as_of=(p_payload->>'balanceAsOf')::date where id=p_id;end if;
 if nullif(p_payload->>'lastDeductionDate','') is not null or nullif(p_payload->>'lastDeductionAmount','') is not null then
 update public.payroll_debts set prior_deduction_date=nullif(p_payload->>'lastDeductionDate','')::date,
 prior_deduction_amount=nullif(p_payload->>'lastDeductionAmount','')::numeric where id=p_id;
 end if;
 perform private.payroll_debt_rebuild_schedule(p_id);
 insert into public.payroll_debt_audit(debt_id,action,actor_id,reason,after_value) values(p_id,'Created draft',actor,case when kind='external_nte_deduction' then 'NTE record unavailable — signed authority to deduct provided' else 'Existing balance recorded' end,(select to_jsonb(d) from public.payroll_debts d where d.id=p_id));return p_id;
end$function$;

CREATE OR REPLACE FUNCTION public.import_loan_manual_deductions(p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=inventory_recon.actor(); r jsonb; d public.payroll_debts; paid numeric; cutoff date; count integer:=0; existing private.loan_manual_deductions;
begin
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'Upload 1–500 deductions';end if;
 for r in select value from jsonb_array_elements(p_rows) order by value->>'loan_reference' loop
   select * into strict d from public.payroll_debts where record_number=r->>'loan_reference' for update;
   if d.debt_kind not in ('existing_loan','previous_debt') or not private.loan_can_view(d.scope_id) or d.employee_id=actor then raise exception 'Loan administration access required' using errcode='42501';end if;
   if d.status not in ('Active','Paused') then raise exception 'Loan % must be approved first',d.record_number;end if;
   paid:=private.payroll_net_money(jsonb_build_object('amount',r->>'amount'),'amount');cutoff:=(r->>'payment_date')::date;
   if paid<=0 or paid>d.current_balance or cutoff is null or cutoff<d.balance_as_of or cutoff>(now() at time zone 'Asia/Manila')::date then raise exception 'Check the actual deduction amount and date for %',d.record_number;end if;
   if cutoff<d.first_deduction_date then raise exception 'Deduction for % cannot be before its deduction start date (%)',d.record_number,d.first_deduction_date;end if;
   if length(btrim(coalesce(r->>'reference','')))<3 or coalesce(r->>'proof_url','') !~ '^https://[^/[:space:]]+' then raise exception 'Provide a deduction reference and secure evidence link';end if;
   select * into existing from private.loan_manual_deductions where debt_id=d.id and lower(btrim(reference))=lower(btrim(r->>'reference')) and status<>'Rejected';
   if existing.id is not null then
     if existing.payment_date=cutoff and existing.amount=paid and existing.proof_url=r->>'proof_url' then continue;end if;
     raise exception 'Deduction reference already exists with different details';
   end if;
   if exists(select 1 from public.payroll_debt_postings where debt_id=d.id and payroll_date=cutoff) then raise exception 'This cutoff was already posted';end if;
   if paid+coalesce((select sum(amount) from private.loan_manual_deductions where debt_id=d.id and status like 'Pending%'),0)>d.current_balance then raise exception 'Pending deductions exceed remaining balance';end if;
   insert into private.loan_manual_deductions(id,debt_id,payment_date,amount,reference,proof_url,notes,created_by)
   values(coalesce((r->>'id')::uuid,gen_random_uuid()),d.id,cutoff,paid,btrim(r->>'reference'),r->>'proof_url',coalesce(r->>'notes',''),actor);
   count:=count+1;
 end loop;
 return count;
end $function$;

CREATE OR REPLACE FUNCTION public.review_loan_manual_deduction(p_id uuid, p_action text, p_comments text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=inventory_recon.actor(); m private.loan_manual_deductions; d public.payroll_debts; stage text; sid uuid;
begin
 select r.* into strict d from public.payroll_debts r join private.loan_manual_deductions x on x.debt_id=r.id where x.id=p_id for update of r;
 select * into strict m from private.loan_manual_deductions where id=p_id for update;
 if m.status='Posted' and p_action='approve' then return;end if;
 stage:=case m.status when 'Pending HR approval' then 'hr' when 'Pending Finance approval' then 'finance' when 'Pending Regine approval' then 'final' end;
 if stage is null or not private.loan_is_role(d.scope_id,stage) or d.employee_id=actor then raise exception 'Only the assigned reviewer for this step can decide' using errcode='42501';end if;
 if length(btrim(coalesce(p_comments,'')))<3 or p_action not in ('approve','reject') then raise exception 'Enter review comments';end if;
 if p_action='approve' and m.payment_date<d.first_deduction_date then raise exception 'Deduction for % cannot be before its deduction start date (%)',d.record_number,d.first_deduction_date;end if;
 if p_action='reject' then update private.loan_manual_deductions set status='Rejected',comments=p_comments where id=p_id;
 elsif stage='hr' then update private.loan_manual_deductions set status='Pending Finance approval',hr_by=actor,hr_at=now(),comments=p_comments where id=p_id;
 elsif stage='finance' then
   if m.hr_by is null then raise exception 'HR approval required';end if;
   update private.loan_manual_deductions set status='Pending Regine approval',finance_by=actor,finance_at=now(),comments=p_comments where id=p_id;
 else
   if m.hr_by is null or m.finance_by is null or d.status not in ('Active','Paused') or m.amount>d.current_balance then raise exception 'Check approval and available balance';end if;
   if exists(select 1 from public.payroll_debt_postings where debt_id=d.id and payroll_date=m.payment_date) then raise exception 'This cutoff is already posted';end if;
   select id into sid from public.payroll_debt_schedule where debt_id=d.id and payroll_date=m.payment_date;
   if sid is null then
     insert into public.payroll_debt_schedule(debt_id,sequence_no,payroll_date,scheduled_amount,balance_after)
     values(d.id,(select coalesce(max(sequence_no),0)+1 from public.payroll_debt_schedule where debt_id=d.id),m.payment_date,m.amount,d.current_balance-m.amount) returning id into sid;
   end if;
   insert into public.payroll_debt_postings(debt_id,schedule_id,employee_id,payroll_date,scheduled_amount,actual_amount,opening_balance,remaining_balance,posted_by)
   values(d.id,sid,d.employee_id,m.payment_date,m.amount,m.amount,d.current_balance,d.current_balance-m.amount,actor);
   update public.payroll_debt_schedule set status='Posted',actual_amount=m.amount,balance_after=d.current_balance-m.amount,posted_at=now() where id=sid;
   update public.payroll_debts set current_balance=current_balance-m.amount,status=case when current_balance=m.amount then 'Paid or closed' else status end,updated_by=actor,updated_at=now() where id=d.id;
   update private.loan_manual_deductions set status='Posted',final_by=actor,final_at=now(),comments=p_comments,opening_balance=d.current_balance,remaining_balance=d.current_balance-m.amount where id=p_id;
   insert into public.payroll_loan_ledger(employee_id,scope_id,account_ref,as_of,balance,installment,previous_id,source_ref,authorized_by)
   values(d.employee_id,d.scope_id,'DEBT-'||d.id,m.payment_date,d.current_balance-m.amount,d.installment,
   (select id from public.payroll_loan_ledger where employee_id=d.employee_id and account_ref='DEBT-'||d.id order by revision desc limit 1),m.reference,actor);
 end if;
 insert into public.payroll_debt_audit(debt_id,action,actor_id,reason,after_value)
 values(d.id,'Manual deduction '||stage||' '||p_action,actor,p_comments,jsonb_build_object('deduction',m.id,'amount',m.amount,'date',m.payment_date));
end $function$;
