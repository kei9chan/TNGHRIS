-- Keep the approval guard server-side. Only describe another request if the
-- caller can see it under the same rules as the OT report.
create or replace function private.ot_review_problem(r public.ot_requests)
returns text language plpgsql stable security definer set search_path='' as $$
declare x public.ot_requests; note text; matches text[] := '{}'; hidden boolean := false; overlap_start timestamp; overlap_end timestamp;
begin
 if exists(select 1 from public.payroll_schedule_freezes f where f.employee_id=r.employee_id and r.date between f.date_from and f.date_to) then return 'Payroll locked — authorized correction required';end if;
 if coalesce(private.ot_requested_minutes(r),0)<=0 then return 'Requested extra-work duration needs correction';end if;
 if r.status::text not in ('Submitted','PendingGM','PendingBOD') then return null; end if;
 for x in select t.* from public.ot_requests t
  where t.id<>r.id and t.employee_id=r.employee_id and t.date between r.date-1 and r.date+1
   and t.status::text not in ('Draft','Rejected','Cancelled','Canceled')
   and ((r.start_time is not null and t.start_time is not null
    and t.date+t.start_time < coalesce(r.end_date,r.date+(r.end_time<r.start_time)::int)+r.end_time
    and coalesce(t.end_date,t.date+(t.end_time<t.start_time)::int)+t.end_time > r.date+r.start_time)
    or (r.start_time is null and t.start_time is null and t.date=r.date
     and private.ot_requested_minutes(t)=private.ot_requested_minutes(r) and lower(btrim(t.reason))=lower(btrim(r.reason))))
  order by (t.status::text='Approved') desc,t.date,t.start_time,t.id
 loop
  if not coalesce(x.employee_id=public.current_hris_user_id() or private.can_read_ot_report(x.employee_id,x.business_unit_id)
      or private.current_actor_can_read_assigned_ot(x.id),false) then hidden:=true; continue; end if;
  if r.start_time is not null and x.start_time is not null then
   overlap_start:=greatest(r.date+r.start_time,x.date+x.start_time);
   overlap_end:=least(coalesce(r.end_date,r.date+(r.end_time<r.start_time)::int)+r.end_time,coalesce(x.end_date,x.date+(x.end_time<x.start_time)::int)+x.end_time);
  end if;
  note:=format('OT-%s · %s · %s',upper(left(x.id::text,8)),
   case when x.start_time is null then to_char(x.date,'Mon DD, YYYY')||' · '||private.ot_requested_minutes(x)::text||' minutes (duration only; same reason)'
    else to_char(x.date+x.start_time,'Mon DD, YYYY HH12:MI AM')||' → '||to_char(coalesce(x.end_date,x.date+(x.end_time<x.start_time)::int)+x.end_time,'Mon DD, YYYY HH12:MI AM') end,
   case x.status::text when 'PendingBOD' then 'Waiting for BOD' when 'PendingGM' then 'Waiting for manager' when 'Submitted' then 'Waiting for manager' else x.status::text end);
  if r.start_time is not null and x.start_time is not null then
   note:=note||E'\nOverlapping clock time: '||to_char(overlap_start,'Mon DD, YYYY HH12:MI AM')||' → '||to_char(overlap_end,'Mon DD, YYYY HH12:MI AM')||' ('||round(extract(epoch from overlap_end-overlap_start)/3600,2)::text||' hours before unpaid breaks).';
  end if;
  matches:=array_append(matches,note);
 end loop;
 if hidden then matches:=array_append(matches,'An active OT request outside your viewing scope. Ask HR to compare the records.'); end if;
 if cardinality(matches)>0 then return 'Conflicting OT request (not a conflict with the published schedule):'||E'\n'||array_to_string(matches,E'\n\n')||E'\nCheck both requests, especially AM/PM and the end date. Return the incorrect pending request for correction; reject only a confirmed duplicate. A forwarding note is not a recorded approval.'; end if;
 return null;
end $$;
revoke all on function private.ot_review_problem(public.ot_requests) from public,anon,authenticated;


