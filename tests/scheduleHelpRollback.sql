begin;
do $$
declare e public.hris_users;m public.hris_users;h public.hris_users;other public.hris_users;t public.shift_templates;
 w date:=date_trunc('week',now() at time zone 'Asia/Manila')::date+35;past date:=(now() at time zone 'Asia/Manila')::date-9;
 entries jsonb;rid uuid;cid uuid;uid uuid;sid uuid;v integer;snap jsonb;before_a jsonb;before_b jsonb;notif integer;
begin
 select u.* into e from public.hris_users u join public.hris_users a on a.id=schedule_help.manager(u.id)
 where u.auth_user_id is not null and a.auth_user_id is not null and private.workflow_user_has_role(a.id,'Board of Director')
 and schedule_help.hr(u.id) is not null and u.id<>schedule_help.hr(u.id)
 and exists(select 1 from public.shift_templates st where st.business_unit_id=u.business_unit_id and st.schedule_kind='work' and st.break_minutes=60 and st.start_time<st.end_time and st.end_time-st.start_time>interval '1 hour') limit 1;
 if e.id is null then raise exception 'No eligible test fixture';end if;
 select * into m from public.hris_users where id=schedule_help.manager(e.id);
 select * into h from public.hris_users where id=schedule_help.hr(e.id);
 select * into other from public.hris_users where auth_user_id is not null and lower(status)='active' and id not in(e.id,m.id,h.id)
 and not private.workflow_user_has_role(id,'Board of Director') and not private.workflow_user_has_role(id,'HR Manager') limit 1;
 perform set_config('request.jwt.claim.sub',e.auth_user_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',e.auth_user_id,'role','authenticated')::text,true);
 select * into t from public.shift_templates where business_unit_id=e.business_unit_id and schedule_kind='work' and break_minutes=60 and start_time<end_time and end_time-start_time>interval '1 hour' and private.schedule_preset_visible(created_by) limit 1;
 if t.id is null then raise exception 'No visible fixture preset';end if;
 -- Prepare two fully published weeks through the existing workflow.
 for v in 0..1 loop
 select jsonb_agg(jsonb_build_object('date',d::date,'templateId',case when d::date=w+v*7+5 then null else t.id end,'restDay',d::date=w+v*7+5)) into entries from generate_series(w+v*7,w+v*7+6,'1 day') d;
 sid:=public.submit_my_bod_schedule(w+v*7,entries,'Rollback fixture');
 perform set_config('request.jwt.claim.sub',m.auth_user_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',m.auth_user_id,'role','authenticated')::text,true);
 perform public.review_bod_schedule_submission(sid,(select version from schedule_compliance.submissions where id=sid),true,'Rollback fixture approved');
 perform set_config('request.jwt.claim.sub',e.auth_user_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',e.auth_user_id,'role','authenticated')::text,true);
 end loop;
 snap:=public.get_schedule_request_form();
 if snap->>'actor'<>e.id::text or not (snap->>'eligible')::boolean or not exists(select 1 from jsonb_array_elements(snap->'templates') x where x->>'id'=t.id::text) then raise exception 'Missing form shift or reviewer';end if;
 if exists(select 1 from jsonb_array_elements(snap->'weeks') x where x->>'employeeId'<>e.id::text) then raise exception 'Form leaked other schedules';end if;
 before_a:=schedule_help.day(e.id,w+5);before_b:=schedule_help.day(e.id,w+8);
 rid:=public.submit_schedule_help('move_off',w+5,w+8,t.id,null,'Event coverage','Deputy covers the off');
 if public.get_my_published_weeks(w,2) is distinct from (select jsonb_agg(x order by x->>'week') from jsonb_array_elements(snap->'weeks') x where (x->>'week')::date in (w,w+7)) then raise exception 'Pending swap changed employee calendar';end if;
 if before_a is distinct from schedule_help.day(e.id,w+5) then raise exception 'Pending request changed schedule';end if;
 begin perform public.review_schedule_help(rid,1,'approve','Self approval');raise exception 'Self approval allowed';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',other.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',other.auth_user_id,'role','authenticated')::text,true);
 if exists(select 1 from jsonb_array_elements(public.get_schedule_help()->'requests') x where x->>'id'=rid::text) then raise exception 'Unrelated person sees request';end if;
 begin perform public.review_schedule_help(rid,1,'approve','Other approval');raise exception 'Unrelated approval allowed';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',m.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',m.auth_user_id,'role','authenticated')::text,true);
 perform public.review_schedule_help(rid,1,'approve','Approved both weeks');
 if not exists(select 1 from jsonb_array_elements(schedule_help.day(e.id,w+5)) x where x->>'kind'='work') or not exists(select 1 from jsonb_array_elements(schedule_help.day(e.id,w+8)) x where x->>'kind'='rest') then raise exception 'Cross-week swap not published';end if;
 if exists(select 1 from schedule_help.credits where source_id=rid) then raise exception 'Swap created an extra credit';end if;
 perform set_config('request.jwt.claim.sub',e.auth_user_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',e.auth_user_id,'role','authenticated')::text,true);
 snap:=public.get_my_published_weeks(w,2);
 if not exists(select 1 from jsonb_array_elements(snap->0->'before') x where x->>'date'=(w+5)::text and x->>'kind'='work') or
    not exists(select 1 from jsonb_array_elements(snap->1->'before') x where x->>'date'=(w+8)::text and x->>'kind'='rest') then raise exception 'Employee calendar did not reflect both approved dates';end if;
 -- Historical work uses a preserved rest-day snapshot, with no historical assignments changed.
 snap:=jsonb_build_array(jsonb_build_object('date',past,'kind','rest','name','Rest Day','employeeId',e.id,'businessUnitId',e.business_unit_id));
 insert into public.payroll_schedule_publications(employee_id,business_unit_id,effective_from,effective_to,version,source_hash,snapshot,approval_required,published_by,reference)
 values(e.id,e.business_unit_id,date_trunc('week',past)::date,date_trunc('week',past)::date+6,
 coalesce((select max(version)+1 from public.payroll_schedule_publications where employee_id=e.id and effective_from=date_trunc('week',past)::date),1),md5(snap::text),snap,false,m.id,'Rollback historical fixture');
 perform set_config('request.jwt.claim.sub',e.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',e.auth_user_id,'role','authenticated')::text,true);
 rid:=public.submit_schedule_help('record_work',past,null,null,null,'Past event work','','Supervisor and event register confirmed',480);
 begin perform public.submit_schedule_help('record_work',past,null,null,null,'Duplicate event','','Duplicate evidence',480);raise exception 'Duplicate request allowed';exception when raise_exception then if sqlerrm not like 'A request already exists%' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',m.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',m.auth_user_id,'role','authenticated')::text,true);
 perform public.review_schedule_help(rid,1,'approve','Confirmed event work');
 if exists(select 1 from schedule_help.credits where source_id=rid) then raise exception 'Manager approval issued unverified credit';end if;
 begin perform public.review_schedule_help(rid,2,'verify_credit','Wrong reviewer',null,null,true);raise exception 'Manager granted HR credit';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',h.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',h.auth_user_id,'role','authenticated')::text,true);
 begin perform public.review_schedule_help(rid,2,'verify_credit','Unchecked eligibility');raise exception 'Missing eligibility accepted';exception when raise_exception then if sqlerrm not like 'HR must verify%' then raise;end if;end;
 perform public.review_schedule_help(rid,2,'verify_credit','Verified full day and managerial employment terms',null,null,true);
 select id into cid from schedule_help.credits where source_id=rid;
 if cid is null or snap is distinct from schedule_help.day(e.id,past) then raise exception 'Credit or immutable historical snapshot failed';end if;
 begin perform public.review_schedule_help(rid,2,'verify_credit','Duplicate verification',null,null,true);raise exception 'Duplicate verification allowed';exception when raise_exception then if sqlerrm not like 'Request changed%' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',e.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',e.auth_user_id,'role','authenticated')::text,true);
 uid:=public.submit_schedule_help('use_credit',past,w+9,null,cid,'Take replacement day','Deputy covers');
 begin perform public.submit_schedule_help('use_credit',past,w+10,null,cid,'Double reservation','Deputy covers');raise exception 'Credit double reserved';exception when raise_exception then if sqlerrm not like 'Choose an available%' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',m.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',m.auth_user_id,'role','authenticated')::text,true);
 perform public.review_schedule_help(uid,1,'approve','Approved replacement day');
 if not exists(select 1 from jsonb_array_elements(schedule_help.day(e.id,w+9)) x where x->>'name'='Compensatory Off' and x->>'compensatoryRequest'=uid::text) then raise exception 'Compensatory off label missing';end if;
 begin perform public.review_schedule_help(uid,2,'taken','Future day not taken');raise exception 'Future taken allowed';exception when raise_exception then if sqlerrm not like 'Confirm taken only%' then raise;end if;end;
 perform public.review_schedule_help(uid,2,'cancel_off','Cancelled before use, restore work');
 if (select reserved_by from schedule_help.credits where id=cid) is not null or not exists(select 1 from jsonb_array_elements(schedule_help.day(e.id,w+9)) x where x->>'kind'='work') then raise exception 'Credit release / schedule restore failed';end if;
 -- Returned requests release a reservation and can be resubmitted with a fresh version.
 perform set_config('request.jwt.claim.sub',e.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',e.auth_user_id,'role','authenticated')::text,true);
 uid:=public.submit_schedule_help('use_credit',past,w+10,null,cid,'Replacement date','Deputy covers');
 perform set_config('request.jwt.claim.sub',m.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',m.auth_user_id,'role','authenticated')::text,true);
 perform public.review_schedule_help(uid,1,'return','Please choose another date');
 perform set_config('request.jwt.claim.sub',e.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',e.auth_user_id,'role','authenticated')::text,true);
 if uid<>public.submit_schedule_help('use_credit',past,w+11,null,cid,'Revised replacement','Deputy covers','',null,uid) then raise exception 'Resubmission changed identity';end if;
 perform public.review_schedule_help(uid,3,'withdraw','Withdraw before approval');
 -- No credits for planned event work until it has happened and HR verifies it.
 rid:=public.submit_schedule_help('work_off',w+12,null,t.id,null,'Upcoming event');
 perform set_config('request.jwt.claim.sub',m.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',m.auth_user_id,'role','authenticated')::text,true);
 perform public.review_schedule_help(rid,1,'approve','Authorize event work');
 begin perform public.review_schedule_help(rid,2,'confirm_work','Too early',480,'Proof');raise exception 'Future event confirmed';exception when raise_exception then if sqlerrm not like 'After the event%' then raise;end if;end;
 if exists(select 1 from schedule_help.credits where source_id=rid) then raise exception 'Future event earned credit';end if;

 -- Freeze on the second affected week must roll back the first week as well.
 perform set_config('request.jwt.claim.sub',e.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',e.auth_user_id,'role','authenticated')::text,true);
 uid:=public.submit_schedule_help('move_off',w+8,w+2,t.id,null,'Frozen cross-week test','Deputy covers');
 before_a:=schedule_help.day(e.id,w+2);before_b:=schedule_help.day(e.id,w+8);
 begin
 insert into public.payroll_schedule_freezes(package_id,publication_id,employee_id,date_from,date_to)
 select pkg.id,pub.id,e.id,w+7,w+13 from public.payroll_time_packages pkg cross join lateral(select id from public.payroll_schedule_publications where employee_id=e.id and effective_from=w+7 order by version desc limit 1) pub limit 1;
 if not found then raise exception 'No time-package freeze fixture';end if;
 perform set_config('request.jwt.claim.sub',m.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',m.auth_user_id,'role','authenticated')::text,true);
 begin perform public.review_schedule_help(uid,1,'approve','Frozen must fail');raise exception 'Frozen change allowed';exception when raise_exception then if sqlerrm not like 'Affected week is frozen%' then raise;end if;end;
 if before_a is distinct from schedule_help.day(e.id,w+2) or before_b is distinct from schedule_help.day(e.id,w+8) then raise exception 'Frozen change partially applied';end if;
 raise exception 'ROLLBACK freeze fixture';
 exception when raise_exception then if sqlerrm<>'ROLLBACK freeze fixture' then raise;end if;end;
 perform set_config('request.jwt.claim.sub',m.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',m.auth_user_id,'role','authenticated')::text,true);
 -- An intervening draft edit invalidates approval, without replacing the publication.
 perform public.set_schedule_day_status(e.id,w+1,'rest','Concurrent schedule edit fixture');
 begin perform public.review_schedule_help(uid,1,'approve','Stale must fail');raise exception 'Stale change allowed';exception when raise_exception then if sqlerrm not like 'Schedule changed since submission%' then raise;end if;end;
 perform public.review_schedule_help(uid,1,'reject','Fixture closed');
 perform public.set_schedule_day_status(e.id,w+1,null,'Restore fixture draft');
 -- Simulate passage of time for authorized event work without changing the server clock.
 update schedule_help.requests set work_date=(now() at time zone 'Asia/Manila')::date-1 where id=rid;
 perform public.review_schedule_help(rid,2,'confirm_work','Confirmed actual event shift',480,'Supervisor event register');
 perform set_config('request.jwt.claim.sub',h.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',h.auth_user_id,'role','authenticated')::text,true);
 perform public.review_schedule_help(rid,3,'verify_credit','Full day and eligibility checked',null,null,true);
 if not exists(select 1 from schedule_help.credits where source_id=rid) then raise exception 'Confirmed event did not create verified credit';end if;
 update schedule_help.credits set target_date=(now() at time zone 'Asia/Manila')::date-1 where id=cid;
 perform schedule_help.remind();select count(*) into notif from public.notifications where related_entity_id=(select source_id::text from schedule_help.credits where id=cid);
 perform schedule_help.remind();if notif<>(select count(*) from public.notifications where related_entity_id=(select source_id::text from schedule_help.credits where id=cid)) then raise exception 'Duplicate reminder';end if;

 -- A scheduled off can be confirmed taken only once; it cannot generate a second credit.
 perform set_config('request.jwt.claim.sub',e.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',e.auth_user_id,'role','authenticated')::text,true);
 uid:=public.submit_schedule_help('use_credit',past,w+10,null,cid,'Use verified day','Deputy covers');
 perform set_config('request.jwt.claim.sub',m.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',m.auth_user_id,'role','authenticated')::text,true);
 perform public.review_schedule_help(uid,1,'approve','Approved for use');
 perform set_config('request.jwt.claim.sub',e.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',e.auth_user_id,'role','authenticated')::text,true);
 begin perform public.submit_schedule_help('work_off',w+10,null,t.id,null,'Do not mint another credit');raise exception 'Comp off minted new event';exception when raise_exception then if sqlerrm not like 'This is an existing replacement%' then raise;end if;end;
 -- Move only the fixture date and append a matching snapshot to simulate the date arriving.
 update schedule_help.requests set off_date=(now() at time zone 'Asia/Manila')::date-2 where id=uid;
 snap:=jsonb_build_array(jsonb_build_object('date',(now() at time zone 'Asia/Manila')::date-2,'kind','rest','name','Compensatory Off','compensatoryRequest',uid));
 insert into public.payroll_schedule_publications(employee_id,business_unit_id,effective_from,effective_to,version,source_hash,snapshot,approval_required,published_by,reference)
 values(e.id,e.business_unit_id,date_trunc('week',(now() at time zone 'Asia/Manila')::date-2)::date,date_trunc('week',(now() at time zone 'Asia/Manila')::date-2)::date+6,
 coalesce((select max(version)+1 from public.payroll_schedule_publications where employee_id=e.id and effective_from=date_trunc('week',(now() at time zone 'Asia/Manila')::date-2)::date),1),md5(snap::text),snap,false,m.id,'Rollback taken fixture');
 perform set_config('request.jwt.claim.sub',h.auth_user_id::text,true);perform set_config('request.jwt.claims',jsonb_build_object('sub',h.auth_user_id,'role','authenticated')::text,true);
 perform public.review_schedule_help(uid,2,'taken','Verified off actually taken');
 if (select used_at from schedule_help.credits where id=cid) is null then raise exception 'Credit not consumed';end if;
 begin perform public.review_schedule_help(uid,3,'taken','Duplicate consumption');raise exception 'Credit consumed twice';exception when insufficient_privilege then null;end;
end $$;
select 'PASS: pending isolation, self/unrelated access denial, atomic cross-week swap, historical preservation, duplicate prevention, HR eligibility gate, reservation, cancellation restore, resubmission, future-work guard, freeze/stale atomicity, actual confirmation, used-credit consumption, no compensatory credit recycling and reminder deduplication' as result;
rollback;
