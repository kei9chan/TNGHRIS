-- Read-only projection. Preserve caller permissions and row policies.
create function public.other_on_call_slots(p_unit uuid,p_week date,p_exclude uuid)
returns table(day_key text, dept text, label text, shift text, state text, slots text, target text)
language sql stable security invoker set search_path='' as $$
 select d->>'date', coalesce(nullif(i->>'departmentId',''),r.department_id::text),
 i->>'departmentName',i->>'shiftTime',r.status::text,
 coalesce(i->>'requestedCount',i->>'onCallNeeded'),i->>'requiredFte'
 from public.manpower_requests r
 cross join lateral jsonb_array_elements(case when jsonb_typeof(r.coverage_days::jsonb)='array' and r.coverage_days::jsonb <> '[]'::jsonb then r.coverage_days::jsonb
 else jsonb_build_array(jsonb_build_object('date',r.date_needed,'items',r.items)) end) d
 cross join lateral jsonb_array_elements(case when jsonb_typeof(d->'items')='array' then d->'items' else '[]' end) i
 where r.id is distinct from p_exclude and r.business_unit_id=p_unit and r.status in ('Approved','Pending')
 and coalesce(d->>'coverageRequired','true') <> 'false'
 and d->>'date' between to_char(p_week-1,'YYYY-MM-DD') and to_char(p_week+6,'YYYY-MM-DD')
$$;
revoke all on function public.other_on_call_slots(uuid,date,uuid) from public,anon;
grant execute on function public.other_on_call_slots(uuid,date,uuid) to authenticated;