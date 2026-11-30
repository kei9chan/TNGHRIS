-- Opt-in group reporting. No ambient group messages or employee discipline are inferred.
create schema stock86;
revoke all on schema stock86 from public,anon,authenticated;
create table stock86.groups(
 chat_id bigint primary key check(chat_id<0),title text not null,unit_id uuid references public.business_units(id),
 venue text not null default 'Balay Balay Restaurant',enabled boolean not null default false,
 configured_by uuid references public.hris_users(id),enabled_at timestamptz,next_send_at timestamptz not null default now()
);
create unique index stock86_one_active_group on stock86.groups(unit_id,venue) where enabled;
create table stock86.reports(
 id uuid primary key default gen_random_uuid(),chat_id bigint not null references stock86.groups(chat_id) on update cascade,
 work_date date not null,slot text not null check(slot in('AM','PM')),due_at timestamptz not null,
 submitted_at timestamptz not null,received_at timestamptz not null default now(),reporter_id uuid not null references public.hris_users(id),
 message_id bigint not null,has_86 boolean not null,unique(chat_id,work_date,slot),unique(chat_id,message_id)
);
create table stock86.items(
 id bigint generated always as identity primary key,report_id uuid not null references stock86.reports(id),
 name text not null,reason text not null,eta timestamptz not null,initial_eta timestamptz not null,available_at timestamptz,
 resolution text,updated_by uuid references public.hris_users(id),updated_at timestamptz not null default now()
);
create index stock86_item_report on stock86.items(report_id);
create index stock86_open_items on stock86.items(eta) where available_at is null;
create table stock86.events(id bigint generated always as identity primary key,chat_id bigint not null references stock86.groups(chat_id) on update cascade,
 actor uuid references public.hris_users(id),action text not null,details jsonb not null default '{}',created_at timestamptz not null default now());
create table stock86.inbound(update_id bigint primary key,chat_id bigint not null references stock86.groups(chat_id) on update cascade,created_at timestamptz not null default now());
create table stock86.cases(id uuid primary key default gen_random_uuid(),chat_id bigint not null references stock86.groups(chat_id) on update cascade,
 incident_id uuid not null references public.incident_reports(id),report_ids uuid[] not null,created_at timestamptz not null default now());
create table stock86.jobs(id uuid primary key default gen_random_uuid(),chat_id bigint not null references stock86.groups(chat_id) on update cascade,
 event_key text not null,category text not null,payload jsonb not null default '{}',state text not null default 'pending',
 attempts integer not null default 0,next_at timestamptz not null default now(),lease uuid,lease_until timestamptz,
 created_at timestamptz not null default now(),sent_at timestamptz,unique(chat_id,event_key));
create index stock86_pending_jobs on stock86.jobs(next_at) where state in('pending','sending');
alter table stock86.groups enable row level security;
alter table stock86.reports enable row level security;
alter table stock86.items enable row level security;
alter table stock86.events enable row level security;
alter table stock86.inbound enable row level security;
alter table stock86.cases enable row level security;
alter table stock86.jobs enable row level security;
revoke all on all tables in schema stock86 from public,anon,authenticated;
revoke all on all sequences in schema stock86 from public,anon,authenticated;

create function stock86.can_manage(p_actor uuid,p_unit uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.hris_users h where h.id=p_actor and lower(h.status)='active')
 and operations_private.role_unit(p_actor,p_unit,array['Admin','Board of Director','GeneralManager','Operations Director','Business Unit Manager'])
$$;
create function stock86.can_read(p_actor uuid,p_unit uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.hris_users h where h.id=p_actor and lower(h.status)='active') and
 (stock86.can_manage(p_actor,p_unit) or operations_private.role_unit(p_actor,p_unit,array['HR Manager','HR Staff']))
$$;
create function stock86.queue(p_chat bigint,p_key text,p_category text,p_payload jsonb default '{}') returns void language sql security definer set search_path='' as $$
 insert into stock86.jobs(chat_id,event_key,category,payload) values(p_chat,p_key,p_category,p_payload) on conflict(chat_id,event_key) do nothing
