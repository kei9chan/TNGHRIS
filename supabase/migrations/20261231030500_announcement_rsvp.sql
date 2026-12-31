-- Unpublished material never enters announcements, notifications or the Telegram queue.
create table private.rsvp_notices(
 id uuid primary key default gen_random_uuid(),
 author uuid not null references public.hris_users(id),
 title text not null check (length(trim(title)) between 1 and 150),
 body text not null check (length(trim(body)) between 1 and 1800),
 kind text not null check (kind in ('meeting','ack','info')),
 starts_at timestamptz, venue text check(length(venue)<=200),
 paid boolean not null default false, reason_required boolean not null default true,
 state text not null default 'draft' check(state in ('draft','scheduled','sent','closed')),
 release_locked boolean not null default false,
 check(not release_locked or (state='draft' and sent_at is null and send_at is null)),
 revision integer not null default 1, send_at timestamptz, sent_at timestamptz,
 created_at timestamptz not null default now(),
 check(kind<>'meeting' or (starts_at is not null and coalesce(trim(venue),'')<>'')),
 check((state='scheduled')=(send_at is not null))
);
create table private.rsvp_members(
 notice uuid references private.rsvp_notices on delete cascade,
 person uuid references public.hris_users(id), unit uuid not null,
 response text check(response in ('attending','unable','ack','read')),
 reason text check(length(reason)<=600), answered_at timestamptz,
 last_reminded timestamptz, reminders integer not null default 0, present boolean,
 primary key(notice,person)
);
create index rsvp_inbox on private.rsvp_members(person,notice);
create table private.rsvp_events(
 notice uuid references private.rsvp_notices, person uuid, actor uuid, action text not null,
 at_time timestamptz not null default clock_timestamp()
);
create index rsvp_event_index on private.rsvp_events(notice,at_time);
create table private.rsvp_timers(
 notice uuid references private.rsvp_notices on delete cascade,
 audience text check(audience in ('pending','confirmed','report')),
 due timestamptz not null, primary key(notice,audience,due)
);
alter table private.rsvp_notices enable row level security;
alter table private.rsvp_members enable row level security;
alter table private.rsvp_events enable row level security;
alter table private.rsvp_timers enable row level security;
revoke all on private.rsvp_notices,private.rsvp_members,private.rsvp_events,private.rsvp_timers from public,anon,authenticated;

create function private.rsvp_manager(uid uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.hris_users u join public.user_roles ur on ur.user_id=u.id and ur.is_active
 join public.roles ro on ro.id=ur.role_id and ro.is_active
 join public.role_permissions rp on rp.role_id=ro.id and rp.resource_id='Announcements'
 join public.resources res on res.id=rp.resource_id and res.is_active
 where u.id=uid and u.status='Active' and not coalesce(u.is_duplicate,false)
 and ur.scope_type='GLOBAL' and rp.permissions && array['manage','publish']::text[]
 and u.role in ('Board of Director','HR Manager','HR Staff','Admin'));
$$;

create function private.rsvp_answer(nid uuid,uid uuid,choice text,note text,via_bot boolean)
returns text language plpgsql security definer set search_path='' as $$
declare n private.rsvp_notices; m private.rsvp_members;
begin
 select * into n from private.rsvp_notices where id=nid and state='sent' for share;
 if not found or n.starts_at<=now() then raise exception 'Responses are closed'; end if;
 select r.* into m from private.rsvp_members r join public.hris_users u on u.id=r.person
 where r.notice=nid and r.person=uid and u.status='Active' and not coalesce(u.is_duplicate,false)
 and u.business_unit_id=r.unit for update of r;
 if not found then raise exception 'Notice unavailable' using errcode='42501'; end if;
 if choice is null or not ((n.kind='meeting' and choice in ('attending','unable'))
  or (n.kind='ack' and choice='ack') or (n.kind='info' and choice='read')) then raise exception 'Invalid response';end if;
 if via_bot and m.response is not null then return m.response; end if;
 note:=case when choice='unable' then nullif(regexp_replace(note,'^\s+|\s+$','','g'),'') end;
 if choice='unable' and n.reason_required and note is null then raise exception 'Enter a brief reason';end if;
 if m.response=choice and m.reason is not distinct from note then return choice;end if;
 update private.rsvp_members set response=choice,reason=note,answered_at=now() where notice=nid and person=uid;
 update telegram_private.jobs set state='cancelled' where entity_id=nid and user_id=uid and category='rsvp' and state='pending'
 and (payload->>'audience'='pending' or (payload->>'audience'='confirmed' and choice<>'attending'));
 insert into private.rsvp_events(notice,person,actor,action) values(nid,uid,uid,choice||case when via_bot then ' via Telegram' else ' via HRIS' end);
 return choice;
