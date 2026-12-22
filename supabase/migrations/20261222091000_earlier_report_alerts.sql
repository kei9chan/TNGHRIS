-- Private reminder clock. Never write the observation or reporter data into a message.
create table theft.alert_clock(
 report_id uuid primary key references theft.reports(id) on delete cascade,
 next_at timestamptz not null, sequence_no bigint not null
);
revoke all on theft.alert_clock from public,anon,authenticated;
create index theft_earlier_open on theft.reports(received_at) where timing='earlier' and acknowledged_at is null;

create function theft.notify_earlier(r theft.reports) returns void language plpgsql security definer set search_path='' as $$
declare recipient uuid; notice uuid; seq bigint;
 path text:='/operations?view=BOD%20Report%20Inbox&unit='||r.unit_id||'&report='||r.id;
begin
 if r.timing<>'earlier' or r.acknowledged_at is not null then return; end if;
 insert into theft.alert_clock as c values(r.id,now()+interval '24 hours',1)
 on conflict(report_id) do update set next_at=excluded.next_at,sequence_no=c.sequence_no+1
 where c.next_at<=now() returning sequence_no into seq;
 if seq is null then return; end if;
 for recipient in select distinct u.user_id from public.user_roles u
   where u.is_active and u.role_id='Board of Director' and theft.is_bod(u.user_id,r.unit_id)
   and (u.user_id=r.primary_id or not coalesce(theft.is_bod(r.primary_id,r.unit_id),false))
 loop
   insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
   values(recipient::text,'info',case when seq=1 then 'Staff report awaiting BOD review' else 'Reminder · Staff report awaiting BOD review' end,
    'Open the private BOD inbox to review and acknowledge.',path,r.id::text,'theft-earlier:'||r.id||':'||seq)
   on conflict(user_id,dedupe_key) do nothing returning id into notice;
   if notice is not null then
    insert into telegram_private.jobs(user_id,chat_id,kind,category,event_key,entity_id,path,payload)
    select recipient,a.chat_id,'notification','theft_earlier','notification:'||notice,r.id,path,jsonb_build_object('reminder',seq>1)
    from telegram_private.accounts a where a.user_id=recipient and a.chat_id>0
    on conflict(user_id,event_key) do update set category=excluded.category,path=excluded.path,entity_id=excluded.entity_id,payload=excluded.payload;
   end if;
 end loop;
end $$;
create function theft.on_earlier() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform theft.notify_earlier(new);
 return new;
end $$;
create trigger earlier_received after insert on theft.reports for each row when(new.timing='earlier') execute function theft.on_earlier();

alter function theft.tick() rename to tick_live;
create function theft.tick() returns void language plpgsql security definer set search_path='' as $$
declare r theft.reports;
begin
 perform theft.tick_live();
 for r in select t.* from theft.reports t left join theft.alert_clock c on c.report_id=t.id
 where t.timing='earlier' and t.acknowledged_at is null and (c.next_at is null or c.next_at<=now())
 order by t.received_at limit 100 for update of t skip locked
 loop perform theft.notify_earlier(r); end loop;
end $$;

alter function telegram_private.deliverable(telegram_private.jobs) rename to deliverable_before_earlier;
create function telegram_private.deliverable(j telegram_private.jobs) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if j.category='theft_earlier' then
  return exists(select from theft.reports r join telegram_private.accounts a on a.user_id=j.user_id and a.chat_id=j.chat_id and a.chat_id>0
   where r.id=j.entity_id and r.timing='earlier' and r.acknowledged_at is null and theft.is_bod(j.user_id,r.unit_id)
   and (j.user_id=r.primary_id or not coalesce(theft.is_bod(r.primary_id,r.unit_id),false)));
 end if;
 return telegram_private.deliverable_before_earlier(j);
end $$;
do $$
declare source text:=pg_get_functiondef('public.telegram_alert_mode(text)'::regprocedure);
begin
 if position('''theft_live''' in source)=0 then raise exception 'Unexpected Telegram mode definition'; end if;
 execute replace(source,'''theft_live''','''theft_live'',''theft_earlier''');
end $$;
revoke all on function theft.notify_earlier(theft.reports),theft.on_earlier(),theft.tick(),telegram_private.deliverable(telegram_private.jobs) from public,anon,authenticated;

create function public.theft_pending_summary() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('count',count(*),'unit',(array_agg(unit_id order by received_at,id))[1],
 'report',(array_agg(id order by received_at,id))[1])
 from theft.reports where acknowledged_at is null and theft.is_bod((select operations_private.actor()),unit_id)
$$;
revoke all on function public.theft_pending_summary() from public,anon;
grant execute on function public.theft_pending_summary() to authenticated;