$$;
create function stock86.notice(p_chat bigint,p_key text,p_title text,p_message text) returns void language sql security definer set search_path='' as $$
 insert into public.notifications(user_id,type,title,message,link,dedupe_key)
 select h.id::text,'STOCK86_OPERATIONS',p_title,p_message,'/operations?view=86+Reports',
 'stock86:'||p_chat||':'||p_key||':'||h.id from stock86.groups g join public.hris_users h on lower(h.status)='active'
 and operations_private.role_unit(h.id,g.unit_id,array['Business Unit Manager']) where g.chat_id=p_chat on conflict do nothing
$$;

create function stock86.open_items(p_chat bigint) returns setof stock86.items language sql stable security definer set search_path='' as $$
 select distinct on(lower(trim(i.name))) i.* from stock86.items i join stock86.reports r on r.id=i.report_id
 where r.chat_id=p_chat and i.available_at is null order by lower(trim(i.name)),i.id
$$;

create function stock86.escalate(p_chat bigint) returns void language plpgsql security definer set search_path='' as $$
declare g stock86.groups; ids uuid[]; evidence text; ir uuid; handler uuid; handler_name text;bu text;begin
 select * into g from stock86.groups where chat_id=p_chat and enabled for update;if not found then return;end if;
 select array_agg(id order by due_at),string_agg(format('%s %s: %s (Telegram message %s)',work_date,slot,
 (select string_agg(i.name||' — reason: '||i.reason||'; ETA (Manila): '||(i.initial_eta at time zone 'Asia/Manila'),'; ' order by i.id) from stock86.items i where i.report_id=r.id),message_id),E'\n' order by due_at)
 into ids,evidence from stock86.reports r where r.chat_id=p_chat and r.has_86 and r.work_date between (now() at time zone 'Asia/Manila')::date-13 and (now() at time zone 'Asia/Manila')::date;
 if coalesce(cardinality(ids),0)<5 or exists(select 1 from stock86.cases where chat_id=p_chat and created_at>now()-interval '14 days') then return;end if;
 select h.id,h.full_name into handler,handler_name from public.hris_users h where lower(h.status)='active'
 and operations_private.role_unit(h.id,g.unit_id,array['HR Manager']) order by h.id limit 1;
 select name into bu from public.business_units where id=g.unit_id;
 insert into public.incident_reports(category,description,location,date_time,reported_by,involved_employee_ids,involved_employee_names,
 status,pipeline_stage,business_unit_id,business_unit_name,assigned_to_id,assigned_to_name)
 values('Operations review',g.venue||E' — repeated 86 reports\nSystem-generated review from authorized Telegram group monitoring. Five or more separate AM/PM reporting periods contain unavailable items within a rolling 14-calendar-day window. Duplicate messages do not count. Missing reports are tracked separately.\nGroup: '||g.title||E'\nReport tracker: https://hris.thenextperience.com/operations?view=86+Reports&unit='||g.unit_id||E'\n\n'||evidence||
 E'\n\nNTE preparation requested: HR must verify the records, causes and responsible employee(s), then prepare an employee-specific NTE through the existing approval workflow. This threshold is not a finding of misconduct, and no NTE has been issued automatically.',
 g.venue,now(),g.configured_by,'{}','{}','Submitted','ir-review',g.unit_id,bu,handler,handler_name) returning id into ir;
 insert into stock86.cases(chat_id,incident_id,report_ids) values(p_chat,ir,ids);
 insert into stock86.events(chat_id,action,details) values(p_chat,'Incident review created',jsonb_build_object('incident_id',ir,'report_ids',ids,'nte_stage','HR review and recipient confirmation required'));
 perform stock86.notice(p_chat,'case:'||ir,'Repeated 86 reports require review','Balay Balay reached five reporting periods with unavailable items in 14 days. HR has an incident review for verification and NTE preparation.');
end $$;

