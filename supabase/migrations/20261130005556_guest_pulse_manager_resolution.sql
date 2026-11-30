-- A guest's request is not acknowledged until an authorized manager acts in HRIS.
create table guest_pulse.manager_requests(
 review_id uuid primary key references guest_pulse.reviews(id),
 unit_id uuid not null references public.business_units(id),
 created_at timestamptz not null,
 legacy boolean not null default false,
 status text not null default 'New' check(status in('New','Acknowledged','In progress','Resolved','Closed - no contact','Closed - declined')),
 acknowledged_at timestamptz,acknowledged_by uuid references public.hris_users(id),
 concern text,cause text,action_taken text,result text,outcome text,
 updated_at timestamptz not null default now(),updated_by uuid references public.hris_users(id),
 closed_at timestamptz,version integer not null default 1,
 check((acknowledged_at is null)=(acknowledged_by is null)),
 check(status='New' or acknowledged_at is not null),
 check(status not in('In progress','Resolved','Closed - no contact','Closed - declined') or
  (length(trim(concern))>=5 and length(trim(cause))>=5 and length(trim(action_taken))>=5 and length(trim(result))>=5
   and concern is not null and cause is not null and action_taken is not null and result is not null))
);
create index manager_requests_open on guest_pulse.manager_requests(unit_id,status,created_at);
create table guest_pulse.manager_request_events(
 id bigint generated always as identity primary key,
 review_id uuid not null references guest_pulse.manager_requests(review_id),
 actor uuid references public.hris_users(id),event text not null,details jsonb not null default '{}',created_at timestamptz not null default now()
);
create index manager_request_events_review on guest_pulse.manager_request_events(review_id,created_at);
alter table guest_pulse.manager_requests enable row level security;
alter table guest_pulse.manager_request_events enable row level security;
revoke all on guest_pulse.manager_requests,guest_pulse.manager_request_events from public,anon,authenticated;

create function guest_pulse.manager_can_handle(p_actor uuid,p_unit uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.hris_users where id=p_actor and lower(status::text)='active')
 and operations_private.role_unit(p_actor,p_unit,array['Business Unit Manager'])
$$;
-- Respect managers' explicit multi-unit role scopes as well as their home unit.
create or replace function guest_pulse.allowed(u uuid,edit boolean) returns boolean language sql stable security definer set search_path='' as $$
select exists(select 1 from public.hris_users h where h.id=public.current_hris_user_id() and lower(h.status::text)='active' and
 (public.has_active_role('Admin') or public.has_active_role('Board of Director') or
 (not edit and (public.has_active_role('GeneralManager') or public.has_active_role('Operations Director') or lower(trim(h.position))='operations director'))
 or guest_pulse.manager_can_handle(h.id,u)))
$$;
create function guest_pulse.manager_path(p_id uuid) returns text language sql stable security definer set search_path='' as $$
 select '/operations?view=Guest+Pulse&unit='||unit_id||'&managerRequest='||review_id from guest_pulse.manager_requests where review_id=p_id
