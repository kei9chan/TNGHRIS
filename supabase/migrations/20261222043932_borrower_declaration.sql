-- Capture a receipt only for a new company signature. Existing forms and issued packets stay intact.
create table private.borrower_declarations (
  signature_id uuid primary key,
  original_id uuid not null references private.loan_acknowledgments(id),
  decision_id uuid unique references private.supplement_decisions(id),
  employee_id uuid not null,
  account_id uuid not null,
  declaration text not null,
  accepted_at timestamptz not null default now(),
  check (signature_id=coalesce(decision_id,original_id))
);
alter table private.borrower_declarations enable row level security;
revoke all on private.borrower_declarations from public,anon,authenticated;
create trigger preserve_declaration before update or delete on private.borrower_declarations
 for each row execute function private.keep_supplement();

create function private.capture_borrower_declaration(form_id uuid,decision uuid,accepted text)
returns void language plpgsql security definer set search_path='' as $$
declare
  statement_text constant text:='I confirm that I am the registered owner of the HRIS account currently being used and that I am personally executing this acknowledgment. I have reviewed and understood the loan details, outstanding balance and repayment schedule stated above. I voluntarily acknowledge my outstanding obligation to the identified lender. I agree that my electronic signature constitutes my personal confirmation and acceptance of this acknowledgment.';
  employee uuid:=public.current_hris_user_id();
  account uuid:=auth.uid();
begin
  if accepted is distinct from statement_text then
    raise exception 'Review and accept the account declaration before signing. Refresh if the form is out of date.';
  end if;
  perform 1 from public.hris_users h join private.loan_acknowledgments a on h.id=a.employee_id
    where a.id=form_id and h.id=employee and h.auth_user_id=account and lower(h.status)='active'
    and a.state='Acknowledged' and a.signature is not null
    and (decision is null or exists(select from private.supplement_decisions e where e.id=decision
      and e.original_id=a.id and e.actor=h.id and e.action='signed')) for share of h;
  if not found then raise exception 'Use your own active HRIS account to sign.' using errcode='42501';end if;
  insert into private.borrower_declarations(signature_id,original_id,decision_id,employee_id,account_id,declaration)
    values(coalesce(decision,form_id),form_id,decision,employee,account,statement_text);
end $$;
revoke all on function private.capture_borrower_declaration(uuid,uuid,text) from public,anon,authenticated;

-- Reuse the existing checks for role, original version, evidence and current terms.
alter function public.sign_loan_acknowledgment(uuid,text,text,integer) set schema private;
alter function private.sign_loan_acknowledgment(uuid,text,text,integer) rename to sign_before_declaration;
revoke all on function private.sign_before_declaration(uuid,text,text,integer) from public,anon,authenticated;
create function public.sign_loan_acknowledgment(p_id uuid,p_signature text,p_name text,p_revision integer default null,p_declaration text default null)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.sign_before_declaration(p_id,p_signature,p_name,p_revision);
  if exists(select from private.loan_acknowledgments a join public.payroll_debts d on d.id=a.debt_id
     where a.id=p_id and private.loan_agency(d.debt_source) is null) then
    perform private.capture_borrower_declaration(p_id,null,p_declaration);
  end if;
end $$;

-- Only expose the accepted wording on the authorized signed copy, never the login identifier.
create or replace function public.loan_acknowledgment_form(p_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with accessible as materialized (select private.loan_form_before_parties(p_id) v)
  select v||jsonb_build_object('identity',private.loan_identity(d,p_id))
    ||case when b.signature_id is null then '{}'::jsonb else jsonb_build_object('accountDeclaration',b.declaration) end
  from accessible join public.payroll_debts d on d.id=(v->>'loan_id')::uuid
  left join private.borrower_declarations b on b.signature_id=p_id and b.decision_id is null
$$;

-- Keep the receipt outside the packet Finance and HR already reviewed. A rejected
-- declaration rolls back the signature, status and related notices in one transaction.
revoke all on function private.supplement_review(uuid,text,jsonb,jsonb) from public,anon,authenticated;
create or replace function public.act_on_supplement_review(p_original uuid,p_action text,p_expected jsonb,p_input jsonb)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  result:=private.supplement_review(p_original,p_action,p_expected,p_input);
  if p_action='signed' then
    perform private.capture_borrower_declaration(p_original,(result->>'id')::uuid,p_input->>'declaration');
  end if;
  return result;
end $$;
create or replace function public.get_supplement_review(p_original uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare report jsonb; wording text;
begin
  report:=private.supplement_review(p_original,'read',null,null);
  if report->>'status'='signed' then
    select b.declaration into wording from private.borrower_declarations b
    join private.supplement_decisions e on b.decision_id=e.id
    where b.original_id=p_original and e.step=(report#>>'{key,step}')::integer
      and e.supplement_id=(report#>>'{key,draft}')::uuid;
    if wording is not null then report:=report||jsonb_build_object('accountDeclaration',wording);end if;
  end if;
  return report;
end $$;
revoke all on function public.sign_loan_acknowledgment(uuid,text,text,integer,text),
 public.loan_acknowledgment_form(uuid),public.act_on_supplement_review(uuid,text,jsonb,jsonb),
 public.get_supplement_review(uuid) from public,anon,authenticated;
grant execute on function public.sign_loan_acknowledgment(uuid,text,text,integer,text),
 public.loan_acknowledgment_form(uuid),public.act_on_supplement_review(uuid,text,jsonb,jsonb),
 public.get_supplement_review(uuid) to authenticated;
notify pgrst,'reload schema';