create function stock86.command(p jsonb,p_actor uuid) returns text language plpgsql security definer set search_path='' as $$
<<cmd_ctx>>
declare chat bigint:=(p->>'chat_id')::bigint;g stock86.groups;u uuid;cmd text:=p->>'command';at_time timestamptz:=(p->>'sent_at')::timestamptz;
 local_at timestamp:=at_time at time zone 'Asia/Manila';d date;slot text:=p->>'slot';due timestamptz;r uuid;item jsonb;eta timestamptz;i stock86.items;refs text;begin
 select * into g from stock86.groups where chat_id=chat for update;
 if cmd='help' then return E'Balay Balay 86 reporting\nReports: 8 AM and 6 PM; 30-minute grace (Philippine time). Send even when everything is available.\n/report86@TNGHRIS_BOT AM CLEAR\nOr:\n/report86@TNGHRIS_BOT AM\nItem | Reason | YYYY-MM-DD HH:MM\n\nUpdate ETA: /eta86@TNGHRIS_BOT item-ID | YYYY-MM-DD HH:MM | Reason\nAvailable: /available86@TNGHRIS_BOT item-ID | Resolution\n/status86@TNGHRIS_BOT\nConnect your personal Telegram in HRIS before reporting. A responsible manager or BOD can activate this group with /setup86@TNGHRIS_BOT balay';end if;
 if p_actor is null then raise exception 'Connect your personal Telegram account in HRIS before using reporting commands.' using errcode='22023';end if;
 if cmd='setup' then
  if lower(coalesce(p->>'venue','')) not in('balay','balay balay','balay balay restaurant') then raise exception 'Use /setup86@TNGHRIS_BOT balay for Balay Balay Restaurant.' using errcode='22023';end if;
  select id into u from public.business_units where lower(name)='inflatable island beach club';
  if u is null or not stock86.can_manage(p_actor,u) then raise exception 'Only the responsible BU manager or authorized BOD/operations administrator can activate this monitor.' using errcode='22023';end if;
  if exists(select 1 from stock86.groups where unit_id=u and venue='Balay Balay Restaurant' and enabled and chat_id<>chat) then raise exception 'Balay Balay monitoring is active in another group. Pause it there before moving it.' using errcode='22023';end if;
  update stock86.groups set unit_id=u,enabled=true,configured_by=p_actor,enabled_at=case when enabled then enabled_at else now() end where chat_id=chat;
  insert into stock86.events(chat_id,actor,action) values(chat,p_actor,'Monitoring activated');
  return E'Balay Balay 86 monitoring is active in this group.\nReports: 8 AM / 6 PM; accepted on time from 7:30–8:30 AM / 5:30–6:30 PM, Philippine time. Report CLEAR when all items are available. Include a reason and ETA for every 86 item.\nFive separate AM/PM reports with an 86 in 14 days trigger HR incident review and NTE preparation through the existing approval workflow.\nUse /help86@TNGHRIS_BOT for the reporting format.';
 end if;
 if not g.enabled then raise exception 'This group is not active. An authorized manager or BOD must send /setup86@TNGHRIS_BOT balay.' using errcode='22023';end if;
 if not (operations_private.member(p_actor,g.unit_id) or stock86.can_manage(p_actor,g.unit_id)) then raise exception 'Your HRIS account is not assigned to this business unit.' using errcode='22023';end if;
 if cmd='pause' then
  if not stock86.can_manage(p_actor,g.unit_id) then raise exception 'Only an authorized manager can pause monitoring.' using errcode='22023';end if;
  update stock86.groups set enabled=false where chat_id=chat;
  update stock86.jobs set state='cancelled' where chat_id=chat and state in('pending','sending');
  insert into stock86.events(chat_id,actor,action) values(chat,p_actor,'Monitoring paused');return 'Balay Balay group monitoring is paused. Existing reports remain in HRIS.';
 elsif cmd='report' then
  if at_time>now()+interval '1 minute' or at_time<now()-interval '24 hours' then raise exception 'Send a new report for the current reporting period.' using errcode='22023';end if;
  if slot is null or slot not in('AM','PM') or (slot='AM' and (local_at::time<time '07:30' or local_at::time>=time '17:30'))
   or (slot='PM' and local_at::time>=time '07:30' and local_at::time<time '17:30') then raise exception 'Use AM from 7:30 AM to 5:29 PM, or PM from 5:30 PM to 7:29 AM. Late reports are recorded as late.' using errcode='22023';end if;
  d:=local_at::date-case when slot='PM' and local_at::time<time '07:30' then 1 else 0 end;
  due:=(d+case when slot='AM' then time '08:00' else time '18:00' end) at time zone 'Asia/Manila';
  if exists(select 1 from stock86.reports where chat_id=chat and work_date=d and reports.slot=cmd_ctx.slot) then raise exception 'This period already has a report. Use /eta86 or /available86 with its item IDs; duplicate reports do not add to the count.' using errcode='22023';end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items')>20 then raise exception 'Use CLEAR or list up to 20 items with a reason and ETA.' using errcode='22023';end if;
  insert into stock86.reports(chat_id,work_date,slot,due_at,submitted_at,reporter_id,message_id,has_86)
   values(chat,d,slot,due,at_time,p_actor,(p->>'message_id')::bigint,jsonb_array_length(p->'items')>0) returning id into r;
  for item in select * from jsonb_array_elements(p->'items') loop
   if length(trim(coalesce(item->>'name','')))<2 or length(item->>'name')>100 or length(trim(coalesce(item->>'reason','')))<3 or length(item->>'reason')>500 then raise exception 'Each item needs a name (2–100 characters) and a reason (3–500 characters).' using errcode='22023';end if;
   eta:=(item->>'eta')::timestamptz;
   if eta is null or eta<=at_time or eta>at_time+interval '14 days' then raise exception 'Each ETA must be a future Philippine date/time within 14 days.' using errcode='22023';end if;
   insert into stock86.events(chat_id,actor,action,details)
    select chat,p_actor,'ETA refreshed by new report',jsonb_build_object('previous',jsonb_agg(jsonb_build_object('id',x.id,'eta',x.eta)),'eta',cmd_ctx.eta,'report_id',r)
    from stock86.items x join stock86.reports rr on rr.id=x.report_id where rr.chat_id=chat and x.available_at is null and lower(trim(x.name))=lower(trim(item->>'name')) having count(*)>0;
   update stock86.items x set eta=cmd_ctx.eta,updated_by=p_actor,updated_at=now() from stock86.reports rr
    where rr.id=x.report_id and rr.chat_id=chat and x.available_at is null and lower(trim(x.name))=lower(trim(item->>'name'));
   insert into stock86.items(report_id,name,reason,eta,initial_eta,updated_by) values(r,trim(item->>'name'),trim(item->>'reason'),eta,eta,p_actor);
  end loop;
  insert into stock86.events(chat_id,actor,action,details) values(chat,p_actor,'Report submitted',jsonb_build_object('report_id',r,'message_id',p->'message_id','items',p->'items'));
  select string_agg('#'||x.id||' '||x.name||' — ETA '||to_char(x.eta at time zone 'Asia/Manila','Mon DD HH24:MI'),E'\n' order by x.id) into refs from stock86.items x where x.report_id=r;
  if jsonb_array_length(p->'items')=0 then
   update stock86.items x set available_at=at_time,resolution='All items confirmed available in '||d||' '||cmd_ctx.slot||' CLEAR report',updated_by=p_actor,updated_at=now()
   from stock86.reports rr where rr.id=x.report_id and rr.chat_id=chat and rr.submitted_at<=at_time and x.updated_at<=at_time and x.available_at is null;
   insert into stock86.events(chat_id,actor,action,details) values(chat,p_actor,'All items availability confirmed',jsonb_build_object('report_id',r,'submitted_at',at_time));
  end if;
  perform stock86.escalate(chat);
  return format('Recorded %s %s report — %s.%s',d,slot,case when at_time<=due+interval '30 minutes' then 'on time' else 'late (after the 30-minute grace period)' end,
   case when refs is null then E'\nAll items confirmed available for this reporting period. Earlier open items have been closed unless updated after this report was sent.' else E'\n'||refs||E'\nThe bot will follow up at the ETA. Confirm restocking with /available86.' end);
 elsif cmd in('eta','available') then
  select x.* into i from stock86.items x join stock86.reports rr on rr.id=x.report_id where x.id=(p->>'item_id')::bigint and rr.chat_id=chat for update of x;
  if not found or i.available_at is not null then raise exception 'That open item was not found in this group. Use /status86 to see open item IDs.' using errcode='22023';end if;
  if length(trim(coalesce(p->>'reason','')))<3 or length(p->>'reason')>500 then raise exception 'Add a reason or resolution (3–500 characters).' using errcode='22023';end if;
  if cmd='eta' then
   eta:=(p->>'eta')::timestamptz;if eta is null or eta<=now() or eta>now()+interval '14 days' then raise exception 'Enter a future ETA within 14 days.' using errcode='22023';end if;
   update stock86.items x set eta=cmd_ctx.eta,updated_by=p_actor,updated_at=now() from stock86.reports rr where rr.id=x.report_id and rr.chat_id=chat and x.available_at is null and lower(trim(x.name))=lower(trim(i.name));
  else update stock86.items x set available_at=now(),resolution=trim(p->>'reason'),updated_by=p_actor,updated_at=now() from stock86.reports rr where rr.id=x.report_id and rr.chat_id=chat and x.available_at is null and lower(trim(x.name))=lower(trim(i.name));end if;
  insert into stock86.events(chat_id,actor,action,details) values(chat,p_actor,case when cmd='eta' then 'ETA updated' else 'Availability confirmed' end,jsonb_build_object('item_id',i.id,'previous_eta',i.eta,'eta',eta,'reason',p->>'reason'));
  return '#'||i.id||' '||i.name||case when cmd='eta' then ' — ETA updated to '||to_char(eta at time zone 'Asia/Manila','Mon DD HH24:MI')||' Philippine time.' else ' — confirmed available. Follow-ups stopped.' end;
 elsif cmd='status' then
  select string_agg(line,E'\n') into refs from(select '#'||x.id||' '||x.name||' — ETA '||to_char(x.eta at time zone 'Asia/Manila','Mon DD HH24:MI')||case when x.eta<now() then ' · OVERDUE' else '' end line from stock86.open_items(chat) x order by x.eta,x.id limit 15) z;
  return 'Balay Balay open 86 items (Philippine time):'||E'\n'||coalesce(refs,'No open items recorded.')||E'\nOpen HRIS for all records. Reports are still required at 8 AM and 6 PM.';
 end if;
 raise exception 'Use /help86@TNGHRIS_BOT for reporting commands.' using errcode='22023';
