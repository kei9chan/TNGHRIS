-- Preserve separate manager approval and duplicate checks while resolving template aliases.
CREATE OR REPLACE FUNCTION private.attendance_pay_requests(p_scope uuid, p_rows jsonb, p_review uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r jsonb;e public.hris_users;bu uuid;d date;qty numeric;beg timestamptz;fin timestamptz;
 source uuid;state text;manager uuid;lt uuid;result jsonb:='[]';item jsonb;failure text;kind text;count_match int;leave_key text;leave_name text;allowed_types text;
begin
 if auth.uid() is null or not private.actual_attendance_access(p_scope) then raise exception 'Scoped attendance access required.' using errcode='42501';end if;
 select business_unit_id into bu from public.payroll_access_scopes where id=p_scope;
 if p_review is not null and not exists(select 1 from private.payroll_attendance_import_reviews where id=p_review and scope_id=p_scope and submitted_by=auth.uid() and rows=p_rows and status in('pending_hr_manager','pending_bod')) then raise exception 'The reviewed attendance batch does not match.';end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  select * into e from public.hris_users where employee_id=r->>'employeeId' and business_unit_id=bu and not coalesce(is_duplicate,false);
  for kind in select unnest(array['overtime','leave']) loop
   if (kind='overtime' and nullif(r->>'requestedOtHours','') is null) or (kind='leave' and nullif(r->>'leaveType','') is null) then continue;end if;
   source:=null;failure:=null;state:=null;qty:=null;manager:=null;lt:=null;leave_name:=null;
   begin
    d:=(r->>'workDate')::date;
    if e.id is null or e.date_hired is null or d<e.date_hired or d>coalesce(e.end_date,d) then raise exception 'Employee or employment date is invalid.';end if;
    if p_review is not null then perform pg_advisory_xact_lock(hashtextextended('attendance-pay-request:'||e.id::text||':'||d::text,0));end if;
    manager:=private.resolve_direct_manager_id(e.id);
    if kind='overtime' then
     qty:=(r->>'requestedOtHours')::numeric;beg:=(r->>'otStart')::timestamptz;fin:=(r->>'otEnd')::timestamptz;
     if r->>'offlineManagerOtHours' is not null or r->>'offlineOtReference' is not null then
      if r->>'offlineManagerOtHours' is null or (r->>'offlineManagerOtHours')::numeric not between 0 and qty or round((r->>'offlineManagerOtHours')::numeric*60)<>(r->>'offlineManagerOtHours')::numeric*60 or nullif(btrim(r->>'offlineOtReference'),'') is null then
       raise exception 'Offline manager OT needs a quantity within applied OT and an approval reference; HRIS approval remains required.';
      end if;
     end if;

     if qty is null or qty<=0 or qty>24 or qty='NaN'::numeric or round(qty*60)<>qty*60 or length(btrim(coalesce(r->>'otReason','')))<1 then raise exception 'OT requires requested extra-work hours in whole minutes and a reason.';end if;
     if (beg is null)<>(fin is null) then raise exception 'Enter both OT times or leave both blank for duration-only manual OT.';end if;
     if beg is not null and (fin<=beg or qty*3600>extract(epoch from(fin-beg))) then raise exception 'Requested hours exceed the optional OT interval.';end if;
     if beg is not null and ((beg at time zone 'Asia/Manila')::date<>d or (fin at time zone 'Asia/Manila')::date not in(d,d+1) or fin-beg>=interval '24 hours') then raise exception 'OT must start on the work date and end within the next 24 hours.';end if;
     select count(*),min(id::text)::uuid into count_match,source from public.ot_requests where employee_id=e.id and date=d and status::text not in('Rejected','Cancelled')
      and ((beg is null and start_time is null and end_time is null and private.ot_requested_minutes(ot_requests)=round(qty*60)::integer and lower(btrim(reason))=lower(btrim(r->>'otReason'))) or (beg is not null and start_time=(beg at time zone 'Asia/Manila')::time and end_time=(fin at time zone 'Asia/Manila')::time));
     if count_match>1 then raise exception 'Multiple existing OT requests match. Resolve the duplicates in Overtime Requests.';end if;
     if source is null and exists(select 1 from public.ot_requests where employee_id=e.id and date=d and status::text not in('Rejected','Cancelled')) then raise exception 'An OT request already exists on this date with different evidence or hours. Review that request; no duplicate will be created.';end if;
     if source is null and manager is null then raise exception 'No active direct manager is configured. HR must set the reporting manager.';end if;
     if source is null and p_review is not null then
      insert into public.ot_requests(employee_id,employee_name,date,start_time,end_time,hours,reason,status,submitted_at,business_unit_id,department_id,ot_type,paid_ot_type,history_log)
      values(e.id,e.full_name,d,(beg at time zone 'Asia/Manila')::time,(fin at time zone 'Asia/Manila')::time,qty,r->>'otReason','Submitted',now(),bu,e.department_id,'Paid',
       case r->>'classification' when 'Rest day' then 'Rest Day' when 'Regular holiday' then 'Legal Holiday' when 'Special nonworking day' then 'Special Holiday' else 'Regular Overtime' end,
       jsonb_build_array(jsonb_build_object('action','Imported for manager approval','userId',public.current_hris_user_id(),'timestamp',now(),'attendanceReviewId',p_review,'requestedHours',qty,'details',r))) returning id into source;
     end if;
     select status::text into state from public.ot_requests where id=source;
    else
     qty:=(r->>'leaveDays')::numeric;
     -- Match configured names first; accept only explicit, unambiguous aliases.
     leave_key:=regexp_replace(lower(btrim(replace(coalesce(r->>'leaveType',''),chr(160),' '))),'[[:space:]]+',' ','g');
     select count(*),min(id::text)::uuid,min(name) into count_match,lt,leave_name
       from public.leave_types where regexp_replace(lower(btrim(replace(name,chr(160),' '))),'[[:space:]]+',' ','g')=leave_key;
     if count_match=0 then
       leave_key:=case leave_key when 'vl' then 'vacation leave' when 'sl' then 'sick leave'
         when 'lwop' then 'without pay' when 'leave without pay' then 'without pay'
         when 'unpaid leave' then 'without pay' else null end;
       if leave_key is not null then
         select count(*),min(id::text)::uuid,min(name) into count_match,lt,leave_name
         from public.leave_types where regexp_replace(lower(btrim(name)),'[[:space:]]+',' ','g')=leave_key
           and (leave_key<>'without pay' or paid=false);
       end if;
     end if;
     if count_match>1 then raise exception 'More than one configured leave type matches "%". HR must resolve the duplicate leave types.',r->>'leaveType';end if;
     if lt is null then
       select string_agg(name,', ' order by name) into allowed_types from public.leave_types;
       raise exception 'Leave type "%" is not configured. Choose: %. Keep leave days and the reason in their separate columns.',coalesce(r->>'leaveType',''),coalesce(allowed_types,'Ask HR to configure leave types');
     end if;
     if qty is null or qty<=0 or qty>1 or qty='NaN'::numeric then raise exception 'Leave days must be greater than 0 and no more than 1 for this work date.';end if;
     if length(btrim(coalesce(r->>'leaveReason','')))<1 then raise exception 'Enter a reason in the Leave reason column; attendance Notes and Review explanation do not replace it.';end if;
     if qty<1 and (nullif(r->>'leaveStart','') is null or nullif(r->>'leaveEnd','') is null or (r->>'leaveStart')::time >= (r->>'leaveEnd')::time) then raise exception 'Partial leave requires start and end times.';end if;
     select count(*),min(id::text)::uuid into count_match,source from public.leave_requests where employee_id=e.id and start_date<=d and end_date>=d and status::text not in('Rejected','Cancelled');
     if count_match>1 then raise exception 'Multiple leave requests overlap this date. Resolve the source requests.';end if;
     if source is not null and not exists(select 1 from public.leave_requests where id=source and leave_type_id=lt and (start_date<end_date or duration_days=qty) and coalesce(start_time,'')=coalesce(r->>'leaveStart','') and coalesce(end_time,'')=coalesce(r->>'leaveEnd','')) then raise exception 'Existing leave differs in type or duration. Review that request instead of creating a duplicate.';end if;
     if source is null and manager is null then raise exception 'No active direct manager is configured. HR must set the reporting manager.';end if;
     if source is null and p_review is not null then
      insert into public.leave_requests(employee_id,employee_name,leave_type_id,selected_leave_type_id,selected_leave_type,start_date,end_date,start_time,end_time,duration_days,reason,status,business_unit_id,department_id,history_log)
      values(e.id,e.full_name,lt,lt,leave_name,d,d,nullif(r->>'leaveStart',''),nullif(r->>'leaveEnd',''),qty,r->>'leaveReason','Pending',bu,e.department_id,
       jsonb_build_array(jsonb_build_object('action','Imported for manager approval','userId',public.current_hris_user_id(),'timestamp',now(),'attendanceReviewId',p_review,'details',r))) returning id into source;
     end if;
     select status::text into state from public.leave_requests where id=source;
    end if;
    if p_review is not null then insert into private.payroll_attendance_pay_requests(review_id,employee_id,work_date,kind,request_id,requested_quantity) values(p_review,e.id,d,kind,source,qty) on conflict do nothing;end if;
   exception when others then
    if p_review is not null then raise exception 'Row % — %: %',r->>'sourceRow',kind,sqlerrm;end if;
    failure:=sqlerrm;
   end;
   item:=jsonb_build_object('row',r->'sourceRow','employee',e.full_name,'employeeId',e.id,'date',r->>'workDate','kind',kind,'quantity',qty,'requestId',source,'status',coalesce(state,'Will be sent to direct manager'),'manager',(select full_name from public.hris_users where id=manager),'offlineManagerHours',r->'offlineManagerOtHours','offlineApprovalReference',r->>'offlineOtReference','error',failure,'leaveType',case when kind='leave' then r->>'leaveType' end,'resolvedLeaveType',leave_name);
   result:=result||jsonb_build_array(item);
  end loop;
 end loop;
 return result;
end $function$;
