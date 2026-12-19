-- Require complete classifications at submission and activation. Save-as-draft
-- remains available. No existing package, payment, or tax value is rewritten.
create function private.pay_package_readiness_errors(t jsonb, components jsonb, legacy_standard boolean default false)
returns text[] language plpgsql immutable set search_path='' as $$
declare errors text[]:='{}'; c jsonb; label text; tax text; field text; val text;
begin
 tax:=coalesce(t->>'tax','unreviewed');
 if tax not in ('included','excluded','rule_defined') and not (legacy_standard and tax='unreviewed'
       and coalesce(t->>'taxRequest','Standard - Finance reviews') in ('','Standard - Finance reviews','Normal tax calculation')) then
   errors:=array_append(errors,'Basic salary: choose income tax classification');
 end if;
 if tax='excluded' and length(btrim(coalesce(t->>'taxBasisRef','')))=0 then
   errors:=array_append(errors,'Basic salary: enter documented income tax exemption basis');
 end if;
 if coalesce(t->>'taxRequest','')='Custom - needs review' or (t->>'taxRequest'='Exemption requested - evidence required' and tax<>'excluded') then
   errors:=array_append(errors,'Basic salary: resolve the pending tax request');
 end if;
 for c in select value from jsonb_array_elements(coalesce(components,'[]')) loop
   label:=coalesce(nullif(btrim(c->>'name'),''),'Benefit');
   tax:=case c->>'taxTreatment' when 'taxable' then 'included' when 'non_taxable' then 'excluded' when 'reimbursable' then 'excluded' else 'unreviewed' end;
   if tax='unreviewed' or c->>'tax' is distinct from tax then
     errors:=array_append(errors,label||': choose consistent income tax treatment');
   end if;
   if tax='excluded' and length(btrim(coalesce(c->>'policyRef','')))=0 and length(btrim(coalesce(c->>'documentRef','')))=0 then
     errors:=array_append(errors,label||': enter exemption or reimbursement policy reference');
   end if;
   if (c->>'category'='de_minimis' or c->>'legacyField'='deminimis')
     and label~*'^(existing hris )?de[ -]?minimis( benefits?)?$'
     and length(btrim(coalesce(c->>'description','')))=0 then
     errors:=array_append(errors,label||': specify actual benefit');
   end if;
   if (c->>'taxTreatment'='reimbursable' and not coalesce(c->>'category'='reimbursable_allowance' or c->>'legacyField'='reimbursable',false)) or ((c->>'category'='reimbursable_allowance' or c->>'legacyField'='reimbursable') and c->>'receiptRequired' is distinct from 'true') then
     errors:=array_append(errors,label||': reimbursement requires receipt rule');
   end if;
   foreach field in array array['sss','philhealth','pagibig','thirteenthMonth','proration'] loop
     val:=coalesce(c->>field,'unreviewed');
     if (field='proration' and val not in ('included','rule_defined') and not(c->>'recurrence'='one_time' and val='excluded'))
         or (field<>'proration' and val not in ('included','excluded')) then
       errors:=array_append(errors,label||': choose '||case field when 'sss' then 'SSS' when 'philhealth' then 'PhilHealth' when 'pagibig' then 'Pag-IBIG' when 'thirteenthMonth' then '13th-month' else 'proration' end||' treatment');
     end if;
   end loop;
 end loop;
 return errors;
end $$;
revoke all on function private.pay_package_readiness_errors(jsonb,jsonb,boolean) from public,anon,authenticated;

create function private.require_pay_package_readiness() returns trigger
language plpgsql security definer set search_path='' as $$
declare missing text[]; legacy_standard boolean:=false; must_check boolean:=false;
begin
 -- PAN generation has a separate existing approval and source workflow.
 if new.stream<>'employee_payroll' or new.source_kind='approved_pan' then return new;end if;
 if tg_op='INSERT' then
   must_check:=new.status='approved' or (new.status='draft' and new.approval_state in ('pending','approved'));
 else
   must_check:=(new.status='draft' and new.approval_state in ('pending','approved') and
       (old.approval_state not in ('pending','approved') or new.components is distinct from old.components or new.treatment is distinct from old.treatment))
       or (new.status='approved' and old.status<>'approved');
   -- Old pending normal salary records already use the statutory income tax
   -- engine. Preserve this default for their final approval only; incomplete
   -- benefits are never grandfathered.
   legacy_standard:=old.status='draft' and old.approval_state in ('pending','approved')
     and new.status='approved' and new.treatment is not distinct from old.treatment;
 end if;
 if must_check then
   missing:=private.pay_package_readiness_errors(new.treatment,new.components,legacy_standard);
   if cardinality(missing)>0 then raise exception 'Complete pay package before submission/approval: %',array_to_string(missing,'; ') using errcode='23514';end if;
 end if;
 return new;
end $$;
revoke all on function private.require_pay_package_readiness() from public,anon,authenticated;
create trigger require_pay_package_readiness before insert or update on public.payroll_pay_packages
for each row execute function private.require_pay_package_readiness();
