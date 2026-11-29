-- Keep the approval guard server-side. Only describe another request if the
-- caller can see it under the same rules as the OT report.
create or replace function private.ot_review_problem(r public.ot_requests)
returns text language plpgsql stable security definer set search_path='' as $$
declare x public.ot_requests; note text; matches text[] := '{}'; hidden boolean := false;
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
  note:=format('OT-%s · %s · %s · %s',upper(left(x.id::text,8)),to_char(x.date,'Mon DD, YYYY'),
   case when x.start_time is null then private.ot_requested_minutes(x)::text||' minutes (duration only; same reason)'
    else to_char(x.start_time,'HH24:MI')||'–'||to_char(x.end_time,'HH24:MI')||case when coalesce(x.end_date,x.date+(x.end_time<x.start_time)::int)>x.date then ' next day' else '' end end,
   case x.status::text when 'PendingBOD' then 'Waiting for BOD' when 'PendingGM' then 'Waiting for manager' when 'Submitted' then 'Submitted' else x.status::text end);
  matches:=array_append(matches,note);
 end loop;
 if hidden then matches:=array_append(matches,'An active OT request outside your viewing scope. Ask HR to compare the records.'); end if;
 if cardinality(matches)>0 then return 'Conflicting OT: '||array_to_string(matches,'; ')||'. If these are the same hours, reject the duplicate. If the times are wrong, return the pending request for correction.'; end if;
 return null;
end $$;
revoke all on function private.ot_review_problem(public.ot_requests) from public,anon,authenticated;

-- Request history, including a manager approval still awaiting BOD. Table
-- SELECT policies apply. Return dates and status only, without private notes.
create or replace function public.approved_time_request_history(p_search text default '',p_kind text default 'all',p_from date default null,p_to date default null,p_offset integer default 0)
returns table(kind text,reference uuid,employee text,work_date date,through_date date,start_time text,end_time text,status text,minutes integer)
language sql stable security invoker set search_path='' as $$
 select * from (
 select 'OT'::text kind,r.id reference,r.employee_name::text employee,r.date work_date,
  coalesce(r.end_date,r.date+coalesce((r.end_time<r.start_time)::int,0)) through_date,r.start_time::text,r.end_time::text,
  case when r.status::text='Approved' then 'Approved' else 'Manager reviewed · '||r.status::text end status,
  case when r.status::text='Approved' then coalesce(r.final_approved_minutes,round(r.approved_hours*60)::int) else r.manager_confirmed_minutes end minutes
 from public.ot_requests r
 where p_kind in ('all','ot') and (r.status::text='Approved' or (r.status::text in ('Submitted','PendingGM','PendingBOD') and r.manager_confirmed_minutes is not null))
 union all
 select 'Leave',l.id,l.employee_name,l.start_date,l.end_date,l.start_time,l.end_time,
  case when l.status::text='Approved' then 'Approved' else 'Manager reviewed · '||l.status::text end,null::integer
 from public.leave_requests l where p_kind in ('all','leave') and (l.status::text='Approved' or
  (l.status::text in ('PendingBOD','PendingGM','Submitted') and exists(select 1 from jsonb_array_elements(case when jsonb_typeof(l.history_log)='array' then l.history_log else '[]'::jsonb end) h where lower(h->>'action') in ('approve','approved','manager approved'))))
 ) t where (select auth.uid()) is not null and (p_from is null or through_date>=p_from) and (p_to is null or work_date<=p_to)
 and (coalesce(btrim(p_search),'')='' or strpos(lower(employee),lower(btrim(p_search)))>0 or strpos(lower(kind||'-'||reference::text),lower(btrim(p_search)))>0)
 order by work_date desc,reference,kind limit 26 offset greatest(coalesce(p_offset,0),0)
$$;
revoke all on function public.approved_time_request_history(text,text,date,date,integer) from public,anon;
grant execute on function public.approved_time_request_history(text,text,date,date,integer) to authenticated;

notify pgrst,'reload schema';
