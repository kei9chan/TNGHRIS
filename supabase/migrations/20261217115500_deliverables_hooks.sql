-- Preserve existing Telegram signatures, nonce checks, lease, and other traffic.
-- Only intercept this bot's authenticated commands after nonce validation.
do $hooks$
declare ws text:=pg_get_functiondef('public.telegram_worker(bigint,uuid,text,text,text)'::regprocedure);
 ds text:=pg_get_functiondef('telegram_private.dispatch_tick()'::regprocedure);
 ingest text:='if p_action=''group_event'' then return stock86.ingest(args);end if;';
 fallback text:=$token$end loop;
 return '[]'::jsonb;

 elsif p_action='finish' then$token$;
 marker text:='select * into gj from stock86.jobs where id=';
 presence text:='and next_at<=now()) then return;end if;';
begin
 if strpos(ws,ingest)=0 or strpos(ws,'insert into telegram_private.nonces')=0
   or strpos(ws,ingest)<strpos(ws,'insert into telegram_private.nonces')
   or strpos(ws,fallback)=0 or strpos(ws,marker)=0 or strpos(ds,presence)=0
 then raise exception 'Inspect changed Telegram handler before installing the deliverables hooks';end if;
 ws:=replace(ws,ingest,$patch$if p_action='group_event' and args->>'command' in ('deliverable_connect','deliverable_open','deliverable_answer') then
   return deliverables.bot_event(args);
 end if;
 if p_action='group_migrate' and (args->>'old_chat')::bigint<0 and (args->>'new_chat')::bigint<0 then
   update deliverables.rooms set chat_id=(args->>'new_chat')::bigint where chat_id=(args->>'old_chat')::bigint
    and not exists(select from deliverables.rooms where chat_id=(args->>'new_chat')::bigint);
 end if;
 $patch$||ingest);
 ws:=replace(ws,fallback,replace(fallback,'return ''[]''::jsonb;','return deliverables.claim();'));
 ws:=replace(ws,marker,'perform deliverables.finish(item);'||chr(10)||marker);
 execute ws;
 -- Wake the existing sender even on days with no personal Telegram jobs.
 ds:=replace(ds,presence,$patch$and next_at<=now()) and not exists(
  select from deliverables.jobs j join deliverables.cycles c on j.cycle=c.id join deliverables.plans p on c.plan=p.id
   where p.state='active' and (j.status='pending' or (j.status='sending' and j.lease_until<now())) and j.next_at<=now()
 ) then return;end if;$patch$);
 execute ds;
end $hooks$;

-- Run independently so a problem opening a cycle can never block other alerts.
-- Use the existing minute timer to queue before dispatch, with failure isolation.
do $install$
declare src text:=pg_get_functiondef('telegram_private.dispatch_tick()'::regprocedure);
begin
 if strpos(src,'perform telegram_private.schedule_alerts();')=0 then raise exception 'Review the scheduler entry point';end if;
 execute replace(src,'perform telegram_private.schedule_alerts();',$tick$
 begin perform deliverables.tick();
 exception when others then
   raise warning 'Deliverables scheduler failed with SQLSTATE %',sqlstate;
   insert into deliverables.events(action,detail) values('scheduler_failed',jsonb_build_object('code',sqlstate));
 end;
 perform telegram_private.schedule_alerts();$tick$);
end $install$;
