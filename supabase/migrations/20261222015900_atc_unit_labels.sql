-- Keep the original routing, account and payroll keys. Only current labels are mutable.
do $labels$
declare
  hq uuid;
  label constant text := 'ATHOUSANDCONCEPTS INC.';
  former constant text[] := array['TNG (Corporation)','TNG Corporation','TNG','Corporate HQ','Corporate Office'];
begin
  select id into strict hq from public.business_units where code='HQ' and (name=any(former) or name=label) for update;
  if exists (select 1 from public.business_units where id<>hq and name=label) or
     (select count(*) from public.payroll_access_scopes where business_unit_id=hq and kind='business_unit'
       and (name=any(former) or name=label))<>1 then
    raise exception 'Check unit and payroll scope before relabeling.';
  end if;
  update public.business_units set name=label where id=hq and name=any(former);
  update public.payroll_access_scopes set name=label
    where business_unit_id=hq and kind='business_unit' and name=any(former);
  update public.hris_users set business_unit=label
    where business_unit_id=hq and business_unit=any(former);
  update public.coe_templates set footer_text=label||' · Official Certificate of Employment'
    where business_unit_id=hq and status='Published'
      and footer_text='TNG (Corporation) · Official Certificate of Employment';
  update public.coe_templates set name=replace(name,'Classic Corporate COE','Classic COE')
    where name in ('Classic Corporate COE','Classic Corporate COE Copy') and status in ('Draft','Published');
end
$labels$;

-- Patch only the display expressions. Keep each installed routine's owner, ACL, arguments,
-- search path and current business logic. Abort on schema drift instead of replacing a newer body.
do $display$
declare
  rule record;
  current_def text;
  updated_def text;
begin
  for rule in select * from (values
    ('private.employee_id_cards(text,uuid,uuid,jsonb)',
     $a$unit_name ilike 'TNG%'$a$,
     $b$(unit_name ilike 'TNG%' or unit_name = 'ATHOUSANDCONCEPTS INC.')$b$),
    ('private.build_coe_document(public.coe_requests)',
     $a$, 'TNG')$a$,$b$, 'Business unit unspecified')$b$),
    ('public.complete_nte_service(uuid,uuid)',
     $a$coalesce(bu,'TNG')$a$,$b$coalesce(bu,'Business unit unspecified')$b$),
    ('public.get_my_pending_nte_approvals_for_actor(uuid)',
     $a$ir.business_unit_id, ir.business_unit_name,$a$,
     $b$ir.business_unit_id, case when ir.business_unit_name='TNG (Corporation)' then 'ATHOUSANDCONCEPTS INC.' else ir.business_unit_name end as business_unit_name,$b$),
    ('public.assign_incident_case_handler(uuid,uuid,boolean)',
     $a$coalesce(v_report.business_unit_name, 'Business unit not specified')$a$,
     $b$case when v_report.business_unit_name='TNG (Corporation)' then 'ATHOUSANDCONCEPTS INC.' else coalesce(v_report.business_unit_name, 'Business unit not specified') end$b$),
    ('public.case_register_rows()',
     $a$'businessUnit',business_unit_name,'department'$a$,
     $b$'businessUnit',case when business_unit_name='TNG (Corporation)' then 'ATHOUSANDCONCEPTS INC.' else business_unit_name end,'department'$b$),
    ('public.nte_monitor(text,jsonb)',
     $a$i.business_unit_id,i.business_unit_name,i.created_at$a$,
     $b$i.business_unit_id,case when i.business_unit_name='TNG (Corporation)' then 'ATHOUSANDCONCEPTS INC.' else i.business_unit_name end as business_unit_name,i.created_at$b$),
    -- Apply the current wordmark when preparing a new letter. Never edit issued snapshots
    -- or impersonate a staff member to rewrite a versioned approval template.
    ('award_private.commendation_action(uuid,text,jsonb)',
     $a$'brand',jsonb_set(t.config,'{signatures}'$a$,
     $b$'brand',jsonb_set(case when upper(t.config->>'wordmark')='TNG (CORPORATION)' then jsonb_set(t.config,'{wordmark}',to_jsonb('ATHOUSANDCONCEPTS INC.'::text)) else t.config end,'{signatures}'$b$),
    ('award_private.commendation_action(uuid,text,jsonb)',
     $a$No approved active corporate or business-unit letter template.$a$,
     $b$No approved active shared or business-unit letter template.$b$),
    ('private.loan_transfer_consent()',
     $a$into TNG HRIS for online recordkeeping$a$,
     $b$into the HRIS for online recordkeeping$b$)
  ) changes(signature,prior,replacement)
  loop
    current_def := pg_catalog.pg_get_functiondef(rule.signature::regprocedure);
    if strpos(current_def,rule.replacement)>0 then continue; end if;
    updated_def := replace(current_def,rule.prior,rule.replacement);
    if current_def is null or updated_def=current_def then
      raise exception 'Unexpected definition of %',rule.signature;
    end if;
    execute updated_def;
  end loop;
end
$display$;
