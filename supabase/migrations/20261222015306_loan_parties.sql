-- Phase 1. Append-only identity records. No backfill, renames of units or changes to payroll amounts.
create table private.loan_party_reviews (
  id uuid primary key default gen_random_uuid(),
  debt_id uuid not null references public.payroll_debts(id),
  revision integer not null check (revision > 0),
  parties jsonb not null,
  verified boolean not null,
  terms jsonb not null,
  evidence jsonb not null,
  recorded_by uuid not null references public.hris_users(id),
  recorded_at timestamptz not null default now(),
  unique(debt_id,revision)
);
create table private.loan_signed_parties (
  acknowledgment_id uuid primary key references private.loan_acknowledgments(id),
  review_id uuid references private.loan_party_reviews(id),
  parties jsonb not null
);
alter table private.loan_party_reviews enable row level security;
alter table private.loan_signed_parties enable row level security;
revoke all on private.loan_party_reviews,private.loan_signed_parties from public,anon,authenticated;

-- Only recognized agency products bypass company reconciliation. Unknown sources fail closed.
create function private.loan_agency(source text) returns text language sql immutable set search_path='' as $$
  select case
    when btrim(source) ~* '^sss (salary|calamity|emergency) loan$' then 'Social Security System'
    when btrim(source) ~* '^(hdmf|pag[- ]?ibig) (salary|calamity|emergency) loan$' then 'Home Development Mutual Fund (Pag-IBIG Fund)'
  end
$$;

create function private.loan_entity(name text) returns jsonb language sql immutable set search_path='' as $$
  select case regexp_replace(upper(name),'[[:space:].,]+','','g')
    when 'ATHOUSANDCONCEPTSINC' then jsonb_build_object('name','ATHOUSANDCONCEPTS INC.','registration','CS201736039')
    when 'BAKEBEPHINC' then jsonb_build_object('name','BAKEBEPH INC.','registration','CS202000965')
  end