end $$;

create function stock86.ingest(p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare chat bigint:=(p->>'chat_id')::bigint;actor uuid;reply text;begin
 if chat>=0 or (p->>'sender_id')::bigint<=0 or (p->>'update_id')::bigint<0 then return '{"ok":false}';end if;
 insert into stock86.groups(chat_id,title) values(chat,left(coalesce(p->>'chat_title','Operations group'),150)) on conflict(chat_id) do update set title=excluded.title;
 perform 1 from stock86.groups where chat_id=chat for update;
 insert into stock86.inbound(update_id,chat_id) values((p->>'update_id')::bigint,chat) on conflict do nothing;
 if not found then return '{"ok":true,"duplicate":true}';end if;
 if (select count(*) from stock86.inbound where chat_id=chat and created_at>now()-interval '1 minute')>15 then return '{"ok":true,"rate_limited":true}';end if;
 select a.user_id into actor from telegram_private.accounts a join public.hris_users h on h.id=a.user_id and lower(h.status)='active' where a.chat_id=(p->>'sender_id')::bigint;
 begin
  if p->>'error' is not null then reply:=left(p->>'error',1000);else reply:=stock86.command(p,actor);end if;
 exception when invalid_parameter_value or invalid_datetime_format or datetime_field_overflow or invalid_text_representation then reply:=sqlerrm;
 end;
 perform stock86.queue(chat,'reply:'||(p->>'update_id'),'reply',jsonb_build_object('text',left(reply,3500)));
 return jsonb_build_object('ok',true);
end $$;

create function stock86.tick() returns void language plpgsql security definer set search_path='' as $$
<<tick_ctx>>
declare g stock86.groups;d date;slot text;due timestamptz;local_now timestamp:=now() at time zone 'Asia/Manila';begin
 if not pg_try_advisory_xact_lock(913728442) then return;end if;
 for g in select * from stock86.groups where enabled loop
  for d in select local_now::date-v from generate_series(0,1) v loop
   foreach slot in array array['AM','PM'] loop
    due:=(d+case when slot='AM' then time '08:00' else time '18:00' end) at time zone 'Asia/Manila';
    if due<g.enabled_at or now()<due or now()>due+(case when slot='AM' then interval '9 hours 30 minutes' else interval '13 hours 30 minutes' end) then continue;end if;
    if not exists(select 1 from stock86.reports r where r.chat_id=g.chat_id and r.work_date=d and r.slot=tick_ctx.slot) then
     if now()<=due+interval '30 minutes' then
      perform stock86.queue(g.chat_id,'prompt:'||d||':'||slot,'prompt',jsonb_build_object('date',d,'slot',slot,'due',due));
     else
      perform stock86.queue(g.chat_id,'missing:'||d||':'||slot,'missing',jsonb_build_object('date',d,'slot',slot,'due',due));
      perform stock86.notice(g.chat_id,'missing:'||d||':'||slot,'Balay Balay 86 report is missing',slot||' report for '||d||' was not received within the 30-minute grace period. Please follow up; this is not counted as a stock-out.');
     end if;
    end if;
   end loop;
  end loop;
  if exists(select 1 from stock86.items i join stock86.reports r on r.id=i.report_id where r.chat_id=g.chat_id and i.available_at is null and i.eta<=now()) then
   perform stock86.queue(g.chat_id,'eta:'||to_char(local_now,'YYYY-MM-DD-HH24'),'eta');
  end if;
  perform stock86.escalate(g.chat_id);
 end loop;
end $$;
create function stock86.delivery(j stock86.jobs) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare g stock86.groups;due timestamptz;text_value text;n integer;begin
 select * into g from stock86.groups where chat_id=j.chat_id;
 if j.created_at<now()-interval '24 hours' then return null;end if;
 if j.category='reply' then return j.payload;end if;
 if not g.enabled then return null;end if;
 if j.category in('prompt','missing') then
  due:=(j.payload->>'due')::timestamptz;
  if exists(select 1 from stock86.reports r where r.chat_id=j.chat_id and r.work_date=(j.payload->>'date')::date and r.slot=j.payload->>'slot')
   or now()>due+(case when j.payload->>'slot'='AM' then interval '9 hours 30 minutes' else interval '13 hours 30 minutes' end) then return null;end if;
  if j.category='prompt' and now()>due+interval '30 minutes' then return null;end if;
  text_value:=case when j.category='prompt' then '🟠 Balay Balay 86 report is due.' else '🔴 Balay Balay 86 report is missing after the 30-minute grace period. The BU manager has been notified in HRIS.' end||
   E'\nPeriod: '||(j.payload->>'date')||' '||(j.payload->>'slot')||E'\nDeadline with grace: '||to_char((due+interval '30 minutes') at time zone 'Asia/Manila','HH24:MI')||E' Philippine time.\nSend /report86@TNGHRIS_BOT '||(j.payload->>'slot')||' CLEAR if everything is available, or list each item | reason | ETA (YYYY-MM-DD HH:MM).';
 elsif j.category='eta' then
  if j.event_key<>'eta:'||to_char(now() at time zone 'Asia/Manila','YYYY-MM-DD-HH24') then return null;end if;
  select count(*) into n from stock86.open_items(j.chat_id) i where i.eta<=now();
  if n=0 then return null;end if;
  select string_agg(line,E'\n') into text_value from(select '#'||i.id||' '||i.name||' — expected '||to_char(i.eta at time zone 'Asia/Manila','Mon DD HH24:MI') line from stock86.open_items(j.chat_id) i where i.eta<=now() order by i.eta,i.id limit 10) q;
  text_value:='🟠 Balay Balay availability follow-up'||E'\n'||text_value||case when n>10 then E'\n+'||(n-10)||' more in HRIS.' else '' end||E'\nIs it available now? Send /available86@TNGHRIS_BOT item-ID | resolution, or /eta86@TNGHRIS_BOT item-ID | YYYY-MM-DD HH:MM | reason for delay. Times are Philippine time.';
 end if;
 if text_value is null then return null;end if;
 return jsonb_build_object('text',left(text_value,3500));
end $$;

-- Scoped management view; no raw group history or unrecognized chat is stored.
create function public.stock86_workspace(p_unit uuid default null) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=telegram_private.actor();begin
 return jsonb_build_object('groups',coalesce((select jsonb_agg(jsonb_build_object('chat_id',g.chat_id::text,'title',g.title,'venue',g.venue,'enabled',g.enabled,'can_manage',stock86.can_manage(actor,g.unit_id),
 'reports_14d',(select count(*) from stock86.reports r where r.chat_id=g.chat_id and r.has_86 and r.work_date>=(now() at time zone 'Asia/Manila')::date-13),
 'reports',coalesce((select jsonb_agg(to_jsonb(x) order by x.due_at desc) from(select r.id,r.work_date,r.slot,r.due_at,r.submitted_at,r.has_86,r.submitted_at<=r.due_at+interval '30 minutes' as on_time,h.full_name as reporter,
 coalesce((select jsonb_agg(jsonb_build_object('id',i.id::text,'name',i.name,'reason',i.reason,'eta',i.eta,'available_at',i.available_at,'resolution',i.resolution) order by i.id) from stock86.items i where i.report_id=r.id),'[]') as items
 from stock86.reports r join public.hris_users h on h.id=r.reporter_id where r.chat_id=g.chat_id order by r.due_at desc limit 28) x),'[]'),
 'open_items',coalesce((select jsonb_agg(jsonb_build_object('id',i.id::text,'name',i.name,'reason',i.reason,'eta',i.eta) order by i.eta) from stock86.open_items(g.chat_id) i),'[]'),
 'periods',coalesce((select jsonb_agg(jsonb_build_object('date',z.d,'slot',z.slot,'due',z.due,
 'status',case when r.id is not null then case when r.submitted_at<=z.due+interval '30 minutes' then 'On time' else 'Late' end
 when now()>z.due+interval '30 minutes' then 'Missing' when now()>=z.due then 'Due now' else 'Upcoming' end) order by z.due desc)
 from (select ((now() at time zone 'Asia/Manila')::date-v) as d,slots.slot,
 (((now() at time zone 'Asia/Manila')::date-v)+case when slots.slot='AM' then time '08:00' else time '18:00' end) at time zone 'Asia/Manila' as due
 from generate_series(0,13) v cross join (values('AM'),('PM')) slots(slot)) z
 left join stock86.reports r on r.chat_id=g.chat_id and r.work_date=z.d and r.slot=z.slot where z.due>=g.enabled_at),'[]'),
 'incident_reviews',(select count(*) from stock86.cases c where c.chat_id=g.chat_id))) from stock86.groups g where g.unit_id is not null and (p_unit is null or g.unit_id=p_unit) and stock86.can_read(actor,g.unit_id)),'[]'));
end $$;
create function public.stock86_set_enabled(p_chat text,p_enabled boolean) returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=telegram_private.actor();g stock86.groups;begin
 if p_enabled is null then raise exception 'Choose active or paused';end if;
 select * into g from stock86.groups where chat_id=p_chat::bigint for update;
 if not found or g.unit_id is null or not stock86.can_manage(actor,g.unit_id) then raise exception 'Authorized business-unit manager access required' using errcode='42501';end if;
 update stock86.groups set enabled=p_enabled,enabled_at=case when p_enabled and not g.enabled then now() else enabled_at end where chat_id=g.chat_id;
 if not p_enabled then update stock86.jobs set state='cancelled' where chat_id=g.chat_id and state in('pending','sending');end if;
 insert into stock86.events(chat_id,actor,action) values(g.chat_id,actor,case when p_enabled then 'Monitoring resumed in HRIS' else 'Monitoring paused in HRIS' end);
end $$;
revoke all on function public.stock86_set_enabled(text,boolean) from public,anon;
grant execute on function public.stock86_set_enabled(text,boolean) to authenticated;
revoke all on function public.stock86_workspace(uuid) from public,anon;
grant execute on function public.stock86_workspace(uuid) to authenticated;


create or replace function public.telegram_worker(p_timestamp bigint,p_nonce uuid,p_action text,p_payload text,p_signature text) returns jsonb language plpgsql security definer set search_path='' as $$
declare secret text; expected text; args jsonb; a uuid; item jsonb; result jsonb:='[]'; j telegram_private.jobs; lease_id uuid; gate telegram_private.delivery_gate; retry_seconds integer; out_payload jsonb;gj stock86.jobs;gp jsonb;begin
 select decrypted_secret into secret from vault.decrypted_secrets where name='tng_phone_push_signing';
 if p_timestamp is null or p_nonce is null or p_action is null or p_payload is null or secret is null or abs(extract(epoch from clock_timestamp())-p_timestamp)>120 or length(p_payload)>65536 then raise exception 'Unauthorized' using errcode='42501';end if;
 expected:=encode(extensions.hmac(convert_to(p_timestamp::text||E'\n'||p_nonce::text||E'\ntelegram:'||p_action||E'\n'||p_payload,'UTF8'),convert_to(secret,'UTF8'),'sha256'),'hex');
 if p_signature is null or p_signature<>expected then raise exception 'Unauthorized' using errcode='42501';end if;
 insert into telegram_private.nonces(nonce) values(p_nonce) on conflict do nothing;
 if not found then raise exception 'Already processed' using errcode='42501';end if;
 args:=p_payload::jsonb;
 if p_action='group_event' then return stock86.ingest(args);
 elsif p_action='group_migrate' then
  if (args->>'old_chat')::bigint<0 and (args->>'new_chat')::bigint<0 and not exists(select 1 from stock86.groups where chat_id=(args->>'new_chat')::bigint) then
   update stock86.groups set chat_id=(args->>'new_chat')::bigint where chat_id=(args->>'old_chat')::bigint;
  end if;return '{"ok":true}'::jsonb;
 elsif p_action='connect' then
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
 if args->>'job_id' is not null then return '[]'::jsonb;end if;
 update stock86.jobs set state='cancelled' where state in('pending','sending') and (created_at<now()-interval '24 hours' or attempts>=5);
 for gj in select q.* from stock86.jobs q join stock86.groups g on g.chat_id=q.chat_id
 where (q.state='pending' or (q.state='sending' and q.lease_until<now())) and q.next_at<=now() and g.next_send_at<=clock_timestamp()
 order by q.created_at limit 20 for update of q skip locked loop
  gp:=stock86.delivery(gj);
  if gp is null then update stock86.jobs set state='cancelled' where id=gj.id;continue;end if;
  lease_id:=gen_random_uuid();
  update stock86.jobs set state='sending',attempts=attempts+1,lease=lease_id,lease_until=now()+interval '2 minutes' where id=gj.id;
  update telegram_private.delivery_gate set lease=lease_id,lease_until=clock_timestamp()+interval '15 seconds' where id;
  update stock86.groups set next_send_at=clock_timestamp()+interval '4 seconds' where chat_id=gj.chat_id;
  return jsonb_build_array(jsonb_build_object('id',gj.id,'lease',lease_id,'chat_id',gj.chat_id::text,'group',true,'kind','group','category','stock86','path','/operations','payload',gp));
 end loop;
 return '[]'::jsonb;
 elsif p_action='control_finish' then
 retry_seconds:=greatest(0,least(86400,coalesce((args->>'retry_after')::integer,0)));
 update telegram_private.delivery_gate set lease=null,lease_until=null,next_at=clock_timestamp()+greatest(interval '1100 milliseconds',make_interval(secs=>retry_seconds)) where id and lease=(args->>'lease')::uuid;
 return '{"ok":true}'::jsonb;
 elsif p_action='finish' then
 for item in select * from jsonb_array_elements(args->'results') loop
 if coalesce((item->>'group')::boolean,false) then
  select * into gj from stock86.jobs where id=(item->>'id')::uuid and lease=(item->>'lease')::uuid and state='sending' for update;
  if not found then continue;end if;
  retry_seconds:=greatest(0,least(86400,coalesce((item->>'retry_after')::integer,0)));
  update telegram_private.delivery_gate set lease=null,lease_until=null,next_at=clock_timestamp()+greatest(interval '1100 milliseconds',make_interval(secs=>retry_seconds)) where id and lease=gj.lease;
  update stock86.groups set next_send_at=clock_timestamp()+greatest(interval '4 seconds',make_interval(secs=>retry_seconds)) where chat_id=gj.chat_id;
  if item->>'status'='blocked' then
   update stock86.groups set enabled=false where chat_id=gj.chat_id;
   update stock86.jobs set state='cancelled' where chat_id=gj.chat_id and state in('pending','sending');
  else
   update stock86.jobs set state=case when item->>'status'='sent' then 'sent' when attempts>=5 and retry_seconds=0 then 'failed' else 'pending' end,
    attempts=case when retry_seconds>0 then greatest(0,attempts-1) else attempts end,
    sent_at=case when item->>'status'='sent' then now() else null end,
    next_at=now()+make_interval(secs=>case when retry_seconds>0 then retry_seconds else least(3600,60*power(2,gj.attempts)::int) end),lease_until=null where id=gj.id;
  end if;continue;
 end if;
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

alter function telegram_private.schedule_alerts() rename to schedule_alerts_before_stock86;
create function telegram_private.schedule_alerts() returns void language plpgsql security definer set search_path='' as $$
begin
 perform stock86.tick();
 perform telegram_private.schedule_alerts_before_stock86();
end $$;
revoke all on all functions in schema stock86 from public,anon,authenticated;
revoke all on all functions in schema telegram_private from public,anon,authenticated;
notify pgrst,'reload schema';
