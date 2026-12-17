-- All messages use the existing authenticated Telegram dispatcher and shared
-- delivery gate. Only the signed Telegram endpoint can invoke these functions.
create function deliverables.job_event() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' or new.status is distinct from old.status or new.attempts<>old.attempts then
  insert into deliverables.events(action,plan,cycle,detail)
   select new.kind||'_'||new.status,c.plan,c.id,jsonb_build_object('attempt',new.attempts,'room',r.title,'scheduled',case when new.kind='reminder' then c.remind_at else c.follow_at end)
   from deliverables.cycles c join deliverables.rooms r on r.id=c.room where c.id=new.cycle;
 end if;
 return new;
end $$;
create trigger record_delivery after insert or update on deliverables.jobs for each row execute function deliverables.job_event();

create function deliverables.tick() returns void language plpgsql security definer set search_path='' as $$
declare today date:=(now() at time zone 'Asia/Manila')::date; task uuid; c deliverables.cycles; n int;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('hris-deliverables-tick',0)) then return;end if;
 for task in select id from deliverables.plans where state='active' and next_day<=today order by next_day,id for update skip locked loop
   perform deliverables.make_cycles(task,today);
 end loop;
 -- Only open assignments for active accounts are eligible for reminders.
 with removed as (
   update deliverables.entries e set cancelled_at=now() where e.cancelled_at is null and e.submitted_at is null and not deliverables.active(e.person)
    returning e.person,e.cycle
 ) insert into deliverables.events(action,cycle,plan,detail)
    select 'account_inactive',c1.id,c1.plan,jsonb_build_object('person',r.person) from removed r join deliverables.cycles c1 on c1.id=r.cycle;
 update deliverables.jobs j set status='cancelled' from deliverables.cycles cy
 where cy.id=j.cycle and (j.status='pending' or (j.status='sending' and j.lease_until<now()))
 and ((j.kind='reminder' and now()>=cy.due_at) or (j.kind='follow_up' and now()>=cy.follow_at+interval '24 hours')
   or not exists(select from deliverables.entries e where e.cycle=j.cycle and e.submitted_at is null and e.cancelled_at is null));
 insert into deliverables.jobs(cycle,kind)
 select cy.id,s.kind from deliverables.cycles cy join deliverables.plans p on cy.plan=p.id
 cross join lateral (values('reminder',cy.remind_at,cy.due_at),('follow_up',cy.follow_at,cy.follow_at+interval '24 hours')) s(kind,beg,fin)
 where p.state='active' and now()>=s.beg and now()<s.fin and
 exists(select from deliverables.entries e where e.cycle=cy.id and e.submitted_at is null and e.cancelled_at is null)
 on conflict(cycle,kind) do nothing;
 for c in select cy.* from deliverables.cycles cy join deliverables.plans p on cy.plan=p.id
   where p.state='active' and cy.escalate_at<=now() and cy.escalated_at is null
     and exists(select from deliverables.entries e where e.cycle=cy.id and e.submitted_at is null and e.cancelled_at is null)
   for update of cy skip locked loop
   select count(*) into n from deliverables.entries e where e.cycle=c.id and e.submitted_at is null and e.cancelled_at is null;
   if n=0 then continue;end if;
   if deliverables.active(c.escalate_to) then
     insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
     values(c.escalate_to::text,'GENERAL','Overdue deliverable',
        (c.snapshot->>'name')||' · '||n||' overdue. Open the list of outstanding updates in HRIS.',
        '/deliverables?view=mine',c.id::text,'deliverable-overdue:'||c.id::text)
     on conflict(user_id,dedupe_key) do nothing;
     insert into deliverables.events(action,plan,cycle,detail)
      values('escalated',c.plan,c.id,jsonb_build_object('recipient',c.escalate_to,'outstanding',n));
   else
     insert into deliverables.events(action,plan,cycle,detail) values('escalation_failed',c.plan,c.id,jsonb_build_object('recipient',c.escalate_to));
   end if;
   update deliverables.cycles set escalated_at=now() where id=c.id;
 end loop;
 delete from deliverables.inbound where received<now()-interval '14 days';
