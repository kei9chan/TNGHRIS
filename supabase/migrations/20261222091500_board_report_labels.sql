create or replace function theft.alert(report theft.reports,recipient uuid) returns uuid
language plpgsql set search_path='' as $$
declare
  notice uuid;
  job uuid;
  path text := '/operations?view=BOD%20Report%20Inbox&unit='||report.unit_id::text||'&report='||report.id::text;
begin
  if not theft.is_bod(recipient,report.unit_id) then return null; end if;
  insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
    values(recipient::text,'info',case when report.incident_type='food_drink' then 'Live food or drink report awaiting BOD review' else 'Live theft report awaiting BOD review' end,'Open the private BOD inbox to acknowledge.',
           path,report.id::text,'theft-live:'||report.id::text)
    on conflict(user_id,dedupe_key) do nothing returning id into notice;
  if notice is null then return null; end if;
  -- Upgrade any general notification queued by the existing notification trigger.
  -- A connected duty recipient also gets this urgent category in approvals-only mode.
  insert into telegram_private.jobs(user_id,chat_id,kind,category,event_key,entity_id,path,payload)
    select recipient,a.chat_id,'notification','theft_live','notification:'||notice::text,report.id,path,jsonb_build_object('incident_type',report.incident_type)
    from telegram_private.accounts a where a.user_id=recipient and a.chat_id>0
    on conflict(user_id,event_key) do update set category=excluded.category,path=excluded.path,
      entity_id=excluded.entity_id,payload=excluded.payload
    returning id into job;
  return job;
end $$;

create or replace function theft.notify_earlier(r theft.reports) returns void language plpgsql security definer set search_path='' as $$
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
   values(recipient::text,'info',case when seq=1 then '' else 'Reminder · ' end || case when r.incident_type='food_drink' then 'Food or drink report awaiting BOD review' else 'Theft report awaiting BOD review' end,
    'Open the private BOD inbox to review and acknowledge.',path,r.id::text,'theft-earlier:'||r.id||':'||seq)
   on conflict(user_id,dedupe_key) do nothing returning id into notice;
   if notice is not null then
    insert into telegram_private.jobs(user_id,chat_id,kind,category,event_key,entity_id,path,payload)
    select recipient,a.chat_id,'notification','theft_earlier','notification:'||notice,r.id,path,jsonb_build_object('reminder',seq>1,'incident_type',r.incident_type)
    from telegram_private.accounts a where a.user_id=recipient and a.chat_id>0
    on conflict(user_id,event_key) do update set category=excluded.category,path=excluded.path,entity_id=excluded.entity_id,payload=excluded.payload;
   end if;
 end loop;
end $$;

create or replace function public.theft_pending_summary() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('count',count(*),'thefts',count(*) filter(where incident_type='theft'),'unit',(array_agg(unit_id order by received_at,id))[1],
 'report',(array_agg(id order by received_at,id))[1])
 from theft.reports where acknowledged_at is null and theft.is_bod((select operations_private.actor()),unit_id)
$$;

update public.notifications n set title='Theft report awaiting BOD review'
from theft.reports r where n.related_entity_id=r.id::text and r.incident_type='theft'
 and n.dedupe_key='theft-earlier:'||r.id||':1' and n.title='Staff report awaiting BOD review' and r.acknowledged_at is null;
