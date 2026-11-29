-- Only neutral template keys, counts and HRIS destinations leave the database.
alter table telegram_private.accounts add column daily_summary boolean not null default true;
alter table telegram_private.jobs add column category text not null default 'general',
 add column event_key text, add column entity_id uuid, add column payload jsonb not null default '{}',
 add column path text not null default '/notifications';
create unique index telegram_event_once on telegram_private.jobs(user_id,event_key);
create table telegram_private.delivery_gate (
 id boolean primary key default true check(id), next_at timestamptz not null default now(),
 lease uuid, lease_until timestamptz, activated_at timestamptz not null default now()
);
insert into telegram_private.delivery_gate(id) values(true);
alter table telegram_private.delivery_gate enable row level security;
revoke all on telegram_private.delivery_gate from public,anon,authenticated;

create function telegram_private.enqueue(p_user uuid,p_category text,p_key text,p_entity uuid default null,p_path text default '/notifications',p_payload jsonb default '{}') returns void
language sql security definer set search_path='' as $$
 insert into telegram_private.jobs(user_id,chat_id,kind,category,event_key,entity_id,path,payload)
 select a.user_id,a.chat_id,'notification',p_category,p_key,p_entity,p_path,p_payload
 from telegram_private.accounts a join public.hris_users h on h.id=a.user_id
 where a.user_id=p_user and lower(h.status)='active'
 on conflict(user_id,event_key) do nothing
$$;

