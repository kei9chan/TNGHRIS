-- Keep the existing 8 AM digest; add a bounded live task list rather than another daily message.
-- Internal helpers are deliberately unavailable to client roles.
create function telegram_private.alert_tasks() returns setof public.ops_assignments
language sql stable security definer set search_path='' as $$
 select a.* from telegram_private.open_tasks() a
 join public.hris_users h on h.id=a.assignee_id and lower(h.status)='active'
 where not coalesce(a.accountability_trial,false)
 and not exists(select 1 from operations_private.ops_snoozes s
  where s.assignment_id=a.id and s.user_id=a.assignee_id and s.state='Queued' and s.until_at>now())
$$;
create function telegram_private.task_payload(p_assignment uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('title',left(coalesce(nullif(v.content->>'title',''),'Assigned task'),100),
  'reference',upper(left(a.id::text,8)), 'deadline',a.due_at,
  'escalation_at',a.due_at+interval '1 hour',
  'overdue',a.due_at<now(), 'assignee',left(to_jsonb(h)->>'full_name',80),
  'escalated',exists(select 1 from public.notifications n where n.related_entity_id=a.id::text
    and n.dedupe_key like 'task-manager-escalation:%:'||a.due_at::text||':%'))
 from telegram_private.alert_tasks() a
 left join public.ops_template_versions v on v.id=a.template_version_id
 join public.hris_users h on h.id=a.assignee_id where a.id=p_assignment
$$;
create function telegram_private.task_agenda(p_user uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with tasks as materialized(select a.* from telegram_private.alert_tasks() a where a.assignee_id=p_user),
 first_tasks as(select * from tasks order by due_at nulls last,id limit 10)
 select jsonb_build_object('task_total',(select count(*) from tasks),'task_list',
  coalesce((select jsonb_agg(telegram_private.task_payload(id) order by due_at nulls last,id) from first_tasks),'[]'::jsonb))
$$;


create or replace function telegram_private.summary(p_user uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
 'approvals',(select count(*) from telegram_private.approvals(p_user)),
 'tasks',(select count(*) from telegram_private.alert_tasks() a where a.assignee_id=p_user and a.due_at>=now() and a.due_at<((now() at time zone 'Asia/Manila')::date+1)::timestamp at time zone 'Asia/Manila'),
 'upcoming_tasks',(select count(*) from telegram_private.alert_tasks() a where a.assignee_id=p_user and (a.due_at is null or a.due_at>=((now() at time zone 'Asia/Manila')::date+1)::timestamp at time zone 'Asia/Manila')),
 'overdue_tasks',(select count(*) from telegram_private.alert_tasks() a where a.assignee_id=p_user and a.due_at<now()),
 'escalations',(select count(distinct coalesce(a.occurrence_id,a.id)) from telegram_private.alert_tasks() a where a.due_at<now()-interval '1 hour' and a.assignee_id<>p_user and operations_private.role_unit(p_user,a.business_unit_id,array['Business Unit Manager','GeneralManager','Admin','Board of Director'])),
 'evaluations',(select count(*) from telegram_private.open_evaluations(p_user) e where e.due_date>=(now() at time zone 'Asia/Manila')::date),
 'overdue_evaluations',(select count(*) from telegram_private.open_evaluations(p_user) e where e.due_date<(now() at time zone 'Asia/Manila')::date),
 'requirements',(select coalesce(sum(remaining),0) from telegram_private.requirements(p_user)))
$$;

create or replace function telegram_private.schedule_alerts_before_guest_requests() returns void language plpgsql security definer set search_path='' as $$
declare a record;r record;uid uuid;local_now timestamp:=now() at time zone 'Asia/Manila';d date;summary jsonb;begin
 if not pg_try_advisory_xact_lock(913728441) then return;end if;
 for a in select c.user_id,c.daily_summary,c.connected_at from telegram_private.accounts c join public.hris_users h on h.id=c.user_id where lower(h.status)='active' loop
  for r in select * from telegram_private.alert_tasks() t where t.assignee_id=a.user_id and t.due_at between now()-interval '24 hours' and now()+interval '30 minutes' loop
   perform telegram_private.enqueue(a.user_id,case when r.due_at>now() then 'task_due' else 'task_overdue' end,
    case when r.due_at>now() then 'task-due:' else 'task-overdue:' end||r.id||':'||r.due_at,r.id,'/operations?view=Tasks&assignment='||r.id,jsonb_build_object('deadline',r.due_at));
  end loop;
  for r in select distinct e.evaluation_id,e.due_date from telegram_private.open_evaluations(a.user_id) e where e.due_date between local_now::date and local_now::date+1 loop
   perform telegram_private.enqueue(a.user_id,'evaluation_due','evaluation-due:'||r.evaluation_id||':'||r.due_date,r.evaluation_id,'/evaluation/perform/'||r.evaluation_id,jsonb_build_object('date',r.due_date));
  end loop;
  for r in select n.id,n.response_deadline,x.deadline_exclusive from public.ntes n join private.nte_receipts x on x.nte_id=n.id where n.recipient_employee_id=a.user_id and private.nte_is_published(n.id)
   and n.status::text<>'Closed' and n.response_date is null and x.closed_at is null and x.deadline_exclusive>now() and x.deadline_exclusive<=now()+interval '24 hours' loop
   perform telegram_private.enqueue(a.user_id,'nte_due','nte-due:'||r.id||':'||r.deadline_exclusive,r.id,'/feedback/nte/'||r.id,jsonb_build_object('deadline',r.response_deadline));
  end loop;
  for r in select n.id,x.deadline_exclusive from public.ntes n join private.nte_receipts x on x.nte_id=n.id where n.status::text<>'Closed' and n.response_date is null
   and x.deadline_exclusive between now()-interval '24 hours' and now() and exists(select 1 from telegram_private.case_handlers(n.id) h where h=a.user_id) loop
   perform telegram_private.enqueue(a.user_id,'nte_overdue','nte-overdue:'||r.id||':'||r.deadline_exclusive,r.id,'/feedback/nte/'||r.id);
  end loop;
  for r in select n.id,n.approval_version from public.ntes n join telegram_private.approvals(a.user_id) p on p.request_type='nte' and p.request_id=n.id loop
   perform telegram_private.enqueue(a.user_id,'nte_approval','nte-approval:'||r.id||':'||r.approval_version,r.id,'/feedback/nte/'||r.id);
  end loop;
  -- Work-date checks use the published schedule and approved punch corrections.
  for d in select local_now::date-v from generate_series(0,1) v loop
   if telegram_private.missing_punch(a.user_id,d) then
    perform telegram_private.enqueue(a.user_id,'attendance_missing','missing-punch:'||d,null,'/payroll/attendance-requests',jsonb_build_object('date',d));
   end if;
  end loop;
  if local_now::time>=time '08:00' and local_now::time<time '12:00' then
   for r in select * from telegram_private.requirements(a.user_id) loop
    perform telegram_private.enqueue(a.user_id,r.category,'requirements-reminder:'||r.id||':'||local_now::date,r.id,'/employees/onboarding/view/'||r.id,jsonb_build_object('count',r.remaining));
   end loop;
   if a.daily_summary then
    summary:=telegram_private.summary(a.user_id);
    if exists(select 1 from jsonb_each_text(summary) v where v.value::int>0) then
     perform telegram_private.enqueue(a.user_id,'digest','digest:'||local_now::date,null,'/notifications?view=actions',summary);
    end if;
   end if;
  end if;
 end loop;
end $$;


-- A separate in-app escalation reaches active BU managers even without Telegram.
-- One event per work item/deadline/manager; older backlog stays in daily summaries and Coverage.
create function telegram_private.escalate_tasks() returns void
language plpgsql security definer set search_path='' as $$
declare r record; manager_id uuid; event text;begin
 for r in select distinct on(coalesce(t.occurrence_id,t.checklist_run_id,t.id)) t.*
  from telegram_private.alert_tasks() t where t.due_at between now()-interval '24 hours' and now()-interval '1 hour'
  order by coalesce(t.occurrence_id,t.checklist_run_id,t.id),t.due_at,t.id loop
  for manager_id in select h.id from public.hris_users h where lower(h.status)='active' and h.id<>r.assignee_id
   and operations_private.role_unit(h.id,r.business_unit_id,array['Business Unit Manager']) loop
   event:='task-manager-escalation:'||coalesce(r.occurrence_id,r.checklist_run_id,r.id)||':'||r.due_at||':'||manager_id;
   insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
    values(manager_id::text,'TASK_ESCALATION','Overdue task requires follow-up',
    coalesce(telegram_private.task_payload(r.id)->>'title','Assigned task')||' remains incomplete more than one hour after its deadline. Review the task and follow up with the assigned employee.',
    '/operations?view=Tasks&assignment='||r.id,r.id::text,event) on conflict do nothing;
   perform telegram_private.enqueue(manager_id,'task_escalation',
    'task-escalated:'||coalesce(r.occurrence_id,r.id)||':'||r.due_at,r.id,
    '/operations?view=Tasks&assignment='||r.id,jsonb_build_object('deadline',r.due_at));
  end loop;
 end loop;
end $$;


create or replace function telegram_private.schedule_alerts() returns void language plpgsql security definer set search_path='' as $$
declare q record;begin
 if not pg_try_advisory_xact_lock(913728441) then return;end if;
 perform telegram_private.escalate_tasks();
 perform telegram_private.schedule_alerts_before_guest_requests();
 for q in select review_id from guest_pulse.manager_requests where status='New' loop
  perform guest_pulse.notify_manager_request(q.review_id);
 end loop;
end $$;

create or replace function telegram_private.queue_notification() returns trigger language plpgsql security definer set search_path='' as $$
declare c text:='general';path text:=coalesce(new.link,'/notifications');t text:=upper(coalesce(new.type,''));s text:=lower(coalesce(new.title,''));eid uuid; nid uuid;key text;recipient uuid;task public.ops_assignments;oncall public.manpower_requests;
begin
 if coalesce(new.dedupe_key,'') like 'task-manager-escalation:%' or coalesce(new.dedupe_key,'') like 'guest-manager%' then return new;end if;
 select id into recipient from public.hris_users where id::text=new.user_id;
 if recipient is null then return new;end if;
 begin eid:=new.related_entity_id::uuid;exception when invalid_text_representation then eid:=null;end;
 if eid is null then begin eid:=substring(path from '[?&](?:item|review)=([0-9a-f-]{36})')::uuid;exception when invalid_text_representation then eid:=null;end;end if;
 if telegram_private.oncall_pending(recipient,eid) then
  select * into oncall from public.manpower_requests where id=eid;
  perform telegram_private.enqueue(recipient,'oncall','oncall:'||eid||':'||oncall.approval_stage||':'||coalesce(oncall.revision,1),eid,
   '/approvals?type=manpower&item='||eid,telegram_private.oncall_payload(eid));
  return new;
 end if;
 select id into nid from public.ntes where id=eid;
 if nid is null then select nte_id into nid from public.resolutions where id=eid;end if;
 if nid is not null or path like '%/feedback/nte/%' or path like '%type=nte%' or t like 'NTE%' or t='RESOLUTION_ISSUED' or s like '%nte %' or s like '%notice of decision%' then
  begin nid:=coalesce(nid,substring(path from '/feedback/nte/([0-9a-f-]{36})')::uuid,substring(path from '[?&]item=([0-9a-f-]{36})')::uuid);exception when invalid_text_representation then return new;end;
  if nid is not null and exists(select 1 from public.ntes where id=nid) and (s like '%approval%' or t like '%APPROVAL%') then
   if exists(select 1 from telegram_private.approvals(recipient) a where a.request_type='nte' and a.request_id=nid) then
    perform telegram_private.enqueue(recipient,'nte_approval','nte-approval:'||nid||':'||(select approval_version from public.ntes where id=nid),nid,'/feedback/nte/'||nid);
   end if;
  end if;return new;
 end if;
 if path like '/operations%' then
  if new.dedupe_key like 'ops-snooze:%' then
   select * into task from public.ops_assignments where id=eid and assignee_id=recipient;
   if found then perform telegram_private.enqueue(recipient,case when task.due_at>now() then 'task_due' else 'task_overdue' end,new.dedupe_key,eid,path,jsonb_build_object('deadline',task.due_at));end if;
  elsif coalesce(new.dedupe_key,'') not like 'ops-phone-assignment:%' and coalesce(new.dedupe_key,'') !~ '^ops:[0-9a-f-]{36}:(assigned|due|overdue)(:|$)' then
   perform telegram_private.enqueue(recipient,'operations_review','notification:'||new.id,eid,path);
  end if;return new;
 end if;
 if t in('SCHEDULE_PUBLISHED','ONBOARDING_ASSIGNED','OFFBOARDING_ASSIGNED','OFFBOARDING_STARTED') or path like '/employees/onboarding/%' then return new;end if;
 if t like 'TICKET%' or path like '/helpdesk/tickets%' then return new;end if;
 if t like 'ANNOUNCEMENT%' then c:='announcement';
 elsif t='EVALUATION_ASSIGNED' then c:='evaluation_assigned';
 elsif t like '%APPROVAL%' or s like '%approval required%' or s like '%pending%approval%' then c:='approval';path:='/approvals';
 elsif t like '%LEAVE%' or t like 'OT_%' or t like 'WFH_%' or t like '%REQUEST%APPROVED%' or t like '%REQUEST%REJECTED%' then c:='request_update';
 elsif path like '/payroll/attendance%' then c:='attendance_update';
 elsif t like '%DOCUMENT%' or t like '%CONTRACT%' or path like '/feedback/memo%' or path like '/employees/memo%' then c:='document';
 elsif t like 'ASSET%' then c:='asset';
 end if;
 if eid is not null and exists(select 1 from telegram_private.approvals(recipient) a where a.request_id=eid) then
  c:='approval';path:='/approvals';
 elsif c='approval' then c:='general';path:=coalesce(new.link,'/notifications');end if;
 key:='notification:'||new.id;
 perform telegram_private.enqueue(recipient,c,key,eid,path);
 return new;
end $$;

create or replace function public.telegram_worker(p_timestamp bigint,p_nonce uuid,p_action text,p_payload text,p_signature text) returns jsonb language plpgsql security definer set search_path='' as $$
declare secret text; expected text; args jsonb; a uuid; item jsonb; result jsonb:='[]'; j telegram_private.jobs; lease_id uuid; gate telegram_private.delivery_gate; retry_seconds integer; out_payload jsonb;begin
 select decrypted_secret into secret from vault.decrypted_secrets where name='tng_phone_push_signing';
 if p_timestamp is null or p_nonce is null or p_action is null or p_payload is null or secret is null or abs(extract(epoch from clock_timestamp())-p_timestamp)>120 or length(p_payload)>65536 then raise exception 'Unauthorized' using errcode='42501';end if;
 expected:=encode(extensions.hmac(convert_to(p_timestamp::text||E'\n'||p_nonce::text||E'\ntelegram:'||p_action||E'\n'||p_payload,'UTF8'),convert_to(secret,'UTF8'),'sha256'),'hex');
 if p_signature is null or p_signature<>expected then raise exception 'Unauthorized' using errcode='42501';end if;
 insert into telegram_private.nonces(nonce) values(p_nonce) on conflict do nothing;
 if not found then raise exception 'Already processed' using errcode='42501';end if;
 args:=p_payload::jsonb;
 if p_action='connect' then
 if (args->>'chat_id')::bigint<=0 or coalesce(args->>'token','') !~ '^[a-f0-9]{48}$' then return '{"connected":false}'::jsonb;end if;
 select user_id into a from telegram_private.links where token_hash=encode(extensions.digest(args->>'token','sha256'),'hex') and expires_at>now();
 if a is null then return '{"connected":false}'::jsonb;end if;
 perform pg_advisory_xact_lock(hashtextextended(a::text,8));
 delete from telegram_private.links where user_id=a and token_hash=encode(extensions.digest(args->>'token','sha256'),'hex') and expires_at>now();
 if not found or not exists(select 1 from public.hris_users where id=a and lower(status)='active') then return '{"connected":false}'::jsonb;end if;
 if exists(select 1 from telegram_private.accounts where chat_id=(args->>'chat_id')::bigint and user_id<>a) then return '{"connected":false}'::jsonb;end if;
 update telegram_private.jobs set state='cancelled' where user_id=a and state in('pending','sending');
 insert into telegram_private.accounts(user_id,chat_id,username) values(a,(args->>'chat_id')::bigint,left(args->>'username',64))
 on conflict(user_id) do update set chat_id=excluded.chat_id,username=excluded.username,connected_at=now();
 return '{"connected":true}'::jsonb;
 elsif p_action in('claim','control') then
 select * into gate from telegram_private.delivery_gate where id for update;
 if gate.next_at>clock_timestamp() or gate.lease_until>clock_timestamp() then
  return case when p_action='control' then '{}'::jsonb else '[]'::jsonb end;
 end if;
 if p_action='control' then
  lease_id:=gen_random_uuid();
  update telegram_private.delivery_gate set lease=lease_id,lease_until=clock_timestamp()+interval '15 seconds' where id;
  return jsonb_build_object('lease',lease_id);
 end if;
 update telegram_private.jobs set state='cancelled' where state in('pending','sending') and (created_at<now()-interval '24 hours' or attempts>=5);
 for j in select q.* from telegram_private.jobs q join telegram_private.accounts c on c.user_id=q.user_id and c.chat_id=q.chat_id join public.hris_users u on u.id=q.user_id
 where lower(u.status)='active' and (q.state='pending' or (q.state='sending' and q.lease_until<now())) and q.next_at<=now()
 and (args->>'job_id' is null or q.id=(args->>'job_id')::uuid)
 order by case when q.kind='test' then 0 when q.category in('oncall','guest_manager_request') then 1 else 2 end,q.created_at limit 50 for update of q skip locked loop
 if not telegram_private.deliverable(j) then update telegram_private.jobs set state='cancelled' where id=j.id;continue;end if;
 out_payload:=j.payload;
 if j.category='digest' then
  out_payload:=telegram_private.summary(j.user_id);
  if not exists(select 1 from jsonb_each_text(out_payload) v where v.value::int>0) then update telegram_private.jobs set state='cancelled' where id=j.id;continue;end if;
  out_payload:=out_payload||telegram_private.task_agenda(j.user_id);
 elsif j.category in('task_assigned','task_due','task_overdue','task_escalation') then
  out_payload:=telegram_private.task_payload(j.entity_id);
 elsif j.category='approval_digest' then
  out_payload:=telegram_private.approval_summary(j.user_id);
  if out_payload='{}'::jsonb then update telegram_private.jobs set state='cancelled' where id=j.id;continue;end if;
 elsif j.category='guest_manager_request' then out_payload:=guest_pulse.manager_payload(j.entity_id);
 elsif j.category='oncall' then out_payload:=telegram_private.oncall_payload(j.entity_id);
 elsif j.category in('onboarding','clearance') then
  select jsonb_build_object('count',remaining) into out_payload from telegram_private.requirements(j.user_id) where id=j.entity_id;
 end if;
 lease_id:=gen_random_uuid();
 update telegram_private.jobs set state='sending',attempts=attempts+1,lease=lease_id,lease_until=now()+interval '2 minutes',payload=out_payload where id=j.id;
 update telegram_private.delivery_gate set lease=lease_id,lease_until=clock_timestamp()+interval '15 seconds' where id;
 return jsonb_build_array(jsonb_build_object('id',j.id,'lease',lease_id,'chat_id',j.chat_id::text,'kind',j.kind,'category',j.category,'path',j.path,'payload',out_payload));
 end loop;
 return '[]'::jsonb;
 elsif p_action='control_finish' then
 retry_seconds:=greatest(0,least(86400,coalesce((args->>'retry_after')::integer,0)));
 update telegram_private.delivery_gate set lease=null,lease_until=null,next_at=clock_timestamp()+greatest(interval '1100 milliseconds',make_interval(secs=>retry_seconds)) where id and lease=(args->>'lease')::uuid;
 return '{"ok":true}'::jsonb;
 elsif p_action='finish' then
 for item in select * from jsonb_array_elements(args->'results') loop
 select * into j from telegram_private.jobs where id=(item->>'id')::uuid and lease=(item->>'lease')::uuid and state='sending' for update;
 if not found then continue;end if;
 retry_seconds:=greatest(0,least(86400,coalesce((item->>'retry_after')::integer,0)));
 update telegram_private.delivery_gate set lease=null,lease_until=null,next_at=clock_timestamp()+greatest(interval '1100 milliseconds',make_interval(secs=>retry_seconds)) where id and lease=j.lease;
 if item->>'status'='blocked' then
  delete from telegram_private.accounts where user_id=j.user_id and chat_id=j.chat_id;
  update telegram_private.jobs set state='cancelled' where user_id=j.user_id and chat_id=j.chat_id and state in('pending','sending');
 else
  update telegram_private.jobs set state=case when item->>'status'='sent' then 'sent' when attempts>=5 and retry_seconds=0 then 'failed' else 'pending' end,
   attempts=case when retry_seconds>0 then greatest(0,attempts-1) else attempts end,
   sent_at=case when item->>'status'='sent' then now() else null end,
   next_at=now()+make_interval(secs=>case when retry_seconds>0 then retry_seconds else least(3600,60*power(2,j.attempts)::int) end),lease_until=null where id=j.id;
  if item->>'status'='sent' and j.category like 'nte_%' then
   perform private.nte_event(j.entity_id,'Telegram alert sent',jsonb_build_object('recipient',j.user_id,'category',j.category,'deliveryId',j.id),'telegram-sent:'||j.id);
  end if;
 end if;
 end loop;
 return '{"ok":true}'::jsonb;
 elsif p_action='dispatch' then return '{"ok":true}'::jsonb;
 end if;
 raise exception 'Unsupported action';
end$$;


alter function telegram_private.deliverable(telegram_private.jobs) rename to deliverable_before_task_agenda;
create function telegram_private.deliverable(j telegram_private.jobs) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if j.category in('task_assigned','task_due','task_overdue','task_escalation') then
  if not exists(select 1 from telegram_private.alert_tasks() a where a.id=j.entity_id
   and (j.category<>'task_escalation' or a.due_at<=now()-interval '1 hour')) then return false;end if;
 end if;
 return telegram_private.deliverable_before_task_agenda(j);
end $$;
revoke all on all functions in schema telegram_private from public,anon,authenticated;
notify pgrst,'reload schema';