$$;
create function guest_pulse.manager_pending(p_actor uuid,p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from guest_pulse.manager_requests q where q.review_id=p_id and q.status='New' and not q.legacy and guest_pulse.manager_can_handle(p_actor,q.unit_id))
$$;
create function guest_pulse.manager_payload(p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('unit',left(b.name,100),'form',left(f.title,100),'table',left(r.table_label,80),'submitted_at',q.created_at,'reference',upper(left(q.review_id::text,8)))
 from guest_pulse.manager_requests q join guest_pulse.reviews r on r.id=q.review_id join guest_pulse.tables t using(token)
 join guest_pulse.forms f on f.id=t.form join public.business_units b on b.id=q.unit_id where q.review_id=p_id
$$;
create function guest_pulse.notify_manager_request(p_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare q guest_pulse.manager_requests; manager_id uuid; payload jsonb;
begin
 select * into q from guest_pulse.manager_requests where review_id=p_id;
 if not found or q.status<>'New' then return;end if;
 payload:=guest_pulse.manager_payload(p_id);
 for manager_id in select h.id from public.hris_users h where guest_pulse.manager_can_handle(h.id,q.unit_id) loop
  insert into public.notifications(user_id,type,title,message,link,dedupe_key,related_entity_id)
  values(manager_id::text,'GENERAL',case when q.legacy then 'Guest Pulse · Previous manager request needs review' else 'Urgent · Guest requests manager assistance' end,
   (payload->>'unit')||' · '||(payload->>'table')||'. Acknowledge the request and record the guest concern, action taken and outcome in Guest Pulse.',
   guest_pulse.manager_path(p_id),'guest-manager:'||p_id||':'||manager_id,p_id::text) on conflict do nothing;
  if not q.legacy then
   perform telegram_private.enqueue(manager_id,'guest_manager_request','guest-manager:'||p_id,p_id,guest_pulse.manager_path(p_id),payload);
  end if;
 end loop;
end $$;
create function guest_pulse.capture_manager_request() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.manager then
  insert into guest_pulse.manager_requests(review_id,unit_id,created_at)
  select new.id,f.unit,new.created_at from guest_pulse.tables t join guest_pulse.forms f on f.id=t.form where t.token=new.token
  on conflict(review_id) do nothing;
  insert into guest_pulse.manager_request_events(review_id,event) values(new.id,'Guest requested manager');
  perform guest_pulse.notify_manager_request(new.id);
 end if;
 return new;
end $$;
create trigger capture_guest_manager_request after insert on guest_pulse.reviews for each row execute function guest_pulse.capture_manager_request();

-- Existing requests remain visible for review without sending an urgent, stale alert.
insert into guest_pulse.manager_requests(review_id,unit_id,created_at,legacy)
select r.id,f.unit,r.created_at,true from guest_pulse.reviews r join guest_pulse.tables t using(token) join guest_pulse.forms f on f.id=t.form where r.manager;
insert into guest_pulse.manager_request_events(review_id,event)
select review_id,'Imported previous request; outcome not yet recorded' from guest_pulse.manager_requests where legacy;

create function public.guest_pulse_manager_requests(p_unit uuid default null,p_filter text default 'Open',p_request uuid default null,p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id(); result jsonb;
begin
 if actor is null or not exists(select 1 from public.hris_users where id=actor and lower(status::text)='active') then raise exception 'Sign in required';end if;
 if p_filter not in('Open','Closed','All') or p_offset<0 then raise exception 'Invalid filter';end if;
 with permitted as materialized(
  select q.*,r.table_label,r.visit,r.answers,r.contact,f.title,b.name unit_name,ack.full_name acknowledged_name,upd.full_name updated_name,
  guest_pulse.manager_can_handle(actor,q.unit_id) can_handle,
  coalesce((select jsonb_agg(jsonb_build_object('name',h.full_name,'connected',exists(select 1 from telegram_private.accounts a where a.user_id=h.id))) from public.hris_users h where guest_pulse.manager_can_handle(h.id,q.unit_id)),'[]') managers,
  coalesce((select jsonb_agg(jsonb_build_object('name',h.full_name,'state',j.state,'sent_at',j.sent_at)) from telegram_private.jobs j join public.hris_users h on h.id=j.user_id where j.entity_id=q.review_id and j.category='guest_manager_request'),'[]') telegram,
  coalesce((select jsonb_agg(jsonb_build_object('event',e.event,'at',e.created_at,'actor',h.full_name,'details',e.details) order by e.id) from guest_pulse.manager_request_events e left join public.hris_users h on h.id=e.actor where e.review_id=q.review_id),'[]') history
  from guest_pulse.manager_requests q join guest_pulse.reviews r on r.id=q.review_id join guest_pulse.tables t using(token)
  join guest_pulse.forms f on f.id=t.form join public.business_units b on b.id=q.unit_id
  left join public.hris_users ack on ack.id=q.acknowledged_by left join public.hris_users upd on upd.id=q.updated_by
  where guest_pulse.allowed(q.unit_id,false) and (p_request is not null or p_unit is null or q.unit_id=p_unit)
 ), filtered as (
  select * from permitted where (p_request is null or review_id=p_request) and (p_request is not null or p_filter='All' or
  (p_filter='Open' and closed_at is null) or (p_filter='Closed' and closed_at is not null))
 )
 select jsonb_build_object('total',(select count(*) from filtered),'rows',coalesce((select jsonb_agg(to_jsonb(x)) from
 (select * from filtered order by (closed_at is null) desc,created_at desc,review_id limit 25 offset p_offset)x),'[]'),
 'summary',(select jsonb_build_object('new',count(*) filter(where status='New'),'in_progress',count(*) filter(where status in('Acknowledged','In progress')),'resolved',count(*) filter(where status='Resolved'),'closed_other',count(*) filter(where status like 'Closed%')) from permitted)) into result;
 return result;
end $$;

create function public.guest_pulse_manager_update(p_request uuid,p_action text,p_version integer,p_details jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id();q guest_pulse.manager_requests;field text;next_status text;recipient uuid;
begin
 select * into q from guest_pulse.manager_requests where review_id=p_request for update;
 if not found or not guest_pulse.manager_can_handle(actor,q.unit_id) then raise exception 'Only the responsible business unit manager may update this request';end if;
 if p_version is distinct from q.version then raise exception 'This request changed. Refresh and review the latest update.';end if;
 if q.closed_at is not null then raise exception 'This request is already closed';end if;
 if p_action='acknowledge' then
  if q.status<>'New' then raise exception 'This request is already acknowledged';end if;
  update guest_pulse.manager_requests set status='Acknowledged',acknowledged_at=now(),acknowledged_by=actor,updated_at=now(),updated_by=actor,version=version+1 where review_id=p_request;
  insert into guest_pulse.manager_request_events(review_id,actor,event) values(p_request,actor,'Manager acknowledged');
  update telegram_private.jobs set state='cancelled' where entity_id=p_request and category='guest_manager_request' and state='pending';
 elsif p_action='resolve' then
  if q.acknowledged_at is null then raise exception 'Acknowledge the request before recording the resolution';end if;
  foreach field in array array['concern','cause','action_taken','result'] loop
   if jsonb_typeof(p_details->field) is distinct from 'string' or length(trim(p_details->>field))<5 or length(p_details->>field)>3000 then raise exception 'Complete the concern, cause, action taken and result (5–3000 characters each)';end if;
  end loop;
  next_status:=case p_details->>'outcome' when 'Resolved' then 'Resolved' when 'Follow-up required' then 'In progress' when 'Unable to contact guest' then 'Closed - no contact' when 'Guest declined assistance' then 'Closed - declined' else null end;
  if next_status is null then raise exception 'Choose an outcome';end if;
  update guest_pulse.manager_requests set status=next_status,concern=trim(p_details->>'concern'),cause=trim(p_details->>'cause'),action_taken=trim(p_details->>'action_taken'),result=trim(p_details->>'result'),outcome=p_details->>'outcome',
   updated_at=now(),updated_by=actor,closed_at=case when next_status='In progress' then null else now() end,version=version+1 where review_id=p_request;
  insert into guest_pulse.manager_request_events(review_id,actor,event,details) values(p_request,actor,'Manager recorded outcome',p_details||jsonb_build_object('status',next_status));
  if next_status<>'In progress' then
   for recipient in select h.id from public.hris_users h where lower(h.status::text)='active' and operations_private.role_unit(h.id,q.unit_id,array['Board of Director','Operations Director','GeneralManager']) loop
    insert into public.notifications(user_id,type,title,message,link,dedupe_key,related_entity_id)
    values(recipient::text,'GENERAL','Guest Pulse · Manager request outcome recorded','Outcome: '||(p_details->>'outcome')||'. Review the manager feedback and resolution in Guest Pulse.',guest_pulse.manager_path(p_request),'guest-manager-result:'||p_request||':'||recipient,p_request::text) on conflict do nothing;
   end loop;
  end if;
 else raise exception 'Unsupported action';end if;
end $$;
revoke all on function public.guest_pulse_manager_requests(uuid,text,uuid,integer),public.guest_pulse_manager_update(uuid,text,integer,jsonb) from public,anon;
grant execute on function public.guest_pulse_manager_requests(uuid,text,uuid,integer),public.guest_pulse_manager_update(uuid,text,integer,jsonb) to authenticated;

-- Retry routing on the existing minute tick so newly connected/reassigned managers
-- can receive the original urgent alert. One event per request and recipient.
alter function telegram_private.schedule_alerts() rename to schedule_alerts_before_guest_requests;
create function telegram_private.schedule_alerts() returns void language plpgsql security definer set search_path='' as $$
declare q record;begin
 perform telegram_private.schedule_alerts_before_guest_requests();
 for q in select review_id from guest_pulse.manager_requests where status='New' loop
  perform guest_pulse.notify_manager_request(q.review_id);
 end loop;
end $$;

create or replace function telegram_private.enqueue(p_user uuid,p_category text,p_key text,p_entity uuid default null,p_path text default '/notifications',p_payload jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
begin
 if p_category='guest_manager_request' and not guest_pulse.manager_pending(p_user,p_entity) then return;end if;
 if p_category<>'guest_manager_request' and telegram_private.alert_mode(p_user)='approvals' then
  if p_category='digest' then
   p_category:='approval_digest';p_payload:=telegram_private.approval_summary(p_user);p_path:='/notifications?view=actions';
   if p_payload='{}'::jsonb then return;end if;
  elsif p_category<>'oncall' then return;
  end if;
 end if;
 insert into telegram_private.jobs(user_id,chat_id,kind,category,event_key,entity_id,path,payload)
 select a.user_id,a.chat_id,'notification',p_category,p_key,p_entity,p_path,p_payload
 from telegram_private.accounts a join public.hris_users h on h.id=a.user_id
 where a.user_id=p_user and lower(h.status)='active'
 on conflict(user_id,event_key) do nothing;
end $$;

alter function telegram_private.deliverable(telegram_private.jobs) rename to deliverable_before_guest_requests;
create function telegram_private.deliverable(j telegram_private.jobs) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if j.category='guest_manager_request' then return guest_pulse.manager_pending(j.user_id,j.entity_id);end if;
 return telegram_private.deliverable_before_guest_requests(j);
end $$;
create or replace function public.telegram_alert_mode(p_mode text) returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=telegram_private.actor();begin
 if p_mode is null or p_mode not in('all','approvals') then raise exception 'Choose a valid alert mode';end if;
 insert into telegram_private.preferences(user_id,mode) values(a,p_mode) on conflict(user_id) do update set mode=excluded.mode;
 update telegram_private.jobs j set state='cancelled' where user_id=a and kind<>'test' and state in('pending','sending')
 and ((p_mode='approvals' and category not in('oncall','approval_digest','guest_manager_request')) or (p_mode='all' and category='approval_digest'));
 return public.telegram_preferences();
end $$;
revoke all on function public.telegram_alert_mode(text) from public,anon;
grant execute on function public.telegram_alert_mode(text) to authenticated;

create or replace function telegram_private.queue_notification() returns trigger language plpgsql security definer set search_path='' as $$
declare c text:='general';path text:=coalesce(new.link,'/notifications');t text:=upper(coalesce(new.type,''));s text:=lower(coalesce(new.title,''));eid uuid; nid uuid;key text;recipient uuid;task public.ops_assignments;oncall public.manpower_requests;
begin
 if coalesce(new.dedupe_key,'') like 'guest-manager%' then return new;end if;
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


revoke all on all functions in schema telegram_private from public,anon,authenticated;
notify pgrst,'reload schema';

create or replace function public.guest_pulse_queue_weekly_email() returns void
language plpgsql security definer set search_path='' as $$
declare local_now timestamp:=now() at time zone 'Asia/Manila';
 finish date:=date_trunc('week',local_now)::date; report text;
begin
 if local_now < finish + time '08:00' then return; end if;
 with reviews as materialized (
  select r.*,t.form from guest_pulse.reviews r join guest_pulse.tables t using(token)
  where r.created_at >= (finish-7)::timestamp at time zone 'Asia/Manila'
    and r.created_at < finish::timestamp at time zone 'Asia/Manila'
 ), counts as (
  select f.id,b.name,f.title,count(r.id) n,count(r.id) filter(where r.manager) followups
  from guest_pulse.forms f join public.business_units b on b.id=f.unit
  left join reviews r on r.form=f.id
  group by f.id,b.name
  having count(r.id)>0 or (f.active and f.active_since <= (finish-7)::timestamp at time zone 'Asia/Manila')
 ), answers as materialized (
  select r.form,a from reviews r cross join lateral jsonb_array_elements(r.answers) a
 ), ratings as (
  select form,a->>'label' label,round(avg((a->>'value')::numeric),2) score,count(*) n
  from answers where a->>'type'='rating' and a->>'value' in('1','2','3','4','5') group by form,a->>'label'
 ), choices as (
  select form,a->>'label' label,a->>'value' value,count(*) n from answers
  where a->>'type'='choice' and nullif(a->>'value','') is not null group by form,a->>'label',a->>'value'
 ), tags as (
  select form,a->>'label' label,t.value,count(*) n from answers
  cross join lateral jsonb_array_elements_text(case when jsonb_typeof(a->'tags')='array' then a->'tags' else '[]'::jsonb end) t
  group by form,a->>'label',t.value
 )
 select string_agg(c.name||' · '||c.title||E'\n'||c.n||' responses · '||c.followups||' manager requests'||
  case when c.n=0 then E'\nNo feedback received. Check QR placement and whether guests are being invited.' else
   coalesce((select E'\nRatings (out of 5):\n'||string_agg(label||': '||score||' ('||n||' ratings)',E'\n' order by label) from ratings where form=c.id),'')||
   coalesce((select E'\nGuest choices:\n'||string_agg(label||' — '||value||': '||n,E'\n' order by label,value) from choices where form=c.id),'')||
   coalesce((select E'\nSelected feedback themes:\n'||string_agg(label||' — '||value||': '||n,E'\n' order by n desc,label,value) from tags where form=c.id),'')||
   coalesce((select E'\nManager request follow-up:\nAwaiting acknowledgment: '||count(*) filter(where q.status='New')||
    E'\nIn progress: '||count(*) filter(where q.status in('Acknowledged','In progress'))||
    E'\nResolved: '||count(*) filter(where q.status='Resolved')||
    E'\nClosed without resolution: '||count(*) filter(where q.status like 'Closed%')
    from guest_pulse.manager_requests q join reviews r on r.id=q.review_id where r.form=c.id having count(*)>0),'') end,
  E'\n\n' order by c.name,c.title) into report from counts c;
 if report is null then return; end if;
 insert into operations_private.checklist_mail(event_key,recipient,subject,message)
 select 'guest-pulse-week:'||finish,h.id,'Guest Pulse · Weekly feedback report · '||(finish-7)||' to '||(finish-1),
  'Reporting period: '||(finish-7)||' to '||(finish-1)||E' (Philippine time)\nBased on feedback submitted during the reporting week.\n\n'||report||
  E'\n\nManager requests count requests made during visits; it does not indicate whether follow-up is still outstanding. Guest comments and contact details remain in HRIS.'
 from public.hris_users h where lower(h.status::text)='active' and h.email like '%@%'
  and operations_private.role_unit(h.id,null,array['Board of Director'])
 on conflict(event_key,recipient) do nothing;
end $$;

revoke all on all functions in schema guest_pulse from public,anon,authenticated;
revoke all on all functions in schema telegram_private from public,anon,authenticated;
notify pgrst,'reload schema';
