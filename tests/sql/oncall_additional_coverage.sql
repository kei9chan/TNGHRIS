-- Exercise the deployed RPC bodies with temporary relations and a synthetic requester.
begin;
create temporary table oc_test_people(id uuid primary key,status text,full_name text);
create temporary table oc_test_departments(id uuid primary key,name text,business_unit_id uuid);
create temporary table oc_test_requests as table public.manpower_requests with no data;
alter table oc_test_requests add primary key (id);
create temporary table oc_test_revisions as table private.manpower_request_revisions with no data;
create function pg_temp.oc_actor() returns uuid language sql as $$select '00000000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.oc_permission(text,text) returns boolean language sql as $$select true$$;
create function pg_temp.oc_unit(uuid,uuid) returns boolean language sql as $$select true$$;
do $fixture$
declare body text;
begin
 body:=pg_get_functiondef('private.normalize_manpower_coverage_days(jsonb,uuid,uuid)'::regprocedure);
 body:=replace(body,'private.normalize_manpower_coverage_days','pg_temp.oc_normalize');
 body:=replace(body,'public.departments','pg_temp.oc_test_departments');
 body:=replace(body,'public.manpower_requests','pg_temp.oc_test_requests');
 execute body;
 body:=pg_get_functiondef('public.create_manpower_request_v2(jsonb)'::regprocedure);
 body:=replace(body,'public.create_manpower_request_v2','pg_temp.oc_submit');
 body:=replace(body,'public.current_hris_user_id','pg_temp.oc_actor');
 body:=replace(body,'public.has_feature_permission','pg_temp.oc_permission');
 body:=replace(body,'public.has_workflow_permission','pg_temp.oc_permission');
 body:=replace(body,'private.user_can_request_for_business_unit','pg_temp.oc_unit');
 body:=replace(body,'public.hris_users','pg_temp.oc_test_people');
 body:=replace(body,'public.manpower_requests','pg_temp.oc_test_requests');
 body:=replace(body,'private.normalize_manpower_coverage_days','pg_temp.oc_normalize');
 body:=replace(body,'private.manpower_request_revisions','pg_temp.oc_test_revisions');
 execute body;
end $fixture$;
do $test$
declare
 bu uuid:=gen_random_uuid(); dept uuid:=gen_random_uuid(); item jsonb; days jsonb:='[]'; payload jsonb; submitted jsonb; original uuid; i integer;
begin
 insert into oc_test_people values(pg_temp.oc_actor(),'active','Test Requester');
 insert into oc_test_departments values(dept,'Test Dept',bu);
 for i in 0..4 loop
   item:=jsonb_build_object('departmentId',dept,'requiredFte',case when i<2 then 2 else 1 end,'reportingFte',0,'ratePerDay',800,'shiftTime','Mid','reason','Absent employee');
   days:=days||jsonb_build_array(jsonb_build_object('date',date '2030-01-01'+i,'coverageRequired',true,'items',jsonb_build_array(item)));
 end loop;
 payload:=jsonb_build_object('submissionId',gen_random_uuid(),'businessUnitId',bu,'businessUnitName','Test unit','coverageDays',days,'startDate','2030-01-01','endDate','2030-01-05');
 submitted:=pg_temp.oc_submit(payload);
 original:=(submitted->>'requestId')::uuid;
 if pg_temp.oc_submit(payload)<>submitted then raise exception 'Retry returned a different ID';end if;
 begin
   perform pg_temp.oc_submit(payload||'{"generalNote":"different"}');
   raise exception 'Retry with changed payload accepted';
 exception when unique_violation then null;end;
 perform pg_temp.oc_submit(payload||jsonb_build_object('submissionId',gen_random_uuid()));
 update oc_test_requests set status='Approved' where id=original;
 perform pg_temp.oc_submit(payload||jsonb_build_object('submissionId',gen_random_uuid()));
 if (select count(*) from oc_test_requests)<>3 or (select count(*) from oc_test_revisions)<>3 or
    (select count(*) from oc_test_requests where status='Pending')<>2 or
    (select count(*) from oc_test_requests where coverage_day_count=5 and total_staff_days=7 and grand_total=5600)<>3 then raise exception 'Independent approval, revision or cost mismatch';end if;
 begin
   perform pg_temp.oc_normalize(jsonb_build_array(jsonb_build_object('date','2030-01-01','items',jsonb_build_array(item,item))),bu,null);
   raise exception 'Duplicate department accepted within one day of the same request';
 exception when unique_violation then null;end;
end $test$;
rollback;
