-- Synthetic accounts and notice only. All rows, notifications and audit entries roll back.
begin;
do $test$
declare
  hr uuid := gen_random_uuid();
  employee uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  directors uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  target uuid := gen_random_uuid();
  who uuid;
  role_name text;
  item public.pans;
  once_steps jsonb;
  ack_count integer;
begin
  foreach who in array array[hr, employee, outsider] || directors loop
    role_name := case when who = hr then 'HR Staff'
                      when who = any(directors[1:4]) then 'Board of Director' else 'Employee' end;
    insert into auth.users(id,email) values(who, who || '@example.invalid');
    insert into public.hris_users(id,auth_user_id,email,first_name,last_name,full_name,role,status)
      values(who,who,who || '@example.invalid','Isolated','Fixture','Isolated quorum fixture',role_name,'Active');
    insert into public.user_roles(user_id,role_id,is_active,scope_type)
      values(who,role_name,true,'GLOBAL') on conflict do nothing;
  end loop;
  perform set_config('request.jwt.claim.sub',hr::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',hr,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  insert into public.pans(id,employee_id,employee_name,effective_date,status,created_by_user_id,action_taken,particulars,routing_steps)
  values(target,employee,'Isolated quorum fixture',current_date,'Draft',hr,'{"promotion":true}','{}',jsonb_build_array(
    jsonb_build_object('id','hr','userId',hr,'name','HR staff','role','Approver','status','Waiting')));
  item := public.submit_pan(target);
  if (select count(*) from jsonb_array_elements(item.routing_steps) s where s->>'status'='Pending') <> 1
    then raise exception 'Earlier HR approval was bypassed'; end if;
  perform set_config('request.jwt.claim.sub',directors[4]::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',directors[4],'role','authenticated')::text,true);
  begin perform public.approve_pan(target); raise exception 'Director approved before HR';
    exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',hr::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',hr,'role','authenticated')::text,true);
  item := public.approve_pan(target,'HR completed');
  if (select count(*) from jsonb_array_elements(item.routing_steps) s where s->>'status'='Pending' and s->>'role'='Board of Director') < 4
    then raise exception 'Board stage did not open concurrently'; end if;
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'role','authenticated')::text,true);
  begin perform public.approve_pan(target); raise exception 'Unassigned person approved';
    exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',directors[4]::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',directors[4],'role','authenticated')::text,true);
  if not exists(select 1 from public.get_my_actionable_approval_tasks() where request_type='pan' and request_id=target)
    then raise exception 'First eligible director did not receive the task'; end if;
  item := public.approve_pan(target,'First board vote');
  if item.status::text <> 'Pending Approval' then raise exception 'One director must not complete the PAN'; end if;
  once_steps := item.routing_steps;
  begin perform public.approve_pan(target); raise exception 'Duplicate approval accepted';
    exception when insufficient_privilege then null; end;
  if exists(select 1 from public.get_my_actionable_approval_tasks() where request_type='pan' and request_id=target)
    then raise exception 'First signer still has an open approval'; end if;

  -- Grant a secondary board role while the notice is already open. Another director retires.
  execute 'reset role';
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims','{}',true);
  insert into public.user_roles(user_id,role_id,is_active,scope_type) values(directors[5],'Board of Director',true,'GLOBAL');
  update public.hris_users set status='Inactive' where id=directors[3];
  select * into item from public.pans where id=target;
  if exists(select 1 from jsonb_array_elements(item.routing_steps) s where s->>'userId'=directors[3]::text)
    or not exists(select 1 from jsonb_array_elements(item.routing_steps) s where s->>'userId'=directors[5]::text and s->>'status'='Pending')
    then raise exception 'Open route did not follow active board membership'; end if;
  if not exists(select 1 from jsonb_array_elements(item.routing_steps) s
    join jsonb_array_elements(once_steps) old_s on old_s->>'userId'=s->>'userId'
    where s->>'userId'=directors[4]::text and s->>'timestamp'=old_s->>'timestamp' and s->>'notes'='First board vote')
    then raise exception 'Roster change lost the recorded decision'; end if;

  perform set_config('request.jwt.claim.sub',directors[5]::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',directors[5],'role','authenticated')::text,true);
  execute 'set local role authenticated';
  if not exists(select 1 from public.pans where id=target) or
     not exists(select 1 from public.get_my_actionable_approval_tasks() where request_type='pan' and request_id=target)
    then raise exception 'Newly eligible director cannot see or act on this PAN'; end if;
  item := public.approve_pan(target,'Second board vote');
  if item.status::text <> 'Pending Employee' or item.approval_completed_at is null
    or (select count(*) from jsonb_array_elements(item.routing_steps) s where s->>'status'='Approved' and s->>'role'='Board of Director') <> 2
    or exists(select 1 from jsonb_array_elements(item.routing_steps) s where s->>'status'<>'Approved')
    then raise exception 'Two distinct directors did not finish the stage'; end if;
  perform set_config('request.jwt.claim.sub',directors[2]::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',directors[2],'role','authenticated')::text,true);
  if exists(select 1 from public.get_my_actionable_approval_tasks() where request_type='pan' and request_id=target)
    then raise exception 'Stale third approval is still actionable'; end if;
  begin perform public.approve_pan(target); raise exception 'Third approval accepted';
    exception when raise_exception then if sqlerrm <> 'This PAN is not pending approval.' then raise; end if; end;
  execute 'reset role';
  select count(*) into ack_count from public.notifications where related_entity_id=target::text and type='PAN_UPDATE' and user_id=employee::text;
  if ack_count<>1 or exists(select 1 from public.notifications where related_entity_id=target::text and type='PAN_APPROVAL_REQUEST' and not is_read)
    then raise exception 'Acknowledgement notification or stale approval cleanup failed'; end if;
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims','{}',true);
  update public.hris_users set status='Inactive' where id=directors[4];
  update public.user_roles set is_active=false where user_id=directors[5] and role_id='Board of Director';
  perform set_config('request.jwt.claim.sub',employee::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',employee,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  item := public.accept_pan(target,'data:image/png;base64,c2ln','Fixture employee');
  if item.status::text <> 'Completed' then raise exception 'Employee could not acknowledge'; end if;
end $test$;
select 'PASS: two distinct directors, prior HR, live membership, permissions, inboxes, audit, duplicate and late decisions, and employee acknowledgement' result;
rollback;
