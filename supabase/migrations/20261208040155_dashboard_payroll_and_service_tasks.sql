create or replace function private.payroll_time_sources_before_manual_ot(p_scope uuid,p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare src jsonb;filtered jsonb;added jsonb;days jsonb;
begin
 src:=private.payroll_time_sources_before_actual_import(p_scope,p_from,p_to);
 -- Existing sessions have their own work date. Other clock events belong to
 -- the local work date; the selected import explicitly carries overnight times.
 -- Resolve each punch's work date once, before looking for a replacement import.
 with dated_events as materialized (
   select x, x->>'employeeId' employee_id, coalesce(s.work_date,
     ((x->>'timestamp')::timestamptz at time zone 'Asia/Manila')::date) work_date
   from jsonb_array_elements(coalesce(src->'events','[]')) x
   left join public.attendance_clock_sessions s on s.id::text=x->>'clockSessionId'
 )
 select coalesce(jsonb_agg(e.x order by e.x->>'timestamp',e.x->>'id'),'[]') into filtered
 from dated_events e where not exists (
   select 1 from private.payroll_actual_days a where a.scope_id=p_scope
     and a.employee_id::text=e.employee_id and a.work_date=e.work_date
 );
 select coalesce(jsonb_agg(jsonb_build_object(
    'id',a.batch_id::text||':'||a.source_row::text||':'||v.ordinality::text,
    'employeeId',a.employee_id,'timestamp',(v.value->>'timestamp')::timestamptz,
    'type',case v.value->>'type' when 'ClockIn' then 'CLOCK_IN'
      when 'ClockOut' then 'CLOCK_OUT' when 'BreakStart' then 'START_BREAK'
      when 'BreakEnd' then 'END_BREAK' end,
    'source','Import','importBatchId',a.batch_id,
    'importWorkDate',a.work_date
 ) order by (v.value->>'timestamp')::timestamptz,a.employee_id,v.ordinality),'[]'::jsonb)
 into added from private.payroll_actual_days a
 cross join lateral jsonb_array_elements(a.events) with ordinality v
 where a.scope_id=p_scope and a.work_date between p_from-1 and p_to+1;
 select coalesce(jsonb_agg(jsonb_build_object('employeeId',a.employee_id,'date',a.work_date,
    'status',a.day_status,'batchId',a.batch_id,'sourceRow',a.source_row)
    order by a.employee_id,a.work_date),'[]'::jsonb)
 into days from private.payroll_actual_days a
 where a.scope_id=p_scope and a.work_date between p_from and p_to;
 return src||jsonb_build_object('events',filtered||added,'actualAttendanceDays',days);
end $function$;

create or replace function public.get_payroll_break_review_inbox() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare answer jsonb;
begin
 if auth.uid() is null then raise exception 'Sign in to view approvals.' using errcode='42501';end if;
 with actionable as materialized (
  select b.* from private.payroll_break_reviews b
  where b.submitted_by<>auth.uid() and b.hr_by is distinct from auth.uid()
   and ((b.status='pending_hr_manager' and public.has_active_role('HR Manager')) or (b.status='pending_bod' and public.has_active_role('Board of Director')))
   and private.actual_attendance_access(b.scope_id)
 ), scopes as materialized (select distinct scope_id,date_from,date_to from actionable),
 sources as materialized (select s.*,private.payroll_time_sources(scope_id,date_from,date_to) src from scopes s),
 evaluated as materialized (select s.*,private.interpret_payroll_time(src,date_from,date_to) result from sources s),
 pending as materialized (select b.* from actionable b join evaluated v using(scope_id,date_from,date_to)
    where not private.payroll_break_batch_resolved(b.items,v.src,v.result)),
 hashes as materialized (select s.*,md5(private.payroll_time_sources_before_break_review(scope_id,date_from,date_to)::text) hash
    from (select distinct scope_id,date_from,date_to from pending) s)
 select coalesce(jsonb_agg(to_jsonb(b)||jsonb_build_object('scopeName',s.name,'submitter',u.full_name,'hrName',h.full_name,'canAct',true,'stale',b.source_hash<>v.hash) order by b.submitted_at),'[]') into answer
 from pending b join hashes v using(scope_id,date_from,date_to)
 join public.payroll_access_scopes s on s.id=b.scope_id
 left join public.hris_users u on u.auth_user_id=b.submitted_by
 left join public.hris_users h on h.auth_user_id=b.hr_by;
 return answer;
end $$;

-- Use the email's escalation rule. Only return notices the caller can personally serve.
create function public.get_nte_personal_service_tasks() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id(); tasks jsonb;
begin
 if actor is null or not private.can_issue_nte() then return '[]'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'number',n.nte_number,
   'employee',n.recipient_name_snapshot,'days',item->'serviceDays')
   order by (item->>'serviceDays')::int desc nulls last,(item->>'ageDays')::int desc,n.id),'[]')
 into tasks from jsonb_array_elements(private.nte_service_report((now() at time zone 'Asia/Manila')::date,false)) item
 join public.ntes n on n.id=(item->>'id')::uuid
 where n.recipient_employee_id<>actor and private.can_view_nte(n.id) and private.nte_is_published(n.id);
 return tasks;
end $$;
revoke all on function public.get_nte_personal_service_tasks() from public,anon;
grant execute on function public.get_nte_personal_service_tasks() to authenticated;
notify pgrst,'reload schema';
