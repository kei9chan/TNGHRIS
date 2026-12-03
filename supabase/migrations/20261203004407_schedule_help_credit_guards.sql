-- A worked compensatory off restores its existing credit; it must not mint another.
do $$declare ddl text;needle text;begin
 ddl:=pg_get_functiondef('public.submit_schedule_help(text,date,date,uuid,uuid,text,text,text,integer,uuid)'::regprocedure);
 needle:=$n$if not exists(select 1 from jsonb_array_elements(schedule_help.day(actor,p_work_date)) x where x->>'kind'='rest') then$n$;
 if strpos(ddl,needle)=0 then raise exception 'Review changed submission function';end if;
 ddl:=replace(ddl,needle,$r$if exists(select 1 from jsonb_array_elements(schedule_help.day(actor,p_work_date)) x where x->>'compensatoryRequest' is not null) then raise exception 'This is an existing replacement off. Ask your supervisor / HR to confirm it was unused and release that credit';end if;
 if not exists(select 1 from jsonb_array_elements(schedule_help.day(actor,p_work_date)) x where x->>'kind'='rest') then$r$);
 execute ddl;
end $$;
-- Prevent a changed employee assignment from being verified against an old unit.
do $$declare ddl text;needle text;begin
 ddl:=pg_get_functiondef('public.review_schedule_help(uuid,integer,text,text,integer,text,boolean)'::regprocedure);
 needle:=$n$if not coalesce(p_eligible,false) or r.actual_minutes is null or r.actual_minutes<1 then$n$;
 ddl:=replace(ddl,needle,$r$if r.unit is distinct from (select business_unit_id from public.hris_users where id=r.employee_id) then raise exception 'Business unit changed. HR must reconcile the request before granting credit';end if;
 if not coalesce(p_eligible,false) or r.actual_minutes is null or r.actual_minutes<1 then$r$);
 execute ddl;
end $$;
notify pgrst,'reload schema';
