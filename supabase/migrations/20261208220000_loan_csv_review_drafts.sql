-- Import intake holds incomplete source values outside payroll schedules until HR completes a draft.
create table private.loan_csv_drafts (
 id uuid primary key default gen_random_uuid(),
 employee_id uuid not null references public.hris_users(id),
 scope_id uuid not null references public.payroll_access_scopes(id),
 fingerprint text not null,
 source_row jsonb not null,
 draft_values jsonb not null,
 manual_match boolean not null,
 created_by uuid not null references public.hris_users(id),
 created_at timestamptz not null default now(),
 updated_by uuid not null references public.hris_users(id),
 updated_at timestamptz not null default now(),
 revision integer not null default 1,
 debt_id uuid references public.payroll_debts(id),
 unique(fingerprint)
);
create index loan_csv_needs_review on private.loan_csv_drafts(employee_id,created_at) where debt_id is null;
alter table private.loan_csv_drafts enable row level security;
revoke all on private.loan_csv_drafts from public,anon,authenticated;

create function private.loan_csv_allowed(p_employee uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.hris_users h join public.payroll_access_scopes s
   on s.business_unit_id=h.business_unit_id and s.kind='business_unit'
   where h.id=p_employee and lower(h.status)='active' and not coalesce(h.is_duplicate,false)
   and auth.uid() is not null and h.id<>public.current_hris_user_id()
   and private.payroll_debt_creator(s.id) and private.payroll_package_permission(h.id,s.id,'view'))
$$;

create function public.get_loan_import_employees() returns jsonb
language sql stable security definer set search_path='' as $$
 with allowed as materialized (
   select s.id,s.name,s.business_unit_id from public.payroll_access_scopes s
   where auth.uid() is not null and public.current_hris_user_id() is not null and s.kind='business_unit' and private.payroll_debt_creator(s.id)
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'name',h.full_name,'code',h.employee_id,'unit',s.name,'scopeId',s.id) order by s.name,h.full_name,h.id),'[]'::jsonb)
 from allowed s join public.hris_users h on h.business_unit_id=s.business_unit_id
 where lower(h.status)='active' and not coalesce(h.is_duplicate,false) and h.id<>public.current_hris_user_id()
 and private.payroll_package_permission(h.id,s.id,'view')
$$;

create function private.loan_csv_finish(d private.loan_csv_drafts, v jsonb) returns uuid
language plpgsql set search_path='' as $$
declare payload jsonb; previous uuid; ref text:=nullif(btrim(v->>'authorityReference'),'');
begin
 if d.debt_id is not null then return d.debt_id;end if;
 if nullif(v->>'issuedOn','') is null or nullif(v->>'firstDate','') is null or nullif(v->>'amountPaid','') is null
 or nullif(v->>'originalAmount','') is null or nullif(v->>'openingBalance','') is null or nullif(v->>'installment','') is null
 or nullif(v->>'deductionBasis','') is null or nullif(btrim(v->>'source'),'') is null or nullif(v->>'kind','') is null
 then raise exception 'Complete the loan amounts, description, repayment option and dates before creating the payroll draft';end if;
 if ref is not null then
   perform pg_advisory_xact_lock(hashtextextended(d.employee_id::text||':'||ref,0));
   select id into previous from public.payroll_debts p where p.employee_id=d.employee_id and p.authority_reference=ref
   and p.issued_on=(v->>'issuedOn')::date and p.debt_source=btrim(v->>'source') and p.status not in ('Rejected','Cancelled') limit 1;
   if previous is not null then raise exception 'A loan with this employee, source, issue date and authority already exists';end if;
 end if;
 payload:=v||jsonb_build_object('employeeId',d.employee_id,'signedOn',nullif(v->>'signedOn',''),'balanceAsOf',nullif(v->>'balanceAsOf',''),
 'installmentsPaid',coalesce(nullif(v->>'installmentsPaid',''),'0'),'term',case when v->>'deductionBasis' in ('fixed_per_cutoff','fixed_per_month') then '1' else nullif(v->>'term','') end);
 perform public.create_payroll_debt_record(d.id,payload);
 update private.loan_csv_drafts set debt_id=d.id,updated_by=public.current_hris_user_id(),updated_at=now() where id=d.id;
 return d.id;
end $$;

