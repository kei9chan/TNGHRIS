-- Personal alert selection survives disconnect/reconnect. Defaults stay unchanged.
create table telegram_private.preferences(
 user_id uuid primary key references public.hris_users(id) on delete cascade,
 mode text not null default 'all' check(mode in('all','approvals'))
);
alter table telegram_private.preferences enable row level security;
revoke all on telegram_private.preferences from public,anon,authenticated;
create function telegram_private.alert_mode(p_user uuid) returns text language sql stable security definer set search_path='' as $$
 select coalesce((select mode from telegram_private.preferences where user_id=p_user),'all')
$$;
create function telegram_private.approval_summary(p_user uuid) returns jsonb language sql security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(request_type,n),'{}') from
 (select request_type,count(*) n from telegram_private.approvals(p_user) group by request_type) x
$$;
create function telegram_private.oncall_pending(p_user uuid,p_request uuid) returns boolean language sql security definer set search_path='' as $$
 select exists(select 1 from public.manpower_requests r where r.id=p_request and r.status='Pending'
 and r.requester_id<>p_user and coalesce(r.clarification_status,'none')<>'requested'
 and exists(select 1 from telegram_private.approvals(p_user) a where a.request_type='manpower' and a.request_id=r.id))
$$;
create function telegram_private.oncall_payload(p_request uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('unit',left(business_unit_name,100),'start',coalesce(start_date,date_needed),'end',coalesce(end_date,start_date,date_needed),'reference',upper(left(id::text,8)))
 from public.manpower_requests where id=p_request
$$;

create or replace function telegram_private.enqueue(p_user uuid,p_category text,p_key text,p_entity uuid default null,p_path text default '/notifications',p_payload jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
begin
 if telegram_private.alert_mode(p_user)='approvals' then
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

alter function telegram_private.deliverable(telegram_private.jobs) rename to deliverable_before_personal_mode;
create function telegram_private.deliverable(j telegram_private.jobs) returns boolean language plpgsql security definer set search_path='' as $$
declare mode text:=telegram_private.alert_mode(j.user_id);begin
 if j.kind='test' then return true;end if;
 if mode='approvals' and j.category not in('approval_digest','oncall') then return false;end if;
 if j.category='oncall' then return telegram_private.oncall_pending(j.user_id,j.entity_id);end if;
 if j.category='approval_digest' then return mode='approvals'
  and exists(select 1 from telegram_private.accounts a where a.user_id=j.user_id and a.daily_summary)
  and j.event_key='digest:'||(now() at time zone 'Asia/Manila')::date;end if;
 return telegram_private.deliverable_before_personal_mode(j);
end $$;

create or replace function public.telegram_preferences(p_daily_summary boolean default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a uuid:=telegram_private.actor();value boolean;begin
 if p_daily_summary is not null then update telegram_private.accounts set daily_summary=p_daily_summary where user_id=a;end if;
 select daily_summary into value from telegram_private.accounts where user_id=a;
 return jsonb_build_object('daily_summary',coalesce(value,true),'summary_time','08:00','timezone','Asia/Manila','mode',telegram_private.alert_mode(a));
end $$;
create function public.telegram_alert_mode(p_mode text) returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=telegram_private.actor();begin
 if p_mode is null or p_mode not in('all','approvals') then raise exception 'Choose a valid alert mode';end if;
 insert into telegram_private.preferences(user_id,mode) values(a,p_mode) on conflict(user_id) do update set mode=excluded.mode;
 update telegram_private.jobs j set state='cancelled' where user_id=a and kind<>'test' and state in('pending','sending')
 and ((p_mode='approvals' and category not in('oncall','approval_digest')) or (p_mode='all' and category='approval_digest'));
 return public.telegram_preferences();
end $$;
revoke all on function public.telegram_alert_mode(text) from public,anon;
grant execute on function public.telegram_alert_mode(text) to authenticated;

create or replace function telegram_private.queue_notification() returns trigger language plpgsql security definer set search_path='' as $$
declare c text:='general';path text:=coalesce(new.link,'/notifications');t text:=upper(coalesce(new.type,''));s text:=lower(coalesce(new.title,''));eid uuid; nid uuid;key text;recipient uuid;task public.ops_assignments;oncall public.manpower_requests;
begin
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
 order by case when q.kind='test' then 0 when q.category='oncall' then 1 else 2 end,q.created_at limit 50 for update of q skip locked loop
 if not telegram_private.deliverable(j) then update telegram_private.jobs set state='cancelled' where id=j.id;continue;end if;
 out_payload:=j.payload;
 if j.category='digest' then
  out_payload:=telegram_private.summary(j.user_id);
  if not exists(select 1 from jsonb_each_text(out_payload) v where v.value::int>0) then update telegram_private.jobs set state='cancelled' where id=j.id;continue;end if;
 elsif j.category='approval_digest' then
  out_payload:=telegram_private.approval_summary(j.user_id);
  if out_payload='{}'::jsonb then update telegram_private.jobs set state='cancelled' where id=j.id;continue;end if;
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