end $$;

-- Preserve existing rate limits, account preferences and delivery retry handling.
create function private.rsvp_notify(nid uuid,audience text,only_user uuid default null)
returns integer language plpgsql security definer set search_path='' as $$
declare n private.rsvp_notices; r record; notification uuid; dest text; queued integer:=0; summary text;
begin
 select * into n from private.rsvp_notices where id=nid for update;
 if not found or n.release_locked or n.state not in ('draft','scheduled','sent') or not private.rsvp_manager(n.author)
 then raise exception 'Cannot release notice';end if;
 if n.starts_at<=now() then raise exception 'Meeting has started';end if;
 if audience='initial' then
  if n.state='sent' or not exists(select from private.rsvp_members where notice=nid)
   or exists(select from private.rsvp_members m join public.hris_users u on u.id=m.person
    where m.notice=nid and (u.status is distinct from 'Active' or u.is_duplicate or u.business_unit_id is distinct from m.unit))
   then raise exception 'Roster changed. Review the draft.';end if;
  update private.rsvp_notices set state='sent',sent_at=now(),send_at=null,revision=revision+1 where id=nid;
 elsif n.state<>'sent' or audience not in ('pending','confirmed','report') then raise exception 'Not released';end if;
 dest:='/helpdesk/announcements?rsvp='||nid;
 if audience='report' then
  select count(*)||' outstanding responses' into summary from private.rsvp_members where notice=nid and response is null;
  insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
  values(n.author::text,'ANNOUNCEMENT_REMINDER','Response report',summary,dest||'&manage=1',nid::text,'rsvp-report:'||nid||':'||gen_random_uuid());
  return 1;
 end if;
 for r in select m.person,m.reminders from private.rsvp_members m join public.hris_users u on u.id=m.person
  where m.notice=nid and (only_user is null or m.person=only_user) and u.status='Active'
  and not coalesce(u.is_duplicate,false) and u.business_unit_id=m.unit
  and (audience='initial' or ((m.last_reminded is null or m.last_reminded<now()-interval '15 minutes')
    and ((audience='pending' and m.response is null) or (audience='confirmed' and m.response='attending'))))
  order by m.person for update of m
 loop
  insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
  values(r.person::text,'ANNOUNCEMENT_RSVP',case when audience='initial' then 'Company announcement' else 'Announcement reminder' end,
    n.title,dest,nid::text,'rsvp:'||nid||':'||audience||':'||r.reminders)
   returning id into notification;
  update telegram_private.jobs set category='rsvp',path=dest,entity_id=nid,
   payload=jsonb_build_object('title',n.title,'message',n.body,'kind',n.kind,'starts_at',n.starts_at,'venue',n.venue,'paid',n.paid,'audience',audience)
   where event_key='notification:'||notification and user_id=r.person and chat_id>0 and category='announcement';
  if not found and exists(select from telegram_private.accounts a where a.user_id=r.person and a.chat_id>0)
   and telegram_private.alert_mode(r.person)='all' then
   raise exception 'Check Telegram routing before release';
  end if;
  if audience<>'initial' then
   update private.rsvp_members set last_reminded=now(),reminders=reminders+1 where notice=nid and person=r.person;
  end if;
  insert into private.rsvp_events(notice,person,actor,action) values(nid,r.person,n.author,audience||' notification');
  queued:=queued+1;
 end loop;
 return queued;
