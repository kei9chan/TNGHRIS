alter table public.payroll_debts add column balance_as_of date not null default (now() at time zone 'Asia/Manila')::date;
alter table public.payroll_debts add column hr_reviewed_by uuid references public.hris_users(id);
alter table public.payroll_debts add column hr_reviewed_at timestamptz;
alter table public.payroll_debts add column finance_reviewed_by uuid references public.hris_users(id);
alter table public.payroll_debts add column finance_reviewed_at timestamptz;
do $$ declare c record;begin
 for c in select conname from pg_constraint where conrelid='public.payroll_debts'::regclass and contype='c' and pg_get_constraintdef(oid) like '%status = ANY%' and pg_get_constraintdef(oid) not like '%debt_kind%' loop
 execute format('alter table public.payroll_debts drop constraint %I',c.conname);end loop;
end $$;
alter table public.payroll_debts add constraint payroll_debts_status_check check(status in ('Draft','Pending Approval','Pending HR approval','Pending Finance approval','Pending Regine approval','Returned for correction','Rejected','Approved','Active','Paused','Completed','Paid or closed','Cancelled'));

create function private.loan_role(p_scope uuid,p_role text) returns uuid language sql stable security definer set search_path='' as $$
 select case p_role when 'hr' then r.hr_id when 'finance' then r.finance_id when 'final' then r.bod_id when 'admin' then r.kay_id end
 from inventory_recon.routing r join public.payroll_access_scopes s on s.business_unit_id=r.unit where s.id=p_scope
$$;
create function private.loan_is_role(p_scope uuid,p_role text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.hris_users h where h.id=public.current_hris_user_id() and h.id=private.loan_role(p_scope,p_role) and lower(h.status)='active'
 and private.workflow_user_has_role(h.id,case p_role when 'hr' then 'HR Manager' when 'finance' then 'Finance Staff' else 'Board of Director' end))
