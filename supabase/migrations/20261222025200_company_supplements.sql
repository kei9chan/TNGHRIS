-- Internal correction drafts only. There is no signature, submission or payroll transition here.
create table private.company_supplements (
  id uuid primary key default gen_random_uuid(),
  debt_id uuid not null references public.payroll_debts(id),
  original_id uuid not null references private.loan_acknowledgments(id),
  revision integer not null check (revision>0),
  basis text not null check (basis ~ '^[0-9a-f]{64}$'),
  fields jsonb not null check (jsonb_typeof(fields)='object' and octet_length(fields::text)<=20000),
  recorded_by uuid references public.hris_users(id),
  recorded_at timestamptz not null default clock_timestamp(),
  unique (debt_id,revision),
  check (recorded_by is not null or revision=1)
);
alter table private.company_supplements enable row level security;
revoke all on private.company_supplements from public,anon,authenticated;
create policy internal_only on private.company_supplements for all using(false) with check(false);

create function private.keep_supplement() returns trigger language plpgsql set search_path='' as $$
begin
  raise exception 'Supplement history is append-only.';
end $$;
revoke all on function private.keep_supplement() from public,anon,authenticated;
create trigger preserve_supplements before update or delete on private.company_supplements
  for each row execute function private.keep_supplement();

-- Recompute inside the transaction. Include the complete original, its attachments, the schedule
-- and the employer review revision. Never copy a signature to a new form or expose it in this RPC.
create function private.supplement_basis(d public.payroll_debts, a private.loan_acknowledgments)
returns text language sql stable set search_path='' set timezone='UTC' as $$
  select encode(sha256(convert_to(jsonb_build_array(
    to_jsonb(a),private.loan_terms(d),d.record_number,d.status,
    (select max(revision) from private.loan_party_reviews where debt_id=d.id),
    (select jsonb_agg(to_jsonb(doc) order by doc.id) from public.payroll_debt_documents doc where doc.debt_id=d.id)
  )::text,'UTF8')),'hex')
$$;
revoke all on function private.supplement_basis(public.payroll_debts,private.loan_acknowledgments) from public,anon,authenticated;

create function private.company_supplement(p_debt uuid,p_original uuid,p_revision integer,p_basis text,p_fields jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=public.current_hris_user_id();
  d public.payroll_debts; a private.loan_acknowledgments;
  prior private.company_supplements; key_now text; editable boolean; stale boolean;
  writing boolean:=p_fields is not null;
begin
  if actor is null then raise exception 'Sign in to review a supplement.'; end if;
  if writing then
    -- Serialize competing revisions; this never updates the parent row.
    select * into d from public.payroll_debts where id=p_debt and private.loan_can_view(scope_id) for update;
  else
    select * into d from public.payroll_debts where id=p_debt and private.loan_can_view(scope_id);
  end if;
  if d.id is null or actor=d.employee_id or d.debt_kind not in ('existing_loan','previous_debt')
    or d.debt_source is distinct from 'Company Loan'
    or not exists(select 1 from public.hris_users h join public.payroll_access_scopes s
      on s.business_unit_id=h.business_unit_id and s.kind='business_unit'
      where h.id=d.employee_id and s.id=d.scope_id) then
    raise exception 'Company supplement unavailable for this account or unit.';
  end if;
  select * into a from private.loan_acknowledgments where debt_id=d.id order by version desc limit 1;
  if a.id is distinct from p_original or a.employee_id is distinct from d.employee_id
    or a.state is distinct from 'Acknowledged' or a.responded_at is null or nullif(a.signature,'') is null
    or exists(select 1 from private.loan_signed_parties where acknowledgment_id=a.id) then
    raise exception 'Check the most recent signed original.';
  end if;
  key_now:=private.supplement_basis(d,a);
  select * into prior from private.company_supplements where debt_id=d.id order by revision desc limit 1;
  stale:=prior.id is not null and (prior.original_id<>a.id or prior.basis<>key_now);
  editable:=(prior.id is null or prior.original_id=a.id) and coalesce((private.loan_identity(d)->>'canEdit')::boolean,false);
  if writing then
    if not editable then raise exception 'This supplement is read only. Check your access and the underlying records.'; end if;
    if p_revision is distinct from coalesce(prior.revision,0) or p_basis is distinct from key_now then
      raise exception 'The record changed. Reopen the supplement before saving.';
    end if;
    if jsonb_typeof(p_fields)<>'object' or octet_length(p_fields::text)>20000 then raise exception 'Invalid draft.'; end if;
    if exists(select 1 from jsonb_each(p_fields) f where f.key not in
        ('employer','creditor','issued','method','original','paid','balance_as_of','opening','first_date',
         'cutoffs','installment','release','ledger','agreement','reason','evidence','pending','authority')
        or jsonb_typeof(f.value)<>'string' or length(p_fields->>f.key)>
          case when f.key in ('reason','evidence','pending','ledger','agreement') then 2400 else 400 end)
      or coalesce(length(btrim(p_fields->>'reason')),0)<3
      or p_fields->>'creditor' not in ('','ATHOUSANDCONCEPTS INC.','BAKEBEPH INC.')
      or p_fields->>'employer' not in ('','ATHOUSANDCONCEPTS INC.','BAKEBEPH INC.') then
      raise exception 'Check the draft fields and give a reason for correction.';
    end if;
    if prior.fields=p_fields then raise exception 'There are no changes to save.'; end if;
    insert into private.company_supplements(debt_id,original_id,revision,basis,fields,recorded_by)
      values(d.id,a.id,p_revision+1,key_now,p_fields,actor);
    stale:=false;
  end if;
  return jsonb_build_object('basis',key_now,'editable',editable,'stale',stale,
    'versions',coalesce((select jsonb_agg(jsonb_build_object(
      'revision',s.revision,'at',s.recorded_at,'fields',s.fields,'original',s.original_id,'basis',s.basis,
      'author',case when s.recorded_by is null then 'Initial review' else coalesce(u.full_name,'Reviewer') end
      ) order by s.revision desc) from private.company_supplements s
      left join public.hris_users u on u.id=s.recorded_by where s.debt_id=d.id and s.original_id=a.id),'[]'));
end $$;
revoke all on function private.company_supplement(uuid,uuid,integer,text,jsonb) from public,anon;
grant execute on function private.company_supplement(uuid,uuid,integer,text,jsonb) to authenticated;

-- Resolve the private function at creation time without granting private schema access.
create function public.get_company_supplement(p_debt uuid,p_original uuid) returns jsonb
  language sql security invoker set search_path=''
  return private.company_supplement(p_debt,p_original,null,null,null);
create function public.save_company_supplement(p_debt uuid,p_original uuid,p_revision integer,p_basis text,p_fields jsonb) returns jsonb
  language sql security invoker set search_path=''
  return private.company_supplement(p_debt,p_original,p_revision,p_basis,coalesce(p_fields,'null'::jsonb));
revoke all on function public.get_company_supplement(uuid,uuid),public.save_company_supplement(uuid,uuid,integer,text,jsonb) from public,anon;
grant execute on function public.get_company_supplement(uuid,uuid),public.save_company_supplement(uuid,uuid,integer,text,jsonb) to authenticated;
