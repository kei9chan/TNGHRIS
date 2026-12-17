-- Approved PAN packages are created at final signoff. Employee acknowledgment
-- changes the document state but is not a fourth compensation approval.
create function private.payroll_matches_final_pan(pkg jsonb)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select from public.pans p
   where pkg->>'source_kind'='approved_pan' and pkg->>'approval_state'='approved' and pkg->>'status'='approved'
     and p.id=(pkg->>'source_pan_id')::uuid and p.employee_id=(pkg->>'employee_id')::uuid
     and p.effective_date=(pkg->>'effective_from')::date and p.workflow_version>=2
     and p.approval_completed_at=(pkg->>'approved_at')::timestamptz
     and (p.action_taken->>'salaryIncrease')::boolean
     and not exists(select from jsonb_array_elements(p.routing_steps) s where s->>'status' is distinct from 'Approved')
     and exists(select from jsonb_array_elements(p.routing_steps) s where private.pan_user_is_bod(s->>'userId'))
     and pkg->>'source_pan_hash'=pkg->>'source_hash'
     and ((p.status::text='Pending Employee' and md5(to_jsonb(p)::text)=pkg->>'source_pan_hash')
       or (p.status::text='Completed' and p.accepted_by=p.employee_id and p.accepted_at is not null
         and md5((to_jsonb(p)||jsonb_build_object('status','Pending Employee','updated_at',p.approval_completed_at,
           'signed_at',null,'signature_name',null,'signature_data_url',null,'accepted_at',null,
           'accepted_by',null,'applied_at',null))::text)=pkg->>'source_pan_hash')))
$$;
revoke all on function private.payroll_matches_final_pan(jsonb) from public,anon,authenticated;

-- Preserve the legacy PAN validation, source hash, schedule and salary checks.
do $migration$
declare body text:=pg_get_functiondef('private.payroll_gross_snapshot_without_service_charge_phase3(uuid)'::regprocedure);
 needle text:=$line$current_pay:=private.payroll_source_pay_data((latest->>'employee_id')::uuid,(latest->>'source_pan_id')::uuid);$line$;
begin
 if strpos(body,needle)=0 then raise exception 'Unexpected payroll PAN validation function';end if;
 execute replace(body,needle,'if private.payroll_matches_final_pan(latest) then continue; end if;'||chr(10)||needle);
end $migration$;

-- Manual paid overtime is valued separately from punches. On an unscheduled
-- rest day, a single overlapping import must not create a second paid interval.
-- Require the exact finalized approval, no regular hours and no other requests.
-- Keep all raw evidence in the payroll snapshot and in the approval breakdown.
create function private.payroll_import_is_rest_ot_evidence(src jsonb,r jsonb)
returns boolean language sql immutable set search_path='' as $$
 with entry as (select r#>'{ot,0}' o,(r->>'date')::date d),
 punches as (
   select count(*) n,min((e->>'timestamp')::timestamptz) filter(where e->>'type'='CLOCK_IN') beg,
     max((e->>'timestamp')::timestamptz) filter(where e->>'type'='CLOCK_OUT') fin,
     bool_and(coalesce(e->>'source'='Import' and e->>'importWorkDate'=r->>'date'
       and e->>'employeeId'=r->>'employeeId',false)) imported
   from jsonb_array_elements(src->'events') e where r->'eventIds' ? (e->>'id')
 )
 select coalesce((r->>'ready')::boolean and (r->>'restDay')::boolean and (r->>'regularMinutes')::numeric=0
   and (r->>'scheduledMinutes')::numeric=0 and jsonb_array_length(r->'segments')=0
   and jsonb_array_length(r->'ot')=1 and jsonb_array_length(r->'eventIds')=2
   and o->>'employeeId'=r->>'employeeId' and o->>'date'=r->>'date' and (o->>'endDate')::date=d
   and o->>'evidenceMode'='manual' and o->>'type'='Paid' and o->>'status'='Approved'
   and o->>'approvedBy' is not null and o->>'id' is not null
   and (o->>'finalApprovedMinutes')::int>0
   and (o->>'finalApprovedMinutes')::int=(r->>'actualOtMinutes')::numeric
   and (o->>'finalApprovedMinutes')::int=(r->>'payableOtMinutes')::numeric
   and (o->>'finalApprovedMinutes')::int=(o->>'managerConfirmedMinutes')::int
   and (o->>'finalApprovedMinutes')::int=extract(epoch from ((o->>'end')::time-(o->>'start')::time))/60
   and n=2 and imported and fin>beg and extract(epoch from (fin-beg))/60 <= (o->>'finalApprovedMinutes')::int
   and (beg at time zone 'Asia/Manila')::date=d and (fin at time zone 'Asia/Manila')::date=d
   and (beg at time zone 'Asia/Manila')::time<(o->>'end')::time
   and (fin at time zone 'Asia/Manila')::time>(o->>'start')::time,false)
 from entry,punches
$$;
revoke all on function private.payroll_import_is_rest_ot_evidence(jsonb,jsonb) from public,anon,authenticated;

do $migration$
declare body text:=pg_get_functiondef('private.payroll_gross_intervals_before_original_decision(jsonb,jsonb,jsonb)'::regprocedure);
 needle text:='result:=private.payroll_gross_intervals_before_manual_ot(src,r,c);';
begin
 if strpos(body,needle)=0 then raise exception 'Unexpected manual OT calculation function'; end if;
 execute replace(body,needle,$new$if (r->>'restDay')::boolean and private.payroll_import_is_rest_ot_evidence(src,r) then
   result:='[]'::jsonb; -- The existing manual OT loop below applies the signed minutes once.
 else
   result:=private.payroll_gross_intervals_before_manual_ot(src,r,c);
 end if;$new$);
end $migration$;
