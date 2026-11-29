-- A reviewed workbook can fill only empty profile fields. It cannot replace a
-- value, verify a bank, change a role or authorize compensation.
create function private.fill_reviewed_payroll_profile(p_employee uuid,p_code text,p_name text,p_bu text,p_fields jsonb,p_ids_verified boolean)
returns integer language plpgsql security definer set search_path='' as $$
declare h public.hris_users; actor uuid:=public.current_hris_user_id(); k text; v text; perm text; digits text; d date;
begin
 if actor is null or not coalesce((public.has_active_role('HR Manager') or public.has_active_role('HR Staff') or (public.has_active_role('Admin') and not public.has_active_role('IT'))) and public.has_feature_permission('Employees','edit') and public.can_access_hris_user(p_employee),false)
 then raise exception 'HR profile edit access is required.' using errcode='42501';end if;
 if p_fields is null or jsonb_typeof(p_fields)<>'object' or p_fields='{}'::jsonb then raise exception 'Choose a missing field.';end if;
 select * into h from public.hris_users where id=p_employee for update;
 if h.id is null or lower(h.status) is distinct from 'active' or coalesce(h.is_duplicate,false) or nullif(trim(p_code),'') is null
 or lower(regexp_replace(h.employee_id,'[ -]','','g')) is distinct from lower(regexp_replace(trim(p_code),'[ -]','','g'))
 or nullif(trim(p_name),'') is null or lower(regexp_replace(trim(h.full_name),'[[:space:]]+',' ','g')) is distinct from lower(regexp_replace(trim(p_name),'[[:space:]]+',' ','g'))
 or nullif(trim(p_bu),'') is null or lower(regexp_replace(trim(h.business_unit),'[[:space:]]+',' ','g')) is distinct from lower(regexp_replace(trim(p_bu),'[[:space:]]+',' ','g'))
 or exists(select 1 from public.hris_users x where x.id<>h.id and lower(x.status)='active' and not coalesce(x.is_duplicate,false) and lower(regexp_replace(x.employee_id,'[ -]','','g'))=lower(regexp_replace(h.employee_id,'[ -]','','g')))
 then raise exception 'Profile identity changed or could not be uniquely matched. Refresh and review.';end if;
 for k,v in select * from jsonb_each_text(p_fields) loop
   if k not in ('date_hired','birth_date','sss_no','philhealth_no','pagibig_no','tin') or jsonb_typeof(p_fields->k)<>'string' or nullif(trim(v),'') is null then raise exception 'Unsupported or empty profile value.';end if;
   if k='birth_date' and not coalesce(public.has_feature_permission('PersonalInformation','view'),false) then raise exception 'Personal information access required.' using errcode='42501';end if;
   if k in ('birth_date','date_hired') then
     if v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Use YYYY-MM-DD for dates.';end if;
     begin d:=v::date;exception when others then raise exception 'Check the workbook date.';end;
     if d>(now() at time zone 'Asia/Manila')::date then raise exception 'Profile dates cannot be in the future.';end if;
   else
     perm:=case k when 'sss_no' then 'sss' when 'philhealth_no' then 'philhealth' when 'pagibig_no' then 'pagibig' else 'tin' end;
     if p_ids_verified is not true or not coalesce(public.has_sensitive_permission(perm,'edit') and public.has_sensitive_permission(perm,'view'),false) then raise exception 'Verified ID and field-specific access required.' using errcode='42501';end if;
     digits:=regexp_replace(v,'[ -]','','g');
     if v !~ '^[0-9 -]+$' or digits ~ '^0+$' or not(case when k='tin' then length(digits) in (9,12) when k='sss_no' then length(digits)=10 else length(digits)=12 end) then raise exception 'Check the government ID format.';end if;
   end if;
   if nullif(trim(to_jsonb(h)->>k),'') is not null then raise exception 'A selected field already has a value. Refresh and review.';end if;
   -- Identifiers are allowlisted above. Only chosen columns are updated.
   if k in ('date_hired','birth_date') then execute format('update public.hris_users set %I=$1 where id=$2',k) using d,h.id;
   else execute format('update public.hris_users set %I=$1 where id=$2',k) using trim(v),h.id;end if;
 end loop;
 insert into public.audit_logs(user_id,action,entity,entity_id,details)
 values(actor::text,'UPDATE','EmployeeProfile',h.id::text,jsonb_build_object('source','01 Profiles workbook','fields',(select jsonb_agg(key order by key) from jsonb_object_keys(p_fields) as j(key)))::text);
 return (select count(*)::int from jsonb_object_keys(p_fields));
end $$;
revoke all on function private.fill_reviewed_payroll_profile(uuid,text,text,text,jsonb,boolean) from public,anon;
grant execute on function private.fill_reviewed_payroll_profile(uuid,text,text,text,jsonb,boolean) to authenticated;
create function public.fill_reviewed_payroll_profile(p_employee uuid,p_code text,p_name text,p_bu text,p_fields jsonb,p_ids_verified boolean)
returns integer language sql security invoker set search_path=''
return private.fill_reviewed_payroll_profile(p_employee,p_code,p_name,p_bu,p_fields,p_ids_verified);
revoke all on function public.fill_reviewed_payroll_profile(uuid,text,text,text,jsonb,boolean) from public,anon;
grant execute on function public.fill_reviewed_payroll_profile(uuid,text,text,text,jsonb,boolean) to authenticated;