create function public.telegram_preferences(p_daily_summary boolean default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a uuid:=telegram_private.actor(); value boolean;begin
 if p_daily_summary is not null then update telegram_private.accounts set daily_summary=p_daily_summary where user_id=a;end if;
 select daily_summary into value from telegram_private.accounts where user_id=a;
 return jsonb_build_object('daily_summary',coalesce(value,true),'summary_time','08:00','timezone','Asia/Manila');
end $$;
revoke all on function public.telegram_preferences(boolean) from public,anon;
grant execute on function public.telegram_preferences(boolean) to authenticated;

-- Reuse the approval centre's current routing rules. The temporary service claim
-- is confined to this inaccessible helper and restored even on failure.
create function telegram_private.approvals(p_user uuid) returns table(request_type text,request_id uuid,type_label text)
language plpgsql security definer set search_path='' as $$
declare saved text:=current_setting('request.jwt.claims',true);begin
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 return query select * from public.get_actionable_approval_tasks_for_actor(p_user)
 union select 'nod',r.id,'HR decisions' from public.resolutions r cross join lateral jsonb_array_elements(r.approver_steps) a
 where r.status='Pending Approval' and r.employee_id<>p_user and a->>'userId'=p_user::text and a->>'status'='Pending';
 perform set_config('request.jwt.claims',coalesce(saved,''),true);
exception when others then
 perform set_config('request.jwt.claims',coalesce(saved,''),true);raise;
end $$;

create function telegram_private.workflow_event() returns trigger language plpgsql security definer set search_path='' as $$
declare uid uuid;r record;key text;pub public.payroll_schedule_publications;begin
 if tg_table_name='ntes' then
  if new.status::text='Issued' and (tg_op='INSERT' or old.status::text is distinct from 'Issued') then
   perform telegram_private.enqueue(new.recipient_employee_id,'nte_issued','nte-issued:'||new.id,new.id,'/feedback/nte/'||new.id);
  end if;
  if tg_op='UPDATE' and new.revision_requested_at is not null and new.revision_requested_at is distinct from old.revision_requested_at then
   for uid in select * from telegram_private.case_handlers(new.id) loop
    perform telegram_private.enqueue(uid,'nte_revision','nte-revision:'||new.id||':'||new.revision_requested_at,new.id,'/feedback/nte/'||new.id);
   end loop;
  end if;
  if tg_op='UPDATE' and new.response_date is not null and new.response_date is distinct from old.response_date then
   for uid in select * from telegram_private.case_handlers(new.id) loop
    perform telegram_private.enqueue(uid,'nte_response','nte-response:'||new.id||':'||new.response_date,new.id,'/feedback/nte/'||new.id);
   end loop;
  end if;
 elsif tg_table_name='resolutions' then
  if new.nte_id is null then return new;end if;
  if new.status='Pending Approval' and (tg_op='INSERT' or old.status is distinct from new.status) then
   for uid in select distinct h.id from jsonb_array_elements(new.approver_steps) a join public.hris_users h on h.id::text=a->>'userId' where a->>'status'='Pending' and h.id<>new.employee_id loop
    perform telegram_private.enqueue(uid,'nte_decision_approval','nod-approval:'||new.id||':'||new.updated_at,new.nte_id,'/feedback/nte/'||new.nte_id);
   end loop;
  elsif new.status in('Issued','Pending Acknowledgement') and (tg_op='INSERT' or old.status not in('Issued','Pending Acknowledgement','Acknowledged')) then
   perform telegram_private.enqueue(new.employee_id,'nte_decision','nod-issued:'||new.id,new.nte_id,'/feedback/nte/'||new.nte_id);
  end if;
 elsif tg_table_name='ops_assignments' then
  if tg_op='INSERT' or (new.assignee_id,new.due_at) is distinct from (old.assignee_id,old.due_at) then
   perform telegram_private.enqueue(new.assignee_id,'task_assigned','task-assigned:'||new.id||':'||new.due_at,new.id,'/operations?view=Tasks&assignment='||new.id,jsonb_build_object('deadline',new.due_at));
  end if;
 elsif tg_table_name='payroll_released_payslips' then
  perform telegram_private.enqueue(new.employee_id,'payslip','payslip:'||new.id,new.id,'/payroll/payslips');
 elsif tg_table_name in('payroll_schedule_publications','payroll_schedule_overrides') then
  if tg_table_name='payroll_schedule_publications' then pub:=new;
  else select * into pub from public.payroll_schedule_publications where id=new.publication_id;end if;
  if not pub.approval_required or exists(select 1 from public.payroll_schedule_overrides o where o.publication_id=pub.id and o.decision='approve') then
   perform telegram_private.enqueue(pub.employee_id,'schedule','schedule:'||pub.id,pub.id,'/payroll/my-schedule');
  end if;
 elsif tg_table_name='onboarding_checklists' then
  if tg_op='INSERT' or new.tasks is distinct from old.tasks then
   for r in select distinct h.id from jsonb_array_elements(coalesce(new.tasks,'[]')) t join public.hris_users h on h.id::text=coalesce(nullif(t->>'ownerUserId',''),new.employee_id::text) loop
    perform telegram_private.enqueue(r.id,q.category,'requirements-assigned:'||new.id,new.id,'/employees/onboarding/view/'||new.id,jsonb_build_object('count',q.remaining))
    from telegram_private.requirements(r.id) q where q.id=new.id;
   end loop;
  end if;
 elsif tg_table_name='tickets' then
  if tg_op='INSERT' or (new.status,new.assigned_to_id,new.chat_thread,new.last_follow_up_at) is distinct from (old.status,old.assigned_to_id,old.chat_thread,old.last_follow_up_at) then
   key:='ticket:'||new.id||':'||txid_current();
   for uid in select distinct h.id from public.hris_users h where h.id in(new.requester_id,new.assigned_to_id) and h.id is distinct from public.current_hris_user_id() loop
    perform telegram_private.enqueue(uid,'ticket',key,new.id,'/helpdesk/tickets');
   end loop;
  end if;
 elsif tg_table_name='attendance_punch_requests' then
  if tg_op='UPDATE' and new.status is distinct from old.status and new.status<>'pending' then
   perform telegram_private.enqueue(new.employee_id,'attendance_update','punch-result:'||new.id||':'||new.status,new.id,'/payroll/attendance-requests');
  end if;
 end if;return new;
end $$;
create trigger telegram_nte_event after insert or update on public.ntes for each row execute function telegram_private.workflow_event();
create trigger telegram_nod_event after insert or update on public.resolutions for each row execute function telegram_private.workflow_event();
create trigger telegram_assignment_event after insert or update on public.ops_assignments for each row execute function telegram_private.workflow_event();
create trigger telegram_payslip_event after insert on public.payroll_released_payslips for each row execute function telegram_private.workflow_event();
create trigger telegram_schedule_event after insert on public.payroll_schedule_publications for each row execute function telegram_private.workflow_event();
create trigger telegram_schedule_approval_event after insert or update on public.payroll_schedule_overrides for each row execute function telegram_private.workflow_event();
create trigger telegram_requirements_event after insert or update on public.onboarding_checklists for each row execute function telegram_private.workflow_event();
create trigger telegram_ticket_event after insert or update on public.tickets for each row execute function telegram_private.workflow_event();
create trigger telegram_punch_event after update on public.attendance_punch_requests for each row execute function telegram_private.workflow_event();

-- One bounded scan per minute. No old assignment/issuance backfill or repeated
-- overdue pings: daily summaries cover work that remains open.
create function telegram_private.schedule_alerts() returns void language plpgsql security definer set search_path='' as $$
declare a record;r record;uid uuid;local_now timestamp:=now() at time zone 'Asia/Manila';d date;summary jsonb;begin
 if not pg_try_advisory_xact_lock(913728441) then return;end if;
 for a in select c.user_id,c.daily_summary,c.connected_at from telegram_private.accounts c join public.hris_users h on h.id=c.user_id where lower(h.status)='active' loop
  for r in select * from telegram_private.open_tasks() t where t.assignee_id=a.user_id and t.due_at between now()-interval '24 hours' and now()+interval '30 minutes' loop
   perform telegram_private.enqueue(a.user_id,case when r.due_at>now() then 'task_due' else 'task_overdue' end,
    case when r.due_at>now() then 'task-due:' else 'task-overdue:' end||r.id||':'||r.due_at,r.id,'/operations?view=Tasks&assignment='||r.id,jsonb_build_object('deadline',r.due_at));
  end loop;
  for r in select distinct on(coalesce(t.occurrence_id,t.id)) t.* from telegram_private.open_tasks() t where t.due_at between now()-interval '24 hours' and now()-interval '1 hour' and t.assignee_id<>a.user_id
   and operations_private.role_unit(a.user_id,t.business_unit_id,array['Business Unit Manager']) loop
   perform telegram_private.enqueue(a.user_id,'task_escalation','task-escalated:'||coalesce(r.occurrence_id,r.id)||':'||r.due_at,r.id,'/operations?view=Coverage',jsonb_build_object('deadline',r.due_at));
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

-- Opening a notice is recorded separately from receipt/signature/response.
create function public.record_nte_opened(p_nte_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare a uuid:=telegram_private.actor();begin
 if not private.can_view_nte(p_nte_id) then raise exception 'NTE unavailable' using errcode='42501';end if;
 if exists(select 1 from public.ntes where id=p_nte_id and recipient_employee_id=a) and private.nte_is_published(p_nte_id) then
  perform private.nte_event(p_nte_id,'Employee opened notice in HRIS',jsonb_build_object('recipient',a),'nte-opened:'||p_nte_id||':'||a);
 end if;
end $$;
revoke all on function public.record_nte_opened(uuid) from public,anon;
grant execute on function public.record_nte_opened(uuid) to authenticated;

create function telegram_private.open_tasks() returns setof public.ops_assignments language sql stable security definer set search_path='' as $$
 select a.* from public.ops_assignments a
 where a.status in('Assigned','In Progress')
 and operations_private.member(a.assignee_id,a.business_unit_id)
 and (a.checklist_run_id is null or exists(select 1 from public.ops_checklist_runs r where r.id=a.checklist_run_id and r.submitted_at is null))
 and (a.occurrence_id is null or exists(select 1 from public.ops_occurrence_staff s join public.ops_occurrences o on o.id=s.occurrence_id where s.assignment_id=a.id and s.employee_id=a.assignee_id and s.active and o.status='Open'))
$$;
create function telegram_private.open_evaluations(p_user uuid) returns table(id uuid,evaluation_id uuid,due_date date)
language sql stable security definer set search_path='' as $$
 select a.id,a.evaluation_id,a.due_date from public.evaluation_assignments a join public.evaluations e on e.id=a.evaluation_id
 where a.status='Pending' and e.status='InProgress' and p_user=any(a.evaluator_user_ids)
 and not exists(select 1 from public.evaluation_submissions s where s.evaluation_id=a.evaluation_id and s.subject_employee_id=a.employee_id and s.rater_id=p_user)
$$;
create function telegram_private.requirements(p_user uuid) returns table(id uuid,category text,remaining bigint)
language sql stable security definer set search_path='' as $$
 select c.id,case when t.template_type::text='Offboarding' then 'clearance' else 'onboarding' end,count(*)
 from public.onboarding_checklists c join public.onboarding_checklist_templates t on t.id=c.template_id
 cross join lateral jsonb_array_elements(coalesce(c.tasks,'[]')) task
 where c.status::text not in('Completed','Approved')
 and coalesce(nullif(task->>'ownerUserId',''),c.employee_id::text)=p_user::text
 and coalesce(task->>'status','Pending') in('Pending','Overdue','Rejected')
 group by c.id,t.template_type
$$;
create function telegram_private.case_handlers(p_id uuid) returns setof uuid language sql stable security definer set search_path='' as $$
 select u.id from public.ntes n left join public.incident_reports i on i.id=n.incident_report_id
 join public.hris_users u on u.id in(n.issued_by_user_id,i.assigned_to_id)
 where n.id=p_id and u.id<>n.recipient_employee_id and lower(u.status)='active'
$$;

create function telegram_private.missing_punch(p_user uuid,p_date date) returns boolean language plpgsql stable security definer set search_path='' as $$
declare facts jsonb; events jsonb; sid uuid;begin
 if p_date<(now() at time zone 'Asia/Manila')::date-2 then return false;end if;
 facts:=private.attendance_review_facts(p_user,p_date);
 if not coalesce((facts->>'eligible')::boolean,false) or (facts->>'shiftEnd')::timestamptz>now()-interval '1 hour' then return false;end if;
 if not coalesce((facts->>'hasPunch')::boolean,false) then return true;end if;
 select id into sid from public.attendance_clock_sessions where employee_id=p_user and work_date=p_date;
 if sid is not null then events:=private.attendance_session_events(sid);
 else select coalesce(jsonb_agg(jsonb_build_object('type',type)),'[]') into events from public.time_events where employee_id=p_user
 and timestamp between (facts->>'shiftStart')::timestamptz-interval '4 hours' and (facts->>'shiftEnd')::timestamptz+interval '8 hours';end if;
 return not exists(select 1 from jsonb_array_elements(events) e where e->>'type' in('CLOCK_IN','ClockIn','clock_in'))
 or not exists(select 1 from jsonb_array_elements(events) e where e->>'type' in('CLOCK_OUT','ClockOut','clock_out'));
end $$;

create function telegram_private.summary(p_user uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
 'approvals',(select count(*) from telegram_private.approvals(p_user)),
 'tasks',(select count(*) from telegram_private.open_tasks() a where a.assignee_id=p_user and a.due_at>=now() and a.due_at<((now() at time zone 'Asia/Manila')::date+1)::timestamp at time zone 'Asia/Manila'),
 'overdue_tasks',(select count(*) from telegram_private.open_tasks() a where a.assignee_id=p_user and a.due_at<now()),
 'escalations',(select count(distinct coalesce(a.occurrence_id,a.id)) from telegram_private.open_tasks() a where a.due_at<now()-interval '1 hour' and a.assignee_id<>p_user and operations_private.role_unit(p_user,a.business_unit_id,array['Business Unit Manager'])),
 'evaluations',(select count(*) from telegram_private.open_evaluations(p_user) e where e.due_date>=(now() at time zone 'Asia/Manila')::date),
 'overdue_evaluations',(select count(*) from telegram_private.open_evaluations(p_user) e where e.due_date<(now() at time zone 'Asia/Manila')::date),
 'requirements',(select coalesce(sum(remaining),0) from telegram_private.requirements(p_user)))
$$;

-- Recheck sensitive access and live completion immediately before delivery.
create function telegram_private.deliverable(j telegram_private.jobs) returns boolean language plpgsql security definer set search_path='' as $$
declare n public.ntes;begin
 if j.category like 'nte_%' then
  select * into n from public.ntes where id=j.entity_id;if not found then return false;end if;
  if j.category='nte_approval' then return exists(select 1 from telegram_private.approvals(j.user_id) a where a.request_type='nte' and a.request_id=n.id);end if;
  if j.category='nte_decision_approval' then return j.user_id<>n.recipient_employee_id and exists(select 1 from public.resolutions r cross join lateral jsonb_array_elements(r.approver_steps) a where r.nte_id=n.id and r.status='Pending Approval' and a->>'userId'=j.user_id::text and a->>'status'='Pending');end if;
  if j.category in('nte_revision','nte_response','nte_overdue') then
   if not exists(select 1 from telegram_private.case_handlers(n.id) h where h=j.user_id) then return false;end if;
   if j.category='nte_revision' then return n.status::text='Draft' and n.revision_requested_at is not null;end if;
   if j.category='nte_overdue' then return n.status::text<>'Closed' and n.response_date is null and exists(select 1 from private.nte_receipts r where r.nte_id=n.id and r.deadline_exclusive<=now());end if;
   return n.response_date is not null;
  end if;
  if n.recipient_employee_id<>j.user_id or not private.nte_is_published(n.id) then return false;end if;
  if j.category='nte_due' then return n.status::text<>'Closed' and n.response_date is null and exists(select 1 from private.nte_receipts r where r.nte_id=n.id and r.closed_at is null and r.deadline_exclusive>now());end if;
  if j.category='nte_decision' then return exists(select 1 from public.resolutions r where r.nte_id=n.id and r.status in('Issued','Pending Acknowledgement','Acknowledged'));end if;
  return true;
 elsif j.category='approval' then
  return exists(select 1 from telegram_private.approvals(j.user_id) a where a.request_id=j.entity_id);
 elsif j.category in('task_assigned','task_due','task_overdue','task_escalation') then
  return exists(select 1 from telegram_private.open_tasks() a where a.id=j.entity_id
   and ((a.assignee_id=j.user_id and not exists(select 1 from operations_private.ops_snoozes s where s.assignment_id=a.id and s.state='Queued' and s.until_at>now()))
   or (j.category='task_escalation' and a.assignee_id<>j.user_id and operations_private.role_unit(j.user_id,a.business_unit_id,array['Business Unit Manager'])))
   and (j.payload->>'deadline' is null or a.due_at=(j.payload->>'deadline')::timestamptz)
   and (j.category<>'task_due' or a.due_at>now()) and (j.category not in('task_overdue','task_escalation') or a.due_at<now()));
 elsif j.category in('evaluation_assigned','evaluation_due') then
  return exists(select 1 from telegram_private.open_evaluations(j.user_id) a where a.evaluation_id=j.entity_id);
 elsif j.category in('onboarding','clearance') then
  return exists(select 1 from telegram_private.requirements(j.user_id) r where r.id=j.entity_id and r.remaining>0);
 elsif j.category='attendance_missing' then return telegram_private.missing_punch(j.user_id,(j.payload->>'date')::date);
 elsif j.category='digest' then return exists(select 1 from telegram_private.accounts a where a.user_id=j.user_id and a.daily_summary) and j.event_key='digest:'||(now() at time zone 'Asia/Manila')::date;
 end if;
 return true;
end $$;

-- Existing scoped notification recipients remain authoritative. Text is classified,
-- never copied. Sources with dedicated transactional triggers are excluded here.
create or replace function telegram_private.queue_notification() returns trigger language plpgsql security definer set search_path='' as $$
declare c text:='general';path text:=coalesce(new.link,'/notifications');t text:=upper(coalesce(new.type,''));s text:=lower(coalesce(new.title,''));eid uuid; nid uuid;key text;recipient uuid;task public.ops_assignments;
begin
 select id into recipient from public.hris_users where id::text=new.user_id;
 if recipient is null then return new;end if;
 begin eid:=new.related_entity_id::uuid;exception when invalid_text_representation then eid:=null;end;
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

-- Signed worker with a database-wide single-send lease, including bot replies.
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
 order by case when q.kind='test' then 0 else 1 end,q.created_at limit 50 for update of q skip locked loop
 if not telegram_private.deliverable(j) then update telegram_private.jobs set state='cancelled' where id=j.id;continue;end if;
 out_payload:=j.payload;
 if j.category='digest' then
  out_payload:=telegram_private.summary(j.user_id);
  if not exists(select 1 from jsonb_each_text(out_payload) v where v.value::int>0) then update telegram_private.jobs set state='cancelled' where id=j.id;continue;end if;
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

create or replace function telegram_private.dispatch_tick() returns void language plpgsql security definer set search_path='' as $$
declare secret text;t bigint:=floor(extract(epoch from clock_timestamp()));n uuid:=gen_random_uuid();s text;begin
 perform telegram_private.schedule_alerts();
 delete from telegram_private.nonces where created_at<now()-interval '10 minutes';
 delete from telegram_private.links where expires_at<now();
 delete from telegram_private.jobs where created_at<now()-interval '30 days';
 if not exists(select 1 from telegram_private.jobs where (state='pending' or (state='sending' and lease_until<now())) and next_at<=now()) then return;end if;
 select decrypted_secret into secret from vault.decrypted_secrets where name='tng_phone_push_signing';if secret is null then return;end if;
 s:=encode(extensions.hmac(convert_to(t::text||E'\n'||n::text||E'\ntelegram:dispatch\n{}','UTF8'),convert_to(secret,'UTF8'),'sha256'),'hex');
 perform net.http_post(url:='https://tnghris-omega.vercel.app/api/phone-push?telegram=dispatch',body:=jsonb_build_object('timestamp',t,'nonce',n,'signature',s),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=60000);
end$$;

revoke all on all functions in schema telegram_private from public,anon,authenticated;
notify pgrst,'reload schema';

create function public.telegram_action_summary() returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=telegram_private.actor();begin
 return jsonb_build_object('counts',telegram_private.summary(a),
 'decisions',coalesce((select jsonb_agg(jsonb_build_object('id',r.nte_id)) from public.resolutions r where r.status='Pending Approval' and r.employee_id<>a and exists(select 1 from jsonb_array_elements(r.approver_steps) s where s->>'userId'=a::text and s->>'status'='Pending')),'[]'),
 'requirements',coalesce((select jsonb_agg(to_jsonb(r)) from telegram_private.requirements(a) r),'[]'));
end $$;
revoke all on function public.telegram_action_summary() from public,anon;
grant execute on function public.telegram_action_summary() to authenticated;

create or replace function public.get_nte_response_workflow(p_nte_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not private.can_view_nte(p_nte_id) then raise exception 'NTE unavailable' using errcode='42501';end if;
 select jsonb_build_object('receipt',to_jsonb(r),'canRecordService',private.can_issue_nte() and n.recipient_employee_id<>public.current_hris_user_id(),
 'published',private.nte_is_published(n.id),'isRecipient',n.recipient_employee_id=public.current_hris_user_id(),
 'canRespond',r.nte_id is not null and r.closed_at is null and now()<r.deadline_exclusive and nullif(trim(n.employee_response),'') is null and n.recipient_employee_id=public.current_hris_user_id(),
 'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.id) from private.nte_case_events e where e.nte_id=n.id and (n.recipient_employee_id<>public.current_hris_user_id() or e.event in ('Receipt documented','Employee explanation submitted','Employee dashboard notification delivered','For Notice of Decision Drafting','Employee opened notice in HRIS') or (e.event='Telegram alert sent' and e.details->>'recipient'=public.current_hris_user_id()::text))),'[]'::jsonb)) into result from public.ntes n left join private.nte_receipts r on r.nte_id=n.id where n.id=p_nte_id;
 return result;
end $$;

