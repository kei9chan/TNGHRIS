-- Keep existing plain text and locked drafts intact. The rich-text layer is optional.
alter table private.rsvp_notices
 add column category text check (length(category) between 1 and 60 and category !~ '[[:cntrl:]]'),
 add column formatting jsonb check (jsonb_typeof(formatting)='array' and octet_length(formatting::text)<=48000);

create or replace function private.rsvp_notify(nid uuid,audience text,only_user uuid default null)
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
   payload=jsonb_build_object('category',n.category,'formatting',n.formatting,'title',n.title,'message',n.body,'kind',n.kind,'starts_at',n.starts_at,'venue',n.venue,'paid',n.paid,'audience',audience)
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

create or replace function public.announcement_rsvp(op text, args jsonb default '{}')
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
    (select a.id,a.title,a.category,a.kind,a.state,a.release_locked,a.created_at,a.starts_at,a.send_at,a.revision,
     (select count(*) from private.rsvp_members where notice=a.id) as total
     from private.rsvp_notices a where a.author=me and can_edit) q),'[]'::jsonb),
   'inbox',coalesce((select jsonb_agg(to_jsonb(q) order by q.sent_at desc) from
    (select a.id,a.title,a.category,a.formatting,a.body,a.kind,a.state,a.sent_at,a.starts_at,a.venue,a.paid,a.reason_required,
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
  -- Older clients may omit presentation data. Preserve it unless the body changed.
  if args ? 'formatting' or args ? 'category' or n.body is distinct from args->>'body' then
   update private.rsvp_notices set
    category=case when args ? 'category' then nullif(btrim(args->>'category'),'') else category end,
    formatting=case when args ? 'formatting' then nullif(args->'formatting','null'::jsonb)
                when n.body is distinct from args->>'body' then null else formatting end
    where id=nid;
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