end $$;

create function deliverables.claim() returns jsonb language plpgsql set search_path='' as $$
declare j deliverables.jobs; c deliverables.cycles; r deliverables.rooms; lease_id uuid; recipients jsonb; cnt int; gate telegram_private.delivery_gate;
begin
 select * into gate from telegram_private.delivery_gate where id for update;
 if not found or gate.next_at>clock_timestamp() or gate.lease_until>clock_timestamp() then return '[]';end if;
 for j in select q.* from deliverables.jobs q join deliverables.cycles cy on cy.id=q.cycle
  join deliverables.plans p on p.id=cy.plan join deliverables.rooms g on g.id=cy.room
  where p.state='active' and g.available_at<=clock_timestamp() and q.next_at<=now()
  and (q.status='pending' or (q.status='sending' and q.lease_until<now()))
  order by q.next_at,q.id limit 25 for update of q skip locked loop
   select * into c from deliverables.cycles where id=j.cycle;
   select * into r from deliverables.rooms where id=c.room;
   if not r.enabled or j.attempts>=5 then update deliverables.jobs set status='failed' where id=j.id;continue;end if;
   if (j.kind='reminder' and (now()<c.remind_at or now()>=c.due_at))
     or (j.kind='follow_up' and (c.follow_at is null or now()<c.follow_at or now()>=c.follow_at+interval '24 hours')) then
     update deliverables.jobs set status='cancelled' where id=j.id;continue;
   end if;
   -- Resolve recipients and pending work again immediately before delivery.
   select jsonb_agg(jsonb_build_object('name',left(coalesce(h.first_name,h.full_name,'Team member'),28),'id',a.chat_id::text) order by h.full_name,h.id)
    into recipients from deliverables.entries e join public.hris_users h on h.id=e.person left join telegram_private.accounts a on a.user_id=h.id
    where e.cycle=c.id and e.submitted_at is null and e.cancelled_at is null and deliverables.active(e.person);
   if recipients is null then update deliverables.jobs set status='cancelled' where id=j.id;continue;end if;
   cnt:=null;
   if c.snapshot->>'source'<>'manual' then
    begin
      select count(distinct q.request_id) into cnt from deliverables.entries e cross join lateral telegram_private.approvals(e.person) q
      where e.cycle=c.id and e.submitted_at is null and e.cancelled_at is null and deliverables.active(e.person)
        and q.request_type=c.snapshot->>'source';
    exception when others then cnt:=null;end;
   end if;
   lease_id:=gen_random_uuid();
   update deliverables.jobs set status='sending',attempts=attempts+1,lease=lease_id,lease_until=now()+interval '2 minutes' where id=j.id;
   update telegram_private.delivery_gate set lease=lease_id,lease_until=clock_timestamp()+interval '15 seconds' where id;
   update deliverables.rooms set available_at=clock_timestamp()+interval '4 seconds' where id=r.id;
   return jsonb_build_array(jsonb_build_object('id',j.id,'lease',lease_id,'kind','group','group',true,'category','deliverable',
    'chat_id',r.chat_id::text,'path','/deliverables?cycle='||c.id,
    'payload',jsonb_build_object('name',c.snapshot->>'name','deadline',c.due_at,'people',recipients,
     'pending',cnt,'approval',c.snapshot->>'source'<>'manual','follow',j.kind='follow_up','cycle',c.id)));
 end loop;
 return '[]';
end $$;