end $$;

create function public.announcement_rsvp(op text, args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_hris_user_id(); can_edit boolean:=private.rsvp_manager(me);
 nid uuid:=(args->>'id')::uuid; n private.rsvp_notices; ids uuid[]; item jsonb; k text;
 target uuid:=(args->>'person')::uuid; result jsonb; ts timestamptz; cnt integer;
begin
 if me is null or not exists(select from public.hris_users where id=me and not coalesce(is_duplicate,false)) then
  raise exception 'Sign in required' using errcode='42501';end if;
 if op='home' then
  return jsonb_build_object('manager',can_edit,
   'mine',coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at desc) from
    (select a.id,a.title,a.kind,a.state,a.release_locked,a.created_at,a.starts_at,a.send_at,a.revision,
     (select count(*) from private.rsvp_members where notice=a.id) as total
     from private.rsvp_notices a where a.author=me and can_edit) q),'[]'::jsonb),
   'inbox',coalesce((select jsonb_agg(to_jsonb(q) order by q.sent_at desc) from
    (select a.id,a.title,a.body,a.kind,a.state,a.sent_at,a.starts_at,a.venue,a.paid,a.reason_required,
       m.response,m.answered_at,m.reason
     from private.rsvp_members m join private.rsvp_notices a on a.id=m.notice
     join public.hris_users u on u.id=m.person and u.business_unit_id=m.unit
     where m.person=me and a.state in ('sent','closed')) q),'[]'::jsonb));
 elsif op='answer' then
  return to_jsonb(private.rsvp_answer(nid,me,args->>'choice',args->>'reason',false));
 end if;
 if not can_edit then raise exception 'Restricted' using errcode='42501';end if;
 if op='roster' then
  return (select jsonb_agg(to_jsonb(q) order by q.unit,q.name) from
   (select u.id,coalesce(nullif(u.full_name,''),concat_ws(' ',u.first_name,u.last_name)) as name,
   b.name as unit,u.role,case when a.chat_id is null or a.chat_id<=0 then 'Not linked'
   when telegram_private.alert_mode(u.id)='approvals' then 'Approvals only' else 'Linked' end as channel,
   u.employee_id is not null and count(*) over(partition by u.employee_id)>1 as shared
   from public.hris_users u join public.business_units b on b.id=u.business_unit_id
   left join telegram_private.accounts a on a.user_id=u.id where u.status='Active' and not coalesce(u.is_duplicate,false)) q);
 end if;
 if nid is not null then
  select * into n from private.rsvp_notices where id=nid and author=me for update;
  if not found then raise exception 'Notice unavailable' using errcode='42501';end if;
  if op='detail' then
   return to_jsonb(n)||jsonb_build_object('members',(select jsonb_agg(to_jsonb(q) order by q.name) from
    (select m.*,u.full_name as name,b.name as unit_name,
     (u.business_unit_id is distinct from m.unit or u.status is distinct from 'Active' or coalesce(u.is_duplicate,false)) as changed,
     case when a.chat_id is null then 'Not linked' when telegram_private.alert_mode(u.id)='approvals' then 'Approvals only' else 'Linked' end as channel,
     (select j.state from telegram_private.jobs j where j.entity_id=nid and j.user_id=m.person and j.category='rsvp' order by j.created_at desc limit 1) as delivery
     from private.rsvp_members m join public.hris_users u on u.id=m.person join public.business_units b on b.id=m.unit
     left join telegram_private.accounts a on a.user_id=u.id where m.notice=nid) q),
     'timers',coalesce((select jsonb_agg(to_jsonb(t) order by due) from private.rsvp_timers t where notice=nid),'[]'::jsonb),
     'history',coalesce((select jsonb_agg(to_jsonb(e) order by at_time desc) from private.rsvp_events e where notice=nid),'[]'::jsonb));
  end if;
  if n.revision is distinct from (args->>'revision')::int then raise exception 'Draft changed. Reopen to review.';end if;
 elsif op is distinct from 'save' then raise exception 'Choose a notice';end if;
 if op='save' then
  if coalesce(btrim(args->>'title'),'')='' or coalesce(btrim(args->>'body'),'')='' then raise exception 'Add title and message';end if;
  if nid is not null and n.state<>'draft' then raise exception 'Only drafts can be edited';end if;
  select array_agg(distinct val::uuid) into ids from jsonb_array_elements_text(args->'ids') val;
  if coalesce(cardinality(ids),0)=0 or cardinality(ids)<>(select count(*) from public.hris_users u
    where u.id=any(ids) and u.status='Active' and not coalesce(u.is_duplicate,false) and u.business_unit_id is not null)
   then raise exception 'Review active recipients';end if;
  k:=args->>'kind';ts:=case when k='meeting' then (args->>'starts_at')::timestamptz end;
  if nid is null then
   insert into private.rsvp_notices(author,title,body,kind,starts_at,venue,paid,reason_required)
    values(me,args->>'title',args->>'body',k,ts,case when k='meeting' then args->>'venue' end,
      k='meeting' and coalesce((args->>'paid')::boolean,false),coalesce((args->>'reason_required')::boolean,true)) returning id into nid;
  else
   update private.rsvp_notices set title=args->>'title',body=args->>'body',kind=k,starts_at=ts,
    venue=case when k='meeting' then args->>'venue' end,paid=k='meeting' and coalesce((args->>'paid')::boolean,false),
    reason_required=coalesce((args->>'reason_required')::boolean,true),revision=revision+1 where id=nid;
   delete from private.rsvp_members where notice=nid;
  end if;
  insert into private.rsvp_members(notice,person,unit) select nid,id,business_unit_id from public.hris_users where id=any(ids);
 elsif op in ('lock','unlock') and n.state='draft' then
  if op='unlock' and (not n.release_locked or args->>'confirm' is distinct from 'UNLOCK') then
   raise exception 'Explicit unlock required';
  end if;
  update private.rsvp_notices set release_locked=(op='lock'), revision=revision+1 where id=nid;
  delete from private.rsvp_timers where notice=nid;
 elsif op in ('publish','schedule') then
  if n.release_locked then raise exception 'Draft locked. Unlock separately before release.';end if;
  if exists(select from private.rsvp_members m join public.hris_users u on u.id=m.person
   where m.notice=nid and (u.status is distinct from 'Active' or u.is_duplicate or u.business_unit_id is distinct from m.unit))
   then raise exception 'Roster changed. Review the draft.';end if;
  if n.state<>'draft' or args->>'confirm' is distinct from 'RELEASE' then raise exception 'Review required';end if;
  ts:=case when op='schedule' then (args->>'send_at')::timestamptz else now() end;
  if ts is null or (op='schedule' and ts<=now()) or ts>=n.starts_at then raise exception 'Check release time';end if;
  if jsonb_array_length(args->'timers')>4 then raise exception 'Maximum four reminders';end if;
  for item in select value from jsonb_array_elements(args->'timers') loop
   if (item->>'due')::timestamptz<=ts or (item->>'due')::timestamptz>=n.starts_at
    or (item->>'audience'='confirmed' and n.kind<>'meeting') then raise exception 'Check reminder timing';end if;
   insert into private.rsvp_timers values(nid,item->>'audience',(item->>'due')::timestamptz);
  end loop;
  if op='schedule' then
   update private.rsvp_notices set state='scheduled',send_at=ts,revision=revision+1 where id=nid;
  else perform private.rsvp_notify(nid,'initial');end if;
 elsif op='unschedule' and n.state='scheduled' then
  update private.rsvp_notices set state='draft',send_at=null,revision=revision+1 where id=nid;
  delete from private.rsvp_timers where notice=nid;
 elsif op='remind' and n.state='sent' and args->>'confirm'='REMIND' then
  cnt:=private.rsvp_notify(nid,'pending',target);
 elsif op='attendance' and n.kind='meeting' and n.state in ('sent','closed') and n.starts_at<=now() then
  update private.rsvp_members set present=(args->>'present')::boolean where notice=nid and person=target;
  if not found then raise exception 'Unknown recipient';end if;
  op:='attendance '||coalesce(args->>'present','cleared');
 elsif op='close' and n.state='sent' then
  update private.rsvp_notices set state='closed',revision=revision+1 where id=nid;
  delete from private.rsvp_timers where notice=nid;
  update telegram_private.jobs set state='cancelled' where entity_id=nid and category='rsvp' and state='pending';
 else raise exception 'Action unavailable';end if;
 insert into private.rsvp_events(notice,actor,person,action) values(nid,me,target,op);
 return jsonb_build_object('id',nid,'count',cnt);
