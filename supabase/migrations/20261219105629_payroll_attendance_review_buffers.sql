-- Keep the original function signatures, ACLs, validation and arithmetic.
-- Buffer rows as an array and serialize once per layer, instead of copying
-- every previous employee-day for each append. Refuse unfamiliar bodies.
set local lock_timeout='3s';
do $opt$
declare
  pilot uuid; sample jsonb; baseline jsonb; candidate jsonb;
  name text; fn regprocedure; ddl text; output text; anchor text; field text;
begin
  -- Compare all fields on the same immutable source. Neither the original
  -- nor the candidate result is stored or sent to the client.
  select id into pilot from public.payroll_access_scopes unit
    where unit.kind='business_unit' and unit.name='Gootopia - SM MOA' limit 1;
  if pilot is not null then
    sample:=private.payroll_time_sources(pilot,date '2026-11-26',date '2026-12-10');
    baseline:=private.interpret_payroll_time(sample,date '2026-11-26',date '2026-12-10');
  end if;
  foreach name in array array[
    'interpret_payroll_time_before_ob','interpret_payroll_time_before_break_review',
    'interpret_payroll_time_before_standing_defaults','interpret_payroll_time_before_original_decision',
    'interpret_payroll_time_before_manual_import_cap','interpret_payroll_time','payroll_time_review'
  ] loop
    fn:=format('private.%I(%s,date,date)',name,case when name='payroll_time_review' then 'uuid' else 'jsonb' end)::regprocedure;
    ddl:=pg_get_functiondef(fn);
    output:=case when name='interpret_payroll_time' then 'out_rows' else 'rows' end;
    anchor:=case name when 'payroll_time_review' then 'src:=src||jsonb_build_object(''offsetCases'''
      when 'interpret_payroll_time_before_ob' then 'return jsonb_build_object(''engineVersion'''
      else 'return result||jsonb_build_object(''rows''' end;
    if position('day_buffer' in ddl)>0 then continue; end if;
    if position(output||' jsonb:=''[]'';' in ddl)=0 or position(anchor in ddl)=0
      or position(output||':='||output||'||jsonb_build_array(' in ddl)=0 then
      raise exception 'Time review implementation changed in %',name;
    end if;
    ddl:=replace(ddl,output||' jsonb:=''[]'';',output||' jsonb;day_buffer jsonb[]:=''{}'';');
    ddl:=replace(ddl,output||':='||output||'||jsonb_build_array(','day_buffer:=array_append(day_buffer,');
    ddl:=replace(ddl,anchor,output||':=to_jsonb(day_buffer);'||chr(10)||' '||anchor);

    if name='interpret_payroll_time_before_ob' then
      -- Preselect only arrays whose existing queries all require this exact
      -- employee ID. Keep the date predicates, adjacent shifts, original
      -- ordering, imported punches, policies and shared calendars intact.
      anchor:='for u in select value from jsonb_array_elements(p_source->''employees'') loop';
      if position(anchor in ddl)=0 then raise exception 'Employee loop changed'; end if;
      ddl:=replace(ddl,'day_buffer jsonb[]','employee_inputs jsonb;day_buffer jsonb[]');
      foreach field in array array['events','shifts','scheduleDays','clockRequirements','actualAttendanceDays','leave','ot','wfh'] loop
        ddl:=replace(ddl,format('p_source->%L',field),format('employee_inputs->%L',field));
      end loop;
      ddl:=replace(ddl,anchor,anchor||$body$
   select jsonb_object_agg(k.key,coalesce((
     select jsonb_agg(z.item order by z.ord)
     from jsonb_array_elements(p_source->k.key) with ordinality z(item,ord)
     where z.item->>'employeeId'=u->>'id'
   ),'[]'::jsonb)) into employee_inputs
   from unnest(array['events','shifts','scheduleDays','clockRequirements','actualAttendanceDays','leave','ot','wfh']) k(key);
$body$);
    end if;
    execute ddl;
  end loop;
  if pilot is not null then
    candidate:=private.interpret_payroll_time(sample,date '2026-11-26',date '2026-12-10');
    if candidate is distinct from baseline or candidate is null then
      raise exception 'Attendance comparison failed. Roll back the optimization.';
    end if;
  end if;
end $opt$;