$$;
create function private.loan_can_view(p_scope uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.payroll_debt_creator(p_scope) or private.payroll_debt_oversight_view(p_scope) or private.loan_is_role(p_scope,'hr') or private.loan_is_role(p_scope,'finance') or private.loan_is_role(p_scope,'final') or private.loan_is_role(p_scope,'admin')
$$;

alter table private.loan_acknowledgments add column signature text;
alter table private.loan_acknowledgments add column signer_name text;
alter table private.loan_acknowledgments add column consent_text text;
create function private.loan_transfer_consent() returns text language sql immutable set search_path='' as $$
 select 'I have reviewed the existing loan recorded here and acknowledge the opening balance as of the stated date. This entry transfers a loan previously issued to me into TNG HRIS for online recordkeeping. My signature confirms these recorded details. The original loan and repayment documents remain the source of its terms.'
$$;
CREATE OR REPLACE FUNCTION private.payroll_debt_creator(p_scope uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.loan_is_role(p_scope,'admin') or private.loan_is_role(p_scope,'hr') or private.payroll_debt_manager(p_scope)
    or private.payroll_debt_oversight_view(p_scope)
    or (
      (
        private.workflow_user_has_role(public.current_hris_user_id(), 'Manager')
        or private.workflow_user_has_role(public.current_hris_user_id(), 'Business Unit Manager')
      )
      and exists (
        select 1
        from public.payroll_access_scopes s
        join public.hris_users h on h.id = public.current_hris_user_id()
        where s.id = p_scope
          and s.kind = 'business_unit'
          and s.business_unit_id = h.business_unit_id
      )
    )
$function$
;
CREATE OR REPLACE FUNCTION private.inventory_legacy_debt_view(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d public.payroll_debts; own boolean;begin
 select * into d from public.payroll_debts where id=p_id;own:=d.employee_id=public.current_hris_user_id();
 if d.id is null or not(private.loan_can_view(d.scope_id) or private.payroll_debt_oversight_view(d.scope_id) or private.payroll_debt_is_designated_finance() or (own and d.status in('Active','Paused','Completed','Paid or closed'))) then raise exception 'Loan details are outside your authorized scope.' using errcode='42501';end if;
 return to_jsonb(d)||jsonb_build_object(
  'employeeName',(select full_name from public.hris_users where id=d.employee_id),'employeeCode',(select employee_id from public.hris_users where id=d.employee_id),
  'businessUnit',(select name from public.payroll_access_scopes where id=d.scope_id),'financeReviewer','Lenny Rose Casas · Finance',
  'totalPaid',d.original_amount-d.current_balance,'remainingCutoffs',(select count(*) from public.payroll_debt_schedule where debt_id=d.id and status='Scheduled' and scheduled_amount>0),
  'nextDeductionDate',(select min(payroll_date) from public.payroll_debt_schedule where debt_id=d.id and status='Scheduled' and scheduled_amount>0),
  'schedule',(select coalesce(jsonb_agg(to_jsonb(s) order by sequence_no),'[]') from public.payroll_debt_schedule s where debt_id=d.id),
  'documents',(select coalesce(jsonb_agg(to_jsonb(x)||jsonb_build_object('addedBy',a.full_name,'reviewer',r.full_name) order by x.added_at desc),'[]') from public.payroll_debt_documents x join public.hris_users a on a.id=x.added_by left join public.hris_users r on r.id=x.reviewed_by where x.debt_id=d.id),
  'audit',(select coalesce(jsonb_agg(jsonb_build_object('action',a.action,'reason',a.reason,'before',a.before_value,'after',a.after_value,'at',a.occurred_at,'actor',h.full_name) order by a.occurred_at desc),'[]') from public.payroll_debt_audit a join public.hris_users h on h.id=a.actor_id where a.debt_id=d.id));
end$function$
;
CREATE OR REPLACE FUNCTION private.loan_ack_snapshot(d payroll_debts)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('balance_as_of',d.balance_as_of,'record_origin','Existing loan transfer','reason',d.notes,'source',d.debt_source,'original',d.original_amount,'opening',d.opening_balance,
 'paid',d.amount_already_paid,'issued',d.issued_on,'installment',d.installment,'first_date',d.first_deduction_date,
 'basis',d.deduction_basis,'term',d.term_count,'authority',d.authority_reference)
$function$
;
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
 if first_date is null or extract(day from first_date) not in(5,20) then raise exception 'Select a standard payroll cycle released on the 5th or 20th.';end if;
 if kind='external_nte_deduction' and length(btrim(coalesce(p_payload->>'authorityReference','')))<3 then raise exception 'A signed authority-to-deduct reference is required.';end if;
 insert into public.payroll_debts(id,scope_id,employee_id,debt_kind,debt_source,original_amount,opening_balance,current_balance,issued_on,repayment_method,term_count,cutoff_count,installment,first_deduction_date,expected_final_date,authority_reference,status,created_by,updated_by,amount_already_paid,installments_paid,deduction_basis,signed_on,notes)
 values(p_id,scope,employee,kind,btrim(p_payload->>'source'),orig,opening,opening,issued,case when basis like '%month%' then 'months' else 'cutoffs' end,greatest(term,1),greatest(cutoffs,1),installment,first_date,first_date,nullif(btrim(p_payload->>'authorityReference'),''),'Draft',actor,actor,paid,coalesce((p_payload->>'installmentsPaid')::integer,0),basis,(p_payload->>'signedOn')::date,nullif(btrim(p_payload->>'notes'),''));
 if p_payload->>'balanceAsOf' is not null then update public.payroll_debts set balance_as_of=(p_payload->>'balanceAsOf')::date where id=p_id;end if;
 perform private.payroll_debt_rebuild_schedule(p_id);
 insert into public.payroll_debt_audit(debt_id,action,actor_id,reason,after_value) values(p_id,'Created draft',actor,case when kind='external_nte_deduction' then 'NTE record unavailable — signed authority to deduct provided' else 'Existing balance recorded' end,(select to_jsonb(d) from public.payroll_debts d where d.id=p_id));return p_id;
end$function$
;
update public.payroll_debts set updated_at=updated_at where debt_kind in ('existing_loan','previous_debt') and status not in ('Cancelled','Rejected','Completed','Paid or closed');
create function public.sign_loan_acknowledgment(p_id uuid,p_signature text,p_name text) returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=inventory_recon.actor(); a private.loan_acknowledgments; d public.payroll_debts; bytes bytea;
begin
 select r.* into d from public.payroll_debts r join private.loan_acknowledgments x on x.debt_id=r.id where x.id=p_id for update of r;
 select * into a from private.loan_acknowledgments where id=p_id for update;
 if a.employee_id is distinct from actor or d.status in ('Cancelled','Rejected','Completed','Paid or closed') then raise exception 'Acknowledgment unavailable' using errcode='42501';end if;
 if a.state<>'Pending' or a.version<>(select max(version) from private.loan_acknowledgments where debt_id=d.id) then raise exception 'Refresh and review the latest pending record';end if;
 if length(btrim(coalesce(p_name,'')))<3 or p_signature is null or length(p_signature)>400000 or p_signature !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' then raise exception 'Enter your full name and signature';end if;
 bytes:=decode(split_part(p_signature,',',2),'base64');
 if octet_length(bytes)<100 or encode(substring(bytes from 1 for 8),'hex')<>'89504e470d0a1a0a' then raise exception 'Invalid signature image';end if;
 update private.loan_acknowledgments set state='Acknowledged',signature=p_signature,signer_name=btrim(p_name),consent_text=private.loan_transfer_consent(),responded_at=now() where id=p_id;
 insert into public.payroll_debt_audit(debt_id,action,actor_id,reason,after_value)
 values(d.id,'Signed loan acknowledgment',actor,'Existing loan transfer acknowledged',jsonb_build_object('acknowledgment',a.id,'version',a.version,'snapshot',a.snapshot,'signer',btrim(p_name),'consent',private.loan_transfer_consent()));
 update telegram_private.jobs set state='cancelled' where entity_id=a.id and category='loan_ack' and state='pending';
end $$;
CREATE OR REPLACE FUNCTION public.loan_acknowledgment_list(p_scope uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=inventory_recon.actor(); oversight boolean;
begin
 oversight:=p_scope is not null and private.loan_can_view(p_scope);
 return (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'debt_id',d.id,'reference',d.record_number,'employee',h.full_name,
 'signature',a.signature,'signer_name',a.signer_name,'consent_text',coalesce(a.consent_text,private.loan_transfer_consent()),'version',a.version,'snapshot',a.snapshot,'state',a.state,'note',a.note,'created_at',a.created_at,'responded_at',a.responded_at,
 'own',a.employee_id=actor,'can_remind',oversight,'connected',exists(select 1 from telegram_private.accounts t where t.user_id=a.employee_id),
 'reminder_state',(select j.state from telegram_private.jobs j where j.entity_id=a.id and j.category='loan_ack' order by j.created_at desc limit 1)) order by a.created_at desc),'[]')
 from private.loan_acknowledgments a join public.payroll_debts d on d.id=a.debt_id join public.hris_users h on h.id=a.employee_id
 where (case when oversight then d.scope_id=p_scope else a.employee_id=actor end)
 and a.version=(select max(x.version) from private.loan_acknowledgments x where x.debt_id=a.debt_id)
 and d.status not in ('Cancelled','Rejected','Completed','Paid or closed'));
end $function$
;
CREATE OR REPLACE FUNCTION public.respond_loan_acknowledgment(p_id uuid, p_state text, p_note text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=inventory_recon.actor(); a private.loan_acknowledgments; d public.payroll_debts;
begin
 select r.* into d from public.payroll_debts r join private.loan_acknowledgments x on x.debt_id=r.id where x.id=p_id for update of r;
 select * into a from private.loan_acknowledgments where id=p_id for update;
 if a.employee_id is distinct from actor or d.status in ('Cancelled','Rejected','Completed','Paid or closed') then raise exception 'Acknowledgment unavailable' using errcode='42501';end if;
 if a.version<>(select max(version) from private.loan_acknowledgments where debt_id=d.id) then raise exception 'Loan details changed. Refresh and review the latest balance.';end if;
 if a.state<>'Pending' then raise exception 'A response is already recorded';end if;
 if p_state='Acknowledged' then raise exception 'Please sign the acknowledgment';end if;
 if p_state not in ('Acknowledged','Disputed') or p_state is null then raise exception 'Choose a response';end if;
 if p_state='Disputed' and length(btrim(p_note))<5 then raise exception 'Describe the discrepancy';end if;
 update private.loan_acknowledgments set state=p_state,note=left(btrim(p_note),2000),responded_at=now() where id=p_id;
 insert into public.payroll_debt_audit(debt_id,action,actor_id,reason,after_value)
 values(d.id,'Employee loan acknowledgment',actor,case when p_state='Acknowledged' then 'Employee confirmed the recorded loan balance' else left(p_note,2000) end,
 jsonb_build_object('acknowledgment',a.id,'version',a.version,'state',p_state,'snapshot',a.snapshot));
 update telegram_private.jobs set state='cancelled' where entity_id=a.id and category='loan_ack' and state='pending';
end $function$
;

alter function public.inventory_legacy_act_on_payroll_debt(uuid,text,text,jsonb) rename to loan_action_before_three_approvers;
revoke all on function public.loan_action_before_three_approvers(uuid,text,text,jsonb) from public,anon,authenticated;
create function public.inventory_legacy_act_on_payroll_debt(p_id uuid,p_action text,p_reason text,p_payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare d public.payroll_debts; actor uuid:=inventory_recon.actor(); stage text; result jsonb;
begin
 select * into strict d from public.payroll_debts where id=p_id for update;
 if d.debt_kind not in ('existing_loan','previous_debt') then return public.loan_action_before_three_approvers(p_id,p_action,p_reason,p_payload);end if;
 if length(btrim(coalesce(p_reason,'')))<3 then raise exception 'Enter review comments';end if;
 if p_action='submit' then
   result:=public.loan_action_before_three_approvers(p_id,p_action,p_reason,p_payload);
   update public.payroll_debts set status='Pending HR approval',hr_reviewed_by=null,hr_reviewed_at=null,finance_reviewed_by=null,finance_reviewed_at=null where id=p_id;
 elsif p_action in ('approve','return','reject','request_document') then
   stage:=case d.status when 'Pending HR approval' then 'hr' when 'Pending Finance approval' then 'finance' when 'Pending Regine approval' then 'final' end;
   if stage is null or not private.loan_is_role(d.scope_id,stage) or d.employee_id=actor then raise exception 'Only the assigned reviewer for this step can decide' using errcode='42501';end if;
   if p_action='approve' then
     if stage in ('finance','final') and not exists(select 1 from public.payroll_debt_documents where debt_id=d.id and status='Accepted') then raise exception 'Finance must accept supporting evidence';end if;
     if stage='hr' then
       update public.payroll_debts set status='Pending Finance approval',hr_reviewed_by=actor,hr_reviewed_at=now() where id=p_id;
     elsif stage='finance' then
       if d.hr_reviewed_by is null then raise exception 'Jed must approve first';end if;
       update public.payroll_debts set status='Pending Regine approval',finance_reviewed_by=actor,finance_reviewed_at=now() where id=p_id;
     else
       if d.hr_reviewed_by is null or d.finance_reviewed_by is null then raise exception 'HR and Finance approval required';end if;
       update public.payroll_debts set status='Active',approved_by=actor,approved_at=now() where id=p_id;
       insert into public.payroll_loan_ledger(employee_id,scope_id,account_ref,as_of,balance,installment,previous_id,source_ref,authorized_by)
       values(d.employee_id,d.scope_id,'DEBT-'||d.id,d.balance_as_of,d.current_balance,least(d.installment,d.current_balance),
       (select id from public.payroll_loan_ledger where employee_id=d.employee_id and account_ref='DEBT-'||d.id order by revision desc limit 1),d.authority_reference,actor);
     end if;
   else update public.payroll_debts set status=case when p_action='reject' then 'Rejected' else 'Returned for correction' end,returned_reason=p_reason where id=p_id;
   end if;
 else raise exception 'Record an approved manual deduction to reduce this loan balance';end if;
 update public.payroll_debts set updated_by=actor,updated_at=now(),approval_comments=p_reason where id=p_id;
 insert into public.payroll_debt_audit(debt_id,action,actor_id,reason,before_value,after_value)
 values(p_id,coalesce(stage,'creator')||' '||p_action,actor,p_reason,to_jsonb(d),(select to_jsonb(x) from public.payroll_debts x where id=p_id));
 return private.payroll_debt_view(p_id);
end $$;
revoke all on function public.inventory_legacy_act_on_payroll_debt(uuid,text,text,jsonb) from public,anon,authenticated;

update public.payroll_debts set status='Pending HR approval' where debt_kind in ('existing_loan','previous_debt') and status='Pending Finance approval' and hr_reviewed_by is null;

create table private.loan_manual_deductions(
 id uuid primary key,
 debt_id uuid not null references public.payroll_debts(id),
 payment_date date not null,
 amount numeric(16,2) not null check(amount>0),
 reference text not null,
 proof_url text not null check(proof_url ~ '^https://'),
 notes text not null default '',
 status text not null default 'Pending HR approval' check(status in ('Pending HR approval','Pending Finance approval','Pending Regine approval','Posted','Rejected')),
 created_by uuid not null references public.hris_users(id),created_at timestamptz not null default now(),
 hr_by uuid references public.hris_users(id),hr_at timestamptz,
 finance_by uuid references public.hris_users(id),finance_at timestamptz,
 final_by uuid references public.hris_users(id),final_at timestamptz,
 comments text, opening_balance numeric(16,2),remaining_balance numeric(16,2)
);
create unique index loan_manual_reference_unique on private.loan_manual_deductions(debt_id,lower(btrim(reference))) where status<>'Rejected';
create unique index loan_manual_cutoff_unique on private.loan_manual_deductions(debt_id,payment_date) where status<>'Rejected';
alter table private.loan_manual_deductions enable row level security;
revoke all on private.loan_manual_deductions from public,anon,authenticated;

create function public.import_loan_manual_deductions(p_rows jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare actor uuid:=inventory_recon.actor(); r jsonb; d public.payroll_debts; paid numeric; cutoff date; count integer:=0; existing private.loan_manual_deductions;
begin
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'Upload 1–500 deductions';end if;
 for r in select value from jsonb_array_elements(p_rows) order by value->>'loan_reference' loop
   select * into strict d from public.payroll_debts where record_number=r->>'loan_reference' for update;
   if d.debt_kind not in ('existing_loan','previous_debt') or not private.loan_can_view(d.scope_id) or d.employee_id=actor then raise exception 'Loan administration access required' using errcode='42501';end if;
   if d.status not in ('Active','Paused') then raise exception 'Loan % must be approved first',d.record_number;end if;
   paid:=private.payroll_net_money(jsonb_build_object('amount',r->>'amount'),'amount');cutoff:=(r->>'payment_date')::date;
   if paid<=0 or paid>d.current_balance or cutoff is null or cutoff<d.balance_as_of or cutoff>(now() at time zone 'Asia/Manila')::date then raise exception 'Check the actual deduction amount and date for %',d.record_number;end if;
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
end $$;

create function public.review_loan_manual_deduction(p_id uuid,p_action text,p_comments text) returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=inventory_recon.actor(); m private.loan_manual_deductions; d public.payroll_debts; stage text; sid uuid;
begin
 select r.* into strict d from public.payroll_debts r join private.loan_manual_deductions x on x.debt_id=r.id where x.id=p_id for update of r;
 select * into strict m from private.loan_manual_deductions where id=p_id for update;
 if m.status='Posted' and p_action='approve' then return;end if;
 stage:=case m.status when 'Pending HR approval' then 'hr' when 'Pending Finance approval' then 'finance' when 'Pending Regine approval' then 'final' end;
 if stage is null or not private.loan_is_role(d.scope_id,stage) or d.employee_id=actor then raise exception 'Only the assigned reviewer for this step can decide' using errcode='42501';end if;
 if length(btrim(coalesce(p_comments,'')))<3 or p_action not in ('approve','reject') then raise exception 'Enter review comments';end if;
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
   values(d.employee_id,d.scope_id,'DEBT-'||d.id,m.payment_date,d.current_balance-m.amount,least(d.installment,d.current_balance-m.amount),
   (select id from public.payroll_loan_ledger where employee_id=d.employee_id and account_ref='DEBT-'||d.id order by revision desc limit 1),m.reference,actor);
 end if;
 insert into public.payroll_debt_audit(debt_id,action,actor_id,reason,after_value)
 values(d.id,'Manual deduction '||stage||' '||p_action,actor,p_comments,jsonb_build_object('deduction',m.id,'amount',m.amount,'date',m.payment_date));
end $$;

create function public.company_loan_register() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=inventory_recon.actor();
begin
 return jsonb_build_object(
 'can_admin',exists(select 1 from public.payroll_access_scopes s where s.kind='business_unit' and private.loan_can_view(s.id)),
 'scopes',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'can_create',private.payroll_debt_creator(s.id)) order by s.name),'[]') from public.payroll_access_scopes s where s.kind='business_unit' and private.loan_can_view(s.id)),
 'loans',(select coalesce(jsonb_agg(private.payroll_debt_view(d.id)||jsonb_build_object(
 'can_review',d.employee_id<>actor and private.loan_is_role(d.scope_id,case d.status when 'Pending HR approval' then 'hr' when 'Pending Finance approval' then 'finance' when 'Pending Regine approval' then 'final' end),
 'acknowledgment',(select to_jsonb(a) from private.loan_acknowledgments a where a.debt_id=d.id order by version desc limit 1),
 'last_deduction',(select jsonb_build_object('date',p.payroll_date,'amount',p.actual_amount) from public.payroll_debt_postings p where p.debt_id=d.id order by p.payroll_date desc limit 1))
 order by d.created_at desc),'[]') from public.payroll_debts d where d.debt_kind in ('existing_loan','previous_debt') and private.loan_can_view(d.scope_id)),
 'deductions',(select coalesce(jsonb_agg(to_jsonb(m)||jsonb_build_object('employee',h.full_name,'loan_reference',d.record_number,'business_unit',s.name,
 'can_review',d.employee_id<>actor and private.loan_is_role(d.scope_id,case m.status when 'Pending HR approval' then 'hr' when 'Pending Finance approval' then 'finance' when 'Pending Regine approval' then 'final' end))
 order by m.created_at desc),'[]') from private.loan_manual_deductions m join public.payroll_debts d on d.id=m.debt_id join public.hris_users h on h.id=d.employee_id join public.payroll_access_scopes s on s.id=d.scope_id where private.loan_can_view(d.scope_id)));
end $$;

do $$
declare definition text:=pg_get_functiondef('public.post_payroll_debt_deduction(uuid,date,uuid)'::regprocedure);
begin
 execute replace(definition,'if not private.payroll_debt_manager(d.scope_id)',E'if d.debt_kind in (''existing_loan'',''previous_debt'') then raise exception ''Use the approved manual deduction workflow'';end if;\n if not private.payroll_debt_manager(d.scope_id)');
end $$;
revoke all on function private.loan_role(uuid,text),private.loan_is_role(uuid,text),private.loan_can_view(uuid),private.loan_transfer_consent() from public,anon,authenticated;
revoke all on function public.sign_loan_acknowledgment(uuid,text,text),public.import_loan_manual_deductions(jsonb),public.review_loan_manual_deduction(uuid,text,text),public.company_loan_register() from public,anon;
grant execute on function public.sign_loan_acknowledgment(uuid,text,text),public.import_loan_manual_deductions(jsonb),public.review_loan_manual_deduction(uuid,text,text),public.company_loan_register() to authenticated;