create function deliverables.finish(item jsonb) returns void language plpgsql set search_path='' as $$
declare j deliverables.jobs; pause_seconds int;rid uuid;
begin
 select * into j from deliverables.jobs where id=(item->>'id')::uuid and lease=(item->>'lease')::uuid and status='sending' for update;
 if not found then return;end if;
 select room into rid from deliverables.cycles where id=j.cycle;
 pause_seconds:=greatest(0,least(86400,coalesce((item->>'retry_after')::int,0)));
 update telegram_private.delivery_gate set lease=null,lease_until=null,next_at=clock_timestamp()+greatest(interval '1100 milliseconds',make_interval(secs=>pause_seconds)) where id and lease=j.lease;
 update deliverables.rooms set available_at=clock_timestamp()+greatest(interval '4 seconds',make_interval(secs=>pause_seconds)),
   enabled=case when item->>'status'='blocked' then false else enabled end where id=rid;
 update deliverables.jobs set status=case when item->>'status'='sent' then 'sent' when item->>'status'='blocked' or (attempts>=5 and pause_seconds=0) then 'failed' else 'pending' end,
    sent_at=case when item->>'status'='sent' then now() end,lease=null,lease_until=null,
    attempts=case when pause_seconds>0 then greatest(0,attempts-1) else attempts end,
    next_at=now()+make_interval(secs=>case when pause_seconds>0 then pause_seconds else least(3600,60*power(2,j.attempts)::int) end)
    where id=j.id;
end $$;

create function deliverables.bot_event(x jsonb) returns jsonb language plpgsql set search_path='' as $$
declare person_id uuid; room_id uuid; cid uuid; ans jsonb; caption text; answered_at timestamptz; requested text:=x->>'command';
begin
 if (x->>'sender_id')::bigint<=0 or (x->>'update_id')::bigint<0 or x->>'sender_id' is null or x->>'update_id' is null
   then return '{"status":"denied"}';end if;
 select a.user_id into person_id from telegram_private.accounts a where a.chat_id=(x->>'sender_id')::bigint;
 if not deliverables.active(person_id) then return '{"status":"connect"}';end if;
 insert into deliverables.inbound(update_id) values((x->>'update_id')::bigint) on conflict do nothing;
 if not found then return '{"status":"duplicate"}';end if;
 if requested='deliverable_connect' then
   if not deliverables.manager(person_id) or coalesce((x->>'chat_id')::bigint,0)>=0 then return '{"status":"denied"}';end if;
   caption:=left(coalesce(nullif(btrim(x->>'chat_title'),''),'Telegram group'),100);
   insert into deliverables.rooms(chat_id,title,linked_by) values((x->>'chat_id')::bigint,caption,person_id)
   on conflict(chat_id) do update set title=excluded.title,linked_by=excluded.linked_by,linked_at=now(),enabled=true returning id into room_id;
   insert into deliverables.events(action,actor,detail) values('group_connected',person_id,jsonb_build_object('room',room_id,'title',caption));
   return '{"status":"connected"}';
 end if;
 if requested not in ('deliverable_open','deliverable_answer') or (x->>'chat_id')::bigint is distinct from (x->>'sender_id')::bigint
   then return '{"status":"denied"}';end if;
 cid:=(x->>'cycle')::uuid;
 select c.snapshot->>'name',e.submitted_at into caption,answered_at from deliverables.cycles c join deliverables.entries e on e.cycle=c.id
   where c.id=cid and e.person=person_id and e.cancelled_at is null;
 if not found then return '{"status":"denied"}';end if;
 if answered_at is not null then return '{"status":"submitted"}';end if;
 if x->>'command'='deliverable_open' then return jsonb_build_object('status','open','name',caption);end if;
 begin
   ans:=deliverables.submit(person_id,cid,x->>'note',lower(btrim(x->>'note'))='no pending items','telegram');
   return jsonb_build_object('status','submitted','at',ans->'at');
 exception when invalid_parameter_value then return jsonb_build_object('status','invalid','message',sqlerrm);end;
end $$;
revoke all on function deliverables.job_event(),deliverables.tick(),deliverables.claim(),deliverables.finish(jsonb),deliverables.bot_event(jsonb) from public,anon,authenticated;
