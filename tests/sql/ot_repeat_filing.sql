-- Run on a migrated database; only temporary rows and triggers are exercised.
begin;
create temporary table ot_test_rows as table public.ot_requests with no data;
alter table ot_test_rows add primary key(id);
do $fixture$
declare source text:=pg_get_functiondef('private.prevent_repeat_ot_filing()'::regprocedure);
begin
 execute replace(replace(source,'private.prevent_repeat_ot_filing','pg_temp.test_repeat_ot'),'public.ot_requests','pg_temp.ot_test_rows');
end $fixture$;
create trigger b_prevent_repeat_ot_filing before insert or update of status on ot_test_rows for each row execute function pg_temp.test_repeat_ot();
do $checks$
declare r ot_test_rows; original uuid; other uuid;
begin
 r.id:=gen_random_uuid(); original:=r.id; r.employee_id:=gen_random_uuid(); r.date:=date '2030-01-10';
 r.start_time:='23:00'; r.end_time:='02:00'; r.end_date:=r.date+1; r.status:='Submitted'; r.reason:='Client extension';
 r.requested_minutes:=180; r.hours:=3; r.unpaid_break_minutes:=0; r.ot_type:='Paid'; r.paid_ot_type:='Regular Overtime';
 insert into ot_test_rows select r.*;
 r.id:=gen_random_uuid();
 begin
  insert into ot_test_rows select r.*;
  raise exception 'Expected matching submission to be blocked';
 exception when unique_violation then
  if position(upper(left(original::text,8)) in sqlerrm)=0 then raise;end if;
 end;
 r.status:='Draft'; insert into ot_test_rows select r.*;
 begin
  update ot_test_rows set status='Submitted' where id=r.id;
  raise exception 'Expected matching draft submission to be blocked';
 exception when unique_violation then null;end;
 update ot_test_rows set status='Approved' where id=original;
 r.id:=gen_random_uuid();r.status:='Submitted';
 begin
  insert into ot_test_rows select r.*;
  raise exception 'Expected duplicate against approved request to be blocked';
 exception when unique_violation then null;end;
 -- Different work evidence or a partially overlapping interval remains independently reviewable.
 r.id:=gen_random_uuid();r.reason:='Different assignment'; insert into ot_test_rows select r.*;
 r.id:=gen_random_uuid();r.reason:='Client extension';r.end_time:='03:00';r.requested_minutes:=240;insert into ot_test_rows select r.*;
 r.id:=gen_random_uuid();r.end_time:='02:00';r.requested_minutes:=180;r.employee_id:=gen_random_uuid();insert into ot_test_rows select r.*;
 if (select count(*) from ot_test_rows)<>5 then raise exception 'Unexpected request count';end if;
end $checks$;
rollback;