end $$;

create function private.rsvp_tick() returns void language plpgsql security definer set search_path='' as $$
declare n record; timer record;
begin
 for n in select * from private.rsvp_notices where state='scheduled' and not release_locked and send_at<=now() for update skip locked loop
  begin
   perform private.rsvp_notify(n.id,'initial');
  exception when others then
   update private.rsvp_notices set state='draft',send_at=null,revision=revision+1 where id=n.id;
   delete from private.rsvp_timers where notice=n.id;
   insert into private.rsvp_events(notice,action) values(n.id,'Release failed. Review audience and time.');
  end;
 end loop;
 for n in select * from private.rsvp_notices where state='sent' and id in
   (select notice from private.rsvp_timers where due<=now()) for update skip locked loop
  for timer in delete from private.rsvp_timers where notice=n.id and due<=now() returning * loop
   if (n.starts_at is null or n.starts_at>now()) and private.rsvp_manager(n.author) then
    perform private.rsvp_notify(n.id,timer.audience);
   end if;
  end loop;
 end loop;
end $$;

-- Only the authenticated webhook can turn a private bot button into an RSVP.
create function public.announcement_bot_reply(p_timestamp bigint,p_nonce uuid,p_payload text,p_signature text)
returns text language plpgsql security definer set search_path='' as $$
declare secret text; expected text; j telegram_private.jobs; data jsonb;
begin
 if p_timestamp is null or p_nonce is null or p_payload is null or length(p_payload)>512
  or abs(extract(epoch from clock_timestamp())-p_timestamp)>120 then raise exception 'Unauthorized' using errcode='42501';end if;
 select decrypted_secret into secret from vault.decrypted_secrets where name='tng_phone_push_signing';
 expected:=encode(extensions.hmac(convert_to(p_timestamp::text||E'\n'||p_nonce::text||E'\ntelegram:rsvp\n'||p_payload,'UTF8'),convert_to(secret,'UTF8'),'sha256'),'hex');
 if coalesce(secret,'')='' or p_signature is distinct from expected then raise exception 'Unauthorized' using errcode='42501';end if;
 insert into telegram_private.nonces(nonce) values(p_nonce) on conflict do nothing;
 if not found then raise exception 'Already processed';end if;
 data:=p_payload::jsonb;
 select q.* into j from telegram_private.jobs q join telegram_private.accounts a on a.user_id=q.user_id and q.chat_id=a.chat_id
 where q.id=(data->>'job')::uuid and q.category='rsvp' and q.chat_id=(data->>'chat')::bigint and q.chat_id>0
 and q.state in ('sent','sending') and q.payload->>'kind' in ('ack','meeting');
 if not found then return 'unavailable';end if;
 return private.rsvp_answer(j.entity_id,j.user_id,case when j.payload->>'kind'='ack' then 'ack' else 'attending' end,null,true);
end $$;
revoke all on function private.rsvp_manager(uuid),private.rsvp_answer(uuid,uuid,text,text,boolean),
 private.rsvp_notify(uuid,text,uuid),private.rsvp_tick(),public.announcement_rsvp(text,jsonb),
 public.announcement_bot_reply(bigint,uuid,text,text) from public,anon,authenticated;
grant execute on function public.announcement_rsvp(text,jsonb) to authenticated;
grant execute on function public.announcement_bot_reply(bigint,uuid,text,text) to anon,authenticated;
select cron.schedule('hris-rsvp-release','* * * * *','select private.rsvp_tick()');
