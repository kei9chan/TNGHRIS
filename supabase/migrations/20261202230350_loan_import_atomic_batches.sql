create table private.loan_import_batches (
 actor uuid not null references public.hris_users(id), fingerprint text not null, records integer not null,
 created_at timestamptz not null default now(),primary key(actor,fingerprint)
);
alter table private.loan_import_batches enable row level security;
revoke all on private.loan_import_batches from public,anon,authenticated;
create function public.import_existing_loan_records(p_rows jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare actor uuid:=inventory_recon.actor(); fingerprint text:=md5(p_rows::text); row jsonb; existing public.payroll_debts; total integer:=0; done integer;
begin
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'Import 1–500 loan records';end if;
 perform pg_advisory_xact_lock(hashtextextended('loan-import:'||actor||':'||fingerprint,0));
 select records into done from private.loan_import_batches b where b.actor=actor and b.fingerprint=fingerprint;
 if done is not null then return done;end if;
 for row in select value from jsonb_array_elements(p_rows) loop
   if not private.payroll_debt_creator(private.payroll_employee_bu_scope((row->>'employeeId')::uuid)) then raise exception 'Loan creation access required' using errcode='42501';end if;
   select * into existing from public.payroll_debts d where d.employee_id=(row->>'employeeId')::uuid
   and d.authority_reference=nullif(btrim(row->>'authorityReference'),'') and d.issued_on=(row->>'issuedOn')::date and d.debt_source=btrim(row->>'source')
   and d.status not in ('Cancelled','Rejected') limit 1;
   if existing.id is not null then raise exception 'A loan with this employee, authority reference and issue date already exists';end if;
   perform public.create_payroll_debt_record(gen_random_uuid(),row);
   total:=total+1;
 end loop;
 insert into private.loan_import_batches(actor,fingerprint,records) values(actor,fingerprint,total);
 return total;
end $$;
revoke all on function public.import_existing_loan_records(jsonb) from public,anon;
grant execute on function public.import_existing_loan_records(jsonb) to authenticated;