create function public.import_loan_csv_drafts(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id(); item jsonb; raw jsonb; v jsonb; emp uuid; d private.loan_csv_drafts;
 fp text; created integer:=0; review integer:=0; skipped integer:=0; row_no integer; match_code text; result jsonb:='[]'::jsonb;
begin
 if actor is null or auth.uid() is null then raise exception 'Sign in to import loan drafts' using errcode='42501';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then raise exception 'Import 1–500 loan rows';end if;
 -- Stable acquisition order also protects concurrent overlapping batches.
 for item in select e from jsonb_array_elements(p_rows) as a(e) order by e->>'employeeId',(e->'raw')::text loop
   row_no:=(item->>'row')::integer; raw:=item->'raw'; v:=item->'values';emp:=(item->>'employeeId')::uuid;
   if row_no is null or jsonb_typeof(raw) is distinct from 'object' or jsonb_typeof(v) is distinct from 'object'
    or raw='{}'::jsonb or length(raw::text)+length(v::text)>50000 then raise exception 'Invalid loan import row';end if;
   if not private.loan_csv_allowed(emp) then raise exception 'Row %: select an active employee you can manage',row_no using errcode='42501';end if;
   if not coalesce((item->>'manualMatch')::boolean,false) then
     select upper(regexp_replace(translate(trim(h.employee_id),'‐‑‒–—','-----'),'[[:space:]]*-[[:space:]]*','-','g')) into match_code from public.hris_users h where h.id=emp;
     if nullif(match_code,'') is null or match_code is distinct from upper(regexp_replace(translate(trim(raw->>'employee_id'),'‐‑‒–—','-----'),'[[:space:]]*-[[:space:]]*','-','g')) then raise exception 'Row %: confirm the employee match',row_no;end if;
   end if;
   fp:=encode(sha256(convert_to(raw::text,'UTF8')),'hex');
   insert into private.loan_csv_drafts(employee_id,scope_id,fingerprint,source_row,draft_values,manual_match,created_by,updated_by)
   values(emp,(select s.id from public.hris_users h join public.payroll_access_scopes s on s.business_unit_id=h.business_unit_id and s.kind='business_unit' where h.id=emp),fp,raw,v,coalesce((item->>'manualMatch')::boolean,false),actor,actor)
   on conflict(fingerprint) do nothing returning * into d;
   if not found then
     if not exists(select from private.loan_csv_drafts prior where prior.fingerprint=fp and prior.employee_id=emp) then
       raise exception 'Row % has already been saved with a different employee match. Review the original import.',row_no;
     end if;
     skipped:=skipped+1;result:=result||jsonb_build_object('row',row_no,'status','Already saved');continue;
   end if;
   if item->>'ready'='true' then perform private.loan_csv_finish(d,v);created:=created+1;
   else review:=review+1;end if;
   result:=result||jsonb_build_object('row',row_no,'status',case when item->>'ready'='true' then 'Payroll draft saved' else 'Saved for review' end);
 end loop;
 return jsonb_build_object('created',created,'review',review,'skipped',skipped,'rows',result);
end $$;

create function private.pending_loan_csv_rows(p_scope uuid) returns setof private.loan_csv_drafts
language sql stable set search_path='' as $$
 select d.* from private.loan_csv_drafts d
 where d.debt_id is null and (p_scope is null or p_scope=d.scope_id)
 and private.payroll_debt_creator(d.scope_id) and private.loan_csv_allowed(d.employee_id)
$$;
create function public.count_loan_csv_review(p_scope uuid default null) returns integer
language sql stable security definer set search_path='' as $$
 select count(*)::integer from private.pending_loan_csv_rows(p_scope)
$$;

create function public.get_loan_csv_review(p_scope uuid default null) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'revision',d.revision,'employee',h.full_name,'code',h.employee_id,'unit',s.name,
 'raw',d.source_row,'values',d.draft_values,'createdAt',d.created_at) order by d.created_at,h.full_name,d.id),'[]'::jsonb)
 from private.pending_loan_csv_rows(p_scope) d join public.hris_users h on h.id=d.employee_id
 join public.payroll_access_scopes s on s.id=d.scope_id
$$;
create function public.update_loan_csv_review(p_id uuid,p_revision integer,p_values jsonb,p_finish boolean) returns uuid
language plpgsql security definer set search_path='' as $$
declare d private.loan_csv_drafts;
begin
 select * into d from private.loan_csv_drafts where id=p_id for update;
 if not found or not coalesce(private.payroll_debt_creator(d.scope_id),false) or not private.loan_csv_allowed(d.employee_id) then raise exception 'Import draft unavailable' using errcode='42501';end if;
 if d.debt_id is not null then return d.debt_id;end if;
 if d.revision is distinct from p_revision then raise exception 'This draft changed. Reload it before saving.';end if;
 if jsonb_typeof(p_values) is distinct from 'object' or length(p_values::text)>24500 then raise exception 'Invalid loan fields';end if;
 update private.loan_csv_drafts set draft_values=p_values,revision=revision+1,updated_at=now(),updated_by=public.current_hris_user_id() where id=d.id;
 if p_finish then return private.loan_csv_finish(d,p_values);end if;return d.id;
end $$;
revoke all on function private.pending_loan_csv_rows(uuid),public.count_loan_csv_review(uuid),private.loan_csv_allowed(uuid),private.loan_csv_finish(private.loan_csv_drafts,jsonb), public.get_loan_import_employees(),public.import_loan_csv_drafts(jsonb),public.get_loan_csv_review(uuid),public.update_loan_csv_review(uuid,integer,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.count_loan_csv_review(uuid),public.get_loan_import_employees(),public.import_loan_csv_drafts(jsonb),public.get_loan_csv_review(uuid),public.update_loan_csv_review(uuid,integer,jsonb,boolean) to authenticated;
notify pgrst,'reload schema';
