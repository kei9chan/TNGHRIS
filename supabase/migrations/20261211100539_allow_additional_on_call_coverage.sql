-- Keep each additional staffing request independently reviewable.
alter table public.manpower_requests add column submission_hash text;

CREATE OR REPLACE FUNCTION private.normalize_manpower_coverage_days(p_days jsonb, p_business_unit_id uuid, p_exclude_request uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare raw_day jsonb;raw_item jsonb;normalized_days jsonb:='[]';normalized_items jsonb;coverage_date date;coverage_required boolean;required_fte numeric;reporting_fte numeric;needed numeric;rate numeric;v_department_id uuid;department_name text;shift_time text;reason text;day_staff numeric;day_cost numeric;first_date date;last_date date;expected_count integer;actual_count integer:=0;seen_dates date[]:=array[]::date[];seen_departments uuid[];
begin
 if p_business_unit_id is null then raise exception 'Select a valid Business Unit.' using errcode='22023';end if;
 if p_days is null or jsonb_typeof(p_days)<>'array' or jsonb_array_length(p_days)=0 then raise exception 'At least one coverage date is required.' using errcode='22023';end if;
 for raw_day in select value from jsonb_array_elements(p_days) loop
  coverage_date:=nullif(raw_day->>'date','')::date;if coverage_date is null or coverage_date=any(seen_dates) then raise exception 'Every included calendar date must appear exactly once.' using errcode='23505';end if;
  seen_dates:=array_append(seen_dates,coverage_date);actual_count:=actual_count+1;first_date:=least(coalesce(first_date,coverage_date),coverage_date);last_date:=greatest(coalesce(last_date,coverage_date),coverage_date);coverage_required:=coalesce((raw_day->>'coverageRequired')::boolean,true);normalized_items:='[]';day_staff:=0;day_cost:=0;seen_departments:=array[]::uuid[];
  if coverage_required then
   if jsonb_typeof(raw_day->'items')<>'array' or jsonb_array_length(raw_day->'items')=0 then raise exception 'Every coverage date needs at least one department.' using errcode='23514';end if;
   for raw_item in select value from jsonb_array_elements(raw_day->'items') loop
    v_department_id:=nullif(coalesce(raw_item->>'departmentId',raw_item->>'department_id'),'')::uuid;
    if v_department_id is null or v_department_id=any(seen_departments) then raise exception 'Each department may appear only once per coverage date.' using errcode='23505';end if;
    select d.name into department_name from public.departments d where d.id=v_department_id and d.business_unit_id=p_business_unit_id;
    if department_name is null then raise exception 'A coverage department does not belong to the selected Business Unit.' using errcode='23514';end if;seen_departments:=array_append(seen_departments,v_department_id);
    required_fte:=nullif(raw_item->>'requiredFte','')::numeric;reporting_fte:=coalesce(nullif(raw_item->>'reportingFte','')::numeric,0);if required_fte is null or required_fte<0 or reporting_fte<0 then raise exception 'Every coverage date needs a valid staff requirement.' using errcode='23514';end if;
    needed:=greatest(required_fte-reporting_fte,0);rate:=nullif(coalesce(raw_item->>'ratePerDay',raw_item->>'costPerHead'),'')::numeric;if rate is null or rate<=0 then raise exception 'A positive daily rate is required.' using errcode='23514';end if;
    shift_time:=nullif(btrim(raw_item->>'shiftTime'),'');if shift_time is null then raise exception 'Shift coverage is required.' using errcode='23514';end if;reason:=nullif(btrim(coalesce(raw_item->>'reason',raw_item->>'justification',raw_day->>'reason')),'');if needed>0 and reason is null then raise exception 'Explain the operational reason for every date with on-call coverage.' using errcode='23514';end if;
    normalized_items:=normalized_items||jsonb_build_array(raw_item||jsonb_build_object('departmentId',v_department_id,'departmentName',department_name,'requiredFte',required_fte,'reportingFte',reporting_fte,'onCallNeeded',needed,'currentFte',reporting_fte,'requestedCount',needed,'ratePerDay',rate,'costPerHead',rate,'totalItemCost',needed*rate,'shiftTime',shift_time,'reason',coalesce(reason,''),'justification',coalesce(reason,'')));day_staff:=day_staff+needed;day_cost:=day_cost+(needed*rate);
   end loop;
  end if;
  normalized_days:=normalized_days||jsonb_build_array(raw_day||jsonb_build_object('date',coverage_date,'coverageRequired',coverage_required,'forecastedPax',greatest(coalesce(nullif(raw_day->>'forecastedPax','')::integer,0),0),'items',normalized_items,'totalStaff',day_staff,'totalCost',day_cost));
 end loop;
 expected_count:=(last_date-first_date)+1;if actual_count<>expected_count then raise exception 'Every calendar date in the selected range must be included and explicitly marked Coverage required or No coverage needed.' using errcode='23514';end if;return normalized_days;
end $function$;

CREATE OR REPLACE FUNCTION public.create_manpower_request_v2(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=public.current_hris_user_id();actor_row public.hris_users;new_request_id uuid:=coalesce((p_request->>'submissionId')::uuid,gen_random_uuid());
 submitted_hash text;
 previous_request public.manpower_requests;
 days jsonb;v_start_date date;v_end_date date;first_day jsonb;totals record;v_bu uuid;
begin
 if actor is null or not public.has_feature_permission('Manpower','create') or not public.has_workflow_permission('Manpower','submit') then raise exception 'You are not authorized to submit on-call requests.' using errcode='42501';end if;
 select * into strict actor_row from public.hris_users where id=actor and lower(status)='active';v_bu:=(p_request->>'businessUnitId')::uuid;
 if not private.user_can_request_for_business_unit(actor,v_bu) then raise exception 'You are not authorized to submit an on-call request for this Business Unit.' using errcode='42501';end if;
 if p_request->>'submissionId' is not null then
   submitted_hash:=encode(sha256(convert_to((p_request-'submissionId')::text,'UTF8')),'hex');
   perform pg_advisory_xact_lock(hashtextextended('manpower-submit:'||new_request_id::text,0));
   select * into previous_request from public.manpower_requests where id=new_request_id;
   if found then
     if previous_request.requester_id=actor and previous_request.business_unit_id=v_bu and previous_request.submission_hash=submitted_hash then
       return jsonb_build_object('requestId',new_request_id);
     end if;
     raise exception 'This submission ID has already been used. Check My Requests before starting a new request.' using errcode='23505';
   end if;
 end if;
 v_start_date:=nullif(p_request->>'startDate','')::date;v_end_date:=nullif(p_request->>'endDate','')::date;if v_start_date is null or v_end_date is null or v_end_date<v_start_date then raise exception 'The end date must be on or after the start date.' using errcode='22023';end if;
 days:=private.normalize_manpower_coverage_days(p_request->'coverageDays',v_bu,null);if jsonb_array_length(days)<>(v_end_date-v_start_date)+1 or (days->0->>'date')::date<>v_start_date or (days->(jsonb_array_length(days)-1)->>'date')::date<>v_end_date then raise exception 'The coverage dates must exactly match the selected inclusive date range.' using errcode='23514';end if;
 select count(*) filter(where coalesce((day->>'coverageRequired')::boolean,true)) as coverage_count,
   coalesce(sum((day->>'totalStaff')::numeric),0) as staff_days,
   coalesce(sum((day->>'totalCost')::numeric),0) as total_cost
 into totals from jsonb_array_elements(days) day;
 select day into first_day from jsonb_array_elements(days) day where coalesce((day->>'coverageRequired')::boolean,true) order by (day->>'date')::date limit 1;if first_day is null then raise exception 'Mark at least one date as Coverage required.' using errcode='23514';end if;
 insert into public.manpower_requests(id,submission_hash,business_unit_id,business_unit_name,requester_id,requester_name,date_needed,date_mode,start_date,end_date,coverage_days,coverage_day_count,total_staff_days,forecasted_pax,general_note,attachment_url,items,grand_total,status,department_id,clarification_status,revision)
 values(new_request_id,submitted_hash,v_bu,p_request->>'businessUnitName',actor,actor_row.full_name,v_start_date,case when v_start_date=v_end_date then 'single' else 'range' end,v_start_date,v_end_date,days,totals.coverage_count,totals.staff_days,coalesce((days->0->>'forecastedPax')::integer,0),nullif(btrim(p_request->>'generalNote'),''),nullif(btrim(p_request->>'attachmentUrl'),''),first_day->'items',totals.total_cost,'Pending',nullif(first_day->'items'->0->>'departmentId','')::uuid,'none',1);
 insert into private.manpower_request_revisions(request_id,revision,action,actor_id,approval_stage,snapshot) select new_request_id,1,'Submitted',actor,stored.approval_stage,to_jsonb(stored) from public.manpower_requests stored where stored.id=new_request_id;
 return jsonb_build_object('requestId',new_request_id);
end $function$;