$$;
create function private.loan_parties(d public.payroll_debts, fields jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  unit text := (select name from public.payroll_access_scopes where id=d.scope_id);
  agency text := private.loan_agency(d.debt_source);
  employer jsonb; creditor jsonb; suggested jsonb;
begin
  suggested:=private.loan_entity(case
    when unit ~* '^(TNG( *\(Corporation\))?|The Dessert Museum|TDM|ATHOUSANDCONCEPTS INC[.]?)$' then 'ATHOUSANDCONCEPTS INC.'
    when unit ~* '^Bakebe( |$)' then 'BAKEBEPH INC.' end);
  employer:=coalesce(private.loan_entity(fields->>'employer'),suggested);
  if agency is null then creditor:=private.loan_entity(fields->>'creditor');
  else creditor:=jsonb_build_object('name',agency);end if;
  return jsonb_build_object('employer',employer,'creditor',creditor,
    'tradeName',case when unit ~* '^(The Dessert Museum|TDM)$' and employer->>'registration'='CS201736039'
      then 'The Dessert Museum' end);
end $$;

-- Match the economic loan even if a repeated CSV has a changed note, reference or missing issue date.
create function private.loan_repeat(emp uuid, amount numeric, start_date date, issued date, authority text, exclude_id uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select from public.payroll_debts old
    where old.employee_id=emp and old.id is distinct from exclude_id
      and old.debt_kind in ('existing_loan','previous_debt') and private.loan_agency(old.debt_source) is null
      and old.status not in ('Cancelled','Rejected')
      and ((old.original_amount=amount and (old.first_deduction_date=start_date or old.issued_on=issued))
        or nullif(lower(btrim(authority)),'')=lower(btrim(old.authority_reference))))
$$;
create function private.loan_terms(d public.payroll_debts) returns jsonb language sql stable set search_path='' as $$
  select private.loan_ack_snapshot(d)||jsonb_build_object('employee',d.employee_id,'scope',d.scope_id,
    'cutoffs',d.cutoff_count,'last',d.expected_final_date,'paidCount',d.installments_paid,'signedOn',d.signed_on,
    'priorDate',d.prior_deduction_date,'priorAmount',d.prior_deduction_amount,
    'dates',(select jsonb_agg(jsonb_build_array(s.payroll_date,s.scheduled_amount) order by s.sequence_no)
       from public.payroll_debt_schedule s where s.debt_id=d.id))
$$;

create function private.loan_review_issues(d public.payroll_debts) returns text[]
language plpgsql stable set search_path='' as $$
declare issues text[]:='{}'; months integer;
begin
  if private.loan_repeat(d.employee_id,d.original_amount,d.first_deduction_date,d.issued_on,d.authority_reference,d.id) then
    issues:=array_append(issues,'Check a possible duplicate loan.');end if;
  if d.first_deduction_date<d.balance_as_of then
    issues:=array_append(issues,'The first deduction predates the opening balance. Reconcile prior payments.');end if;
  months:=(regexp_match(d.notes,'([0-9]{1,3})[[:space:]]*months?\M','i'))[1]::integer;
  if months is not null and months*2<>d.cutoff_count then
    issues:=array_append(issues,format('The note says %s months. The schedule has %s paydays. Confirm the agreed term.',months,d.cutoff_count));end if;
  if length(btrim(coalesce(d.authority_reference,'')))<3 or d.signed_on is null then
    issues:=array_append(issues,'Verify the signed payroll authority and its date.');end if;
  if not exists(select from public.payroll_debt_documents x where x.debt_id=d.id and x.status not in ('Missing','Rejected','Link unavailable')) then
    issues:=array_append(issues,'Attach supporting evidence.');end if;
  if d.issued_on>d.balance_as_of or d.original_amount<>d.amount_already_paid+d.opening_balance or
     not exists(select from public.payroll_debt_schedule s where s.debt_id=d.id
       having count(*)=d.cutoff_count and sum(s.scheduled_amount)=d.opening_balance
         and min(s.payroll_date)=d.first_deduction_date and max(s.payroll_date)=d.expected_final_date) then
    issues:=array_append(issues,'Reconcile the release date, payments, opening balance and scheduled total.');end if;
  return issues;
end $$;

-- Identity metadata never replaces a previously signed acknowledgment. Details of proof stay with reviewers.
create function private.loan_identity(d public.payroll_debts, form_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  r private.loan_party_reviews; a private.loan_acknowledgments; bound private.loan_signed_parties;
  company boolean:=private.loan_agency(d.debt_source) is null; actor uuid:=public.current_hris_user_id();
  issues text[]:='{}'; checked boolean; can_edit boolean; parties jsonb;
begin
  if d.debt_kind not in ('existing_loan','previous_debt') then return null;end if;
  select * into r from private.loan_party_reviews where debt_id=d.id order by revision desc limit 1;
  select * into a from private.loan_acknowledgments where debt_id=d.id and (form_id is null or id=form_id) order by version desc limit 1;
  select * into bound from private.loan_signed_parties where acknowledgment_id=a.id;
  parties:=coalesce(bound.parties,r.parties,private.loan_parties(d,'{}'));
  checked:=coalesce(r.verified and r.terms=private.loan_terms(d),false);
  can_edit:=actor is not null and actor<>d.employee_id and d.status in ('Draft','Returned for correction')
    and (private.payroll_debt_creator(d.scope_id) or private.loan_is_role(d.scope_id,'finance'))
    and bound.acknowledgment_id is null;
  if company and d.status not in ('Active','Completed','Paid or closed','Paused','Cancelled','Rejected') then
    issues:=private.loan_review_issues(d);
    if not checked then issues:=array_append(issues,'Confirm the employer, creditor, release and repayment history.');end if;
    if a.state='Disputed' then issues:=array_append(issues,'Resolve the employee discrepancy.');
    elsif a.state='Acknowledged' and (bound.review_id is null or bound.review_id is distinct from r.id) then
      issues:=array_append(issues,'The signed form has no verified parties. Preserve it and obtain a separate signed supplement.');end if;
  end if;
  return parties||jsonb_build_object('company',company,'revision',coalesce(r.revision,0),'verified',checked,
    'canEdit',coalesce(can_edit,false),'signedWithParties',bound.acknowledgment_id is not null,
    'canSign',not company or (checked and cardinality(issues)=0),
    'blocked',company and (cardinality(issues)>0 or a.state is distinct from 'Acknowledged' or bound.review_id is null),
    'issues',case when form_id is null then to_jsonb(issues) else '[]'::jsonb end);
end $$;

-- A verified review must be tied to this employee, the exact schedule, evidence and the current revision.
create function public.review_loan_parties(p_id uuid,p_revision integer,p_fields jsonb,p_verify boolean)
returns void language plpgsql security definer set search_path='' as $$
declare d public.payroll_debts; actor uuid:=public.current_hris_user_id(); info jsonb; parties jsonb; issues text[];
  proof jsonb:='{}'; k text;
begin
  select * into d from public.payroll_debts where id=p_id for update;
  if not found or actor is null or not coalesce(private.loan_can_view(d.scope_id),false)
    or not coalesce((private.loan_identity(d)->>'canEdit')::boolean,false) then
    raise exception 'Only an authorized reviewer can record parties for an editable loan.' using errcode='42501';end if;
  info:=private.loan_identity(d);
  if p_revision is distinct from (info->>'revision')::int then raise exception 'Review changed. Reload this loan.';end if;
  if jsonb_typeof(p_fields) is distinct from 'object' or p_verify is null then raise exception 'Invalid review';end if;
  parties:=private.loan_parties(d,p_fields);
  if nullif(btrim(p_fields->>'employer'),'') is not null and private.loan_entity(p_fields->>'employer') is null
    or private.loan_agency(d.debt_source) is null and nullif(btrim(p_fields->>'creditor'),'') is not null and private.loan_entity(p_fields->>'creditor') is null
  then raise exception 'Use registered legal names from the entity list.';end if;
  if p_verify then
    if p_fields->>'confirm' is distinct from 'yes' then raise exception 'Confirm the evidence check.';end if;
    if parties#>>'{employer,registration}' is null or parties#>>'{creditor,name}' is null or
        private.loan_entity(p_fields->>'employer') is distinct from parties->'employer' then raise exception 'Confirm both legal parties.';end if;
    if private.loan_agency(d.debt_source) is null then
      issues:=private.loan_review_issues(d);
      if cardinality(issues)>0 then raise exception '%',array_to_string(issues,' ');end if;
      if (p_fields->>'cutoffs')::int is distinct from d.cutoff_count or (p_fields->>'released')::date is distinct from d.issued_on
        or (p_fields->>'credited')::numeric is distinct from d.amount_already_paid
        or (p_fields->>'first')::date is distinct from d.first_deduction_date then
          raise exception 'The release date, credits or agreed schedule differ. Resolve the discrepancy before verification.';end if;
      foreach k in array array['releaseRef','ledgerRef','authorityRef'] loop
        if length(btrim(coalesce(p_fields->>k,''))) not between 3 and 180 then raise exception 'Provide release, ledger and authority references.';end if;
        proof:=proof||jsonb_build_object(k,btrim(p_fields->>k));
      end loop;
      if proof->>'authorityRef' is distinct from btrim(d.authority_reference) then raise exception 'Authority reference differs from the loan.';end if;
    end if;
  end if;
  insert into private.loan_party_reviews(debt_id,revision,parties,verified,terms,evidence,recorded_by)
    values(d.id,p_revision+1,parties,p_verify,private.loan_terms(d),proof,actor);
  insert into public.payroll_debt_audit(debt_id,actor_id,action,reason,after_value)
    values(d.id,actor,'Loan identity',case when p_verify then 'Verified parties and evidence' else 'Proposed parties only' end,
      jsonb_build_object('revision',p_revision+1,'parties',parties,'verified',p_verify));
end $$;

-- Protect every write route, including older clients and CSV rows with different fingerprints.
create function private.guard_loan_transition() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.debt_kind not in ('existing_loan','previous_debt') or private.loan_agency(new.debt_source) is not null then return new;end if;
  if tg_op='INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('loan-entry:'||new.employee_id::text,0));
    if private.loan_repeat(new.employee_id,new.original_amount,new.first_deduction_date,new.issued_on,new.authority_reference,null) then
      raise exception 'Possible duplicate company loan. Check the existing record before creating another.';end if;
    if new.status not in ('Draft','Returned for correction') then raise exception 'Start with a draft.';end if;
  elsif new.status is distinct from old.status and new.status in ('Pending HR approval','Pending Finance approval','Pending Regine approval','Pending Approval','Approved','Active')
    and old.status not in ('Active','Paused') and coalesce((private.loan_identity(new)->>'blocked')::boolean,true) then
    raise exception 'Company loan blocked. Verify evidence and obtain an acknowledgment with the confirmed parties.';
  end if;
  return new;
end $$;
create trigger guard_loan_transition before insert or update of status on public.payroll_debts
  for each row execute function private.guard_loan_transition();

-- Retain the existing amount, schedule, permission, attachment, signature and routing implementations.
alter function public.create_payroll_debt_record(uuid,jsonb) set schema private;
alter function private.create_payroll_debt_record(uuid,jsonb) rename to create_debt_before_parties;
create function public.create_payroll_debt_record(p_id uuid,p_payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare debt uuid;
begin
  debt:=private.create_debt_before_parties(p_id,p_payload);
  if p_payload->>'kind' in ('existing_loan','previous_debt') and
     (nullif(btrim(p_payload->>'employer'),'') is not null or nullif(btrim(p_payload->>'creditor'),'') is not null)
  then perform public.review_loan_parties(debt,0,p_payload,false);end if;
  return debt;
end $$;

alter function private.payroll_debt_view(uuid) rename to debt_view_before_parties;
create function private.payroll_debt_view(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v jsonb:=private.debt_view_before_parties(p_id);
begin
  if v->>'debt_kind' in ('existing_loan','previous_debt') then
    v:=v||jsonb_build_object('identity',(select private.loan_identity(d) from public.payroll_debts d where d.id=p_id));
  end if;
  return v;
end $$;

alter function public.loan_acknowledgment_form(uuid) set schema private;
alter function private.loan_acknowledgment_form(uuid) rename to loan_form_before_parties;
create function public.loan_acknowledgment_form(p_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  with accessible as materialized (select private.loan_form_before_parties(p_id) v)
  select v||jsonb_build_object('identity',private.loan_identity(d,p_id))
  from accessible join public.payroll_debts d on d.id=(v->>'loan_id')::uuid
$$;

alter function public.loan_acknowledgment_list(uuid) set schema private;
alter function private.loan_acknowledgment_list(uuid) rename to loan_list_before_parties;
create function public.loan_acknowledgment_list(p_scope uuid default null) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(v||jsonb_build_object('identity',private.loan_identity(d,(v->>'id')::uuid)) order by n),'[]')
  from jsonb_array_elements(private.loan_list_before_parties(p_scope)) with ordinality as item(v,n)
  join public.payroll_debts d on d.id=(v->>'debt_id')::uuid
$$;

-- A new signature can bind only the revision the employee actually saw. No update to historic snapshots.
alter function public.sign_loan_acknowledgment(uuid,text,text) set schema private;
alter function private.sign_loan_acknowledgment(uuid,text,text) rename to sign_before_parties;
create function public.sign_loan_acknowledgment(p_id uuid,p_signature text,p_name text,p_revision integer default null)
returns void language plpgsql security definer set search_path='' as $$
declare d public.payroll_debts; info jsonb; review uuid;
begin
  select b.* into d from public.payroll_debts b join private.loan_acknowledgments a on a.debt_id=b.id
    where a.id=p_id and a.employee_id=public.current_hris_user_id() and a.employee_id=b.employee_id for update of b;
  if not found then raise exception 'Acknowledgment unavailable' using errcode='42501';end if;
  info:=private.loan_identity(d,p_id);
  if (info->>'company')::boolean and not coalesce((info->>'canSign')::boolean,false) then
    raise exception 'Company loan review is incomplete. You may report a discrepancy.';end if;
  if (p_revision is not null or (info->>'company')::boolean) and p_revision is distinct from (info->>'revision')::int then
    raise exception 'Loan parties changed. Refresh and review the current form.';end if;
  perform private.sign_before_parties(p_id,p_signature,p_name);
  if p_revision is not null then
    select id into review from private.loan_party_reviews where debt_id=d.id and revision=p_revision;
    insert into private.loan_signed_parties(acknowledgment_id,review_id,parties)
      values(p_id,review,jsonb_build_object('employer',info->'employer','creditor',info->'creditor','tradeName',info->'tradeName'));
  end if;
end $$;

-- Flag pending imports before the user attempts to create a second loan.
create or replace function public.get_loan_csv_review(p_scope uuid default null) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'revision',d.revision,'employee',h.full_name,'code',h.employee_id,'unit',s.name,
  'raw',d.source_row,'values',d.draft_values,'createdAt',d.created_at,
  'possibleDuplicate',private.loan_agency(d.draft_values->>'source') is null and
    exists(select from public.payroll_debts b where b.employee_id=d.employee_id
      and b.debt_kind in ('existing_loan','previous_debt') and private.loan_agency(b.debt_source) is null
      and b.status not in ('Cancelled','Rejected') and b.original_amount=case
        when (d.draft_values->>'originalAmount') ~ '^[0-9]{1,12}([.][0-9]{1,2})?$' then (d.draft_values->>'originalAmount')::numeric end
      and b.first_deduction_date::text=d.draft_values->>'firstDate'))
  order by d.created_at,h.full_name,d.id),'[]'::jsonb)
 from private.pending_loan_csv_rows(p_scope) d join public.hris_users h on h.id=d.employee_id
 join public.payroll_access_scopes s on s.id=d.scope_id
$$;

revoke all on function private.loan_entity(text),private.loan_agency(text),private.loan_terms(public.payroll_debts),
 private.loan_parties(public.payroll_debts,jsonb),private.loan_repeat(uuid,numeric,date,date,text,uuid),
 private.loan_review_issues(public.payroll_debts),private.loan_identity(public.payroll_debts,uuid),
 private.guard_loan_transition(),private.create_debt_before_parties(uuid,jsonb),private.debt_view_before_parties(uuid),
 private.payroll_debt_view(uuid),private.loan_form_before_parties(uuid),private.loan_list_before_parties(uuid),
 private.sign_before_parties(uuid,text,text) from public,anon,authenticated;
revoke all on function public.create_payroll_debt_record(uuid,jsonb),public.review_loan_parties(uuid,integer,jsonb,boolean),
 public.sign_loan_acknowledgment(uuid,text,text,integer),public.loan_acknowledgment_form(uuid),
 public.loan_acknowledgment_list(uuid),public.get_loan_csv_review(uuid) from public,anon,authenticated;
grant execute on function public.create_payroll_debt_record(uuid,jsonb),public.review_loan_parties(uuid,integer,jsonb,boolean),
 public.sign_loan_acknowledgment(uuid,text,text,integer),public.loan_acknowledgment_form(uuid),
 public.loan_acknowledgment_list(uuid),public.get_loan_csv_review(uuid) to authenticated;
notify pgrst,'reload schema';
