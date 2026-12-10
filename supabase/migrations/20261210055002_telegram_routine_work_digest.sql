-- Routine private Telegram jobs share the existing per-recipient daily digest.
-- The in-app notification is still created and keeps its original destination.
create table telegram_private.digest_baselines (
 user_id uuid primary key references public.hris_users(id) on delete cascade,
 local_day date not null, mode text not null, workload bigint not null
);
revoke all on telegram_private.digest_baselines from public,anon,authenticated;
create function telegram_private.routine_work(category text) returns boolean
language sql immutable set search_path='' as $$
 select category in ('operations_review','approval','nte_approval','nte_decision_approval',
  'task_assigned','task_due','task_overdue','task_escalation','evaluation_assigned','evaluation_due','onboarding','clearance')
$$;

-- Count separate destinations, not repeated reminders for the same review.
create function telegram_private.operations_updates(p_user uuid)
returns table(path text,label text,updated_at timestamptz) language sql stable security definer set search_path='' as $$
 select distinct on(n.link) n.link,coalesce(nullif(n.message,''),n.title,'Operations update'),n.created_at
 from public.notifications n
 where n.user_id=p_user::text and not coalesce(n.is_read,false)
 and n.link ~ '^/operations([?]|$)' and n.link !~ '[[:cntrl:]\\\\]'
 and coalesce(n.dedupe_key,'') not like 'guest-manager%'
 and coalesce(n.dedupe_key,'') not like 'ops-phone-assignment:%'
 and coalesce(n.dedupe_key,'') not like 'task-manager-escalation:%'
 and coalesce(n.dedupe_key,'') not like 'ops-snooze:%'
 and coalesce(n.dedupe_key,'') !~ '^ops:[0-9a-f-]{36}:(assigned|due|overdue)(:|$)'
 and (n.link not like '%review=%' or exists (
   select from operations_private.reviews r where r.id::text=substring(n.link from '[?&]review=([0-9a-f-]{36})')
   and r.state in ('Executing','Needs correction','Awaiting verification','Awaiting BOD review')
 ) or exists(select from operations_private.review_issues i where i.review_id::text=substring(n.link from '[?&]review=([0-9a-f-]{36})') and i.status<>'Resolved'))
 and (n.link not like '%assignment=%' or exists(select from telegram_private.alert_tasks() a
  where a.id::text=substring(n.link from '[?&]assignment=([0-9a-f-]{36})')))
 and (n.link not like '%view=Review&date=%' or not exists(select from operations_private.daily_reviews d
  where d.business_unit_id::text=substring(n.link from '[?&]unit=([0-9a-f-]{36})')
  and d.operating_date::text=substring(n.link from '[?&]date=([0-9-]{10})') and d.completed_at is not null))
 order by n.link,n.created_at desc,n.id desc
$$;
alter function telegram_private.summary(uuid) rename to summary_before_routine_digest;
create function telegram_private.summary(p_user uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select telegram_private.summary_before_routine_digest(p_user)||jsonb_build_object('operations_updates',(select count(*) from telegram_private.operations_updates(p_user)))
$$;

-- Store one baseline per person. Compare the same scope and avoid counting the agenda list a second time.
create function telegram_private.workload(p jsonb,mode text) returns bigint language sql immutable set search_path='' as $$
 select coalesce(sum(value::bigint),0)::bigint from jsonb_each_text(p)
 where (mode='approvals' or key in ('tasks','upcoming_tasks','overdue_tasks','escalations','approvals','operations_updates','evaluations','overdue_evaluations','requirements'))
 and value ~ '^[0-9]+$'
$$;
create function telegram_private.digest_window(j telegram_private.jobs,local_time timestamp) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare d date:=local_time::date; mode text:=telegram_private.alert_mode(j.user_id); morning bigint; current_work jsonb;
begin
 if not exists(select from telegram_private.accounts a where a.user_id=j.user_id and a.chat_id=j.chat_id and a.daily_summary)
 or (j.category='approval_digest')<>(mode='approvals') then return false;end if;
 if j.event_key='digest:'||d then return local_time::time>=time '08:00' and local_time::time<time '12:00';end if;
 if j.event_key is distinct from 'digest-pm:'||d or local_time::time<time '18:00' or local_time::time>=time '19:00' then return false;end if;
 select workload into morning from telegram_private.digest_baselines where user_id=j.user_id and local_day=d and digest_baselines.mode=telegram_private.alert_mode(j.user_id);
 if morning is null then return false;end if;
 current_work:=case when mode='approvals' then telegram_private.approval_summary(j.user_id) else telegram_private.summary(j.user_id) end;
 return telegram_private.workload(current_work,mode)>=morning+3;
end $$;

-- Intercept the common private outbox including jobs from older producers.
create function telegram_private.batch_routine_insert() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind='notification' and telegram_private.routine_work(new.category) and
 exists(select from telegram_private.accounts a where a.user_id=new.user_id and a.daily_summary) then return null;end if;
 if new.category in ('approval_digest','digest') then
   new.path:=case when new.category='approval_digest' then '/approvals' else '/notifications?view=actions' end;
   if new.event_key like 'digest-pm:%' then
     new.path:=case when new.category='approval_digest' then '/approvals?digest=evening' else '/notifications?view=actions&period=evening' end;
   end if;
 end if;
 return new;
end $$;
create trigger batch_routine_insert before insert on telegram_private.jobs for each row execute function telegram_private.batch_routine_insert();
alter function telegram_private.deliverable(telegram_private.jobs) rename to deliverable_before_routine_digest;
create function telegram_private.deliverable(j telegram_private.jobs) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if j.category in ('digest','approval_digest') then return telegram_private.digest_window(j,now() at time zone 'Asia/Manila');end if;
 if j.kind='notification' and telegram_private.routine_work(j.category) and exists(select from telegram_private.accounts a where a.user_id=j.user_id and a.daily_summary) then return false;end if;
 return telegram_private.deliverable_before_routine_digest(j);
end $$;

create function telegram_private.digest_tick(local_time timestamp) returns void language plpgsql security definer set search_path='' as $$
declare a record; p jsonb; job telegram_private.jobs; d date:=local_time::date;
begin
 if local_time::time<time '08:00' or local_time::time>=time '18:05' then return;end if;
 if not pg_try_advisory_xact_lock(11082603) then return;end if;
 for a in select c.user_id,c.chat_id,telegram_private.alert_mode(c.user_id) as mode from telegram_private.accounts c join public.hris_users u on u.id=c.user_id where c.daily_summary and c.chat_id>0 and lower(u.status)='active' loop
  if local_time::time<time '18:00' then
   if exists(select from telegram_private.digest_baselines b where b.user_id=a.user_id and b.local_day=d and b.mode=a.mode) then continue;end if;
   p:=case when a.mode='approvals' then telegram_private.approval_summary(a.user_id) else telegram_private.summary(a.user_id) end;
   insert into telegram_private.digest_baselines values(a.user_id,d,a.mode,telegram_private.workload(p,a.mode))
    on conflict(user_id) do update set local_day=excluded.local_day,mode=excluded.mode,workload=excluded.workload;
  else
   job.user_id:=a.user_id;job.chat_id:=a.chat_id;job.category:=case when a.mode='approvals' then 'approval_digest' else 'digest' end;job.event_key:='digest-pm:'||d;
   if exists(select from telegram_private.jobs j where j.user_id=a.user_id and j.event_key=job.event_key) then continue;end if;
   if telegram_private.digest_window(job,local_time) then
    perform telegram_private.enqueue(a.user_id,'digest',job.event_key,null,'/notifications?view=actions','{}');
   end if;
  end if;
 end loop;
end $$;
-- If the morning was delivered, use the worker's refreshed snapshot as the baseline.
create function telegram_private.digest_sent() returns trigger language plpgsql security definer set search_path='' as $$
declare mode text:=case when new.category='approval_digest' then 'approvals' else 'all' end;
begin
 insert into telegram_private.digest_baselines values(new.user_id,(new.sent_at at time zone 'Asia/Manila')::date,mode,telegram_private.workload(new.payload,mode))
 on conflict(user_id) do update set local_day=excluded.local_day,mode=excluded.mode,workload=excluded.workload;
 return new;
end $$;
create trigger routine_digest_sent after update of state on telegram_private.jobs for each row
when(new.state='sent' and old.state is distinct from 'sent' and new.category in ('digest','approval_digest') and new.event_key like 'digest:%')
execute function telegram_private.digest_sent();
alter function telegram_private.schedule_alerts() rename to schedule_before_routine_digest;
create function telegram_private.schedule_alerts() returns void language plpgsql security definer set search_path='' as $$
begin
 perform telegram_private.schedule_before_routine_digest();
 perform telegram_private.digest_tick(now() at time zone 'Asia/Manila');
end $$;

alter function public.telegram_action_summary() rename to telegram_action_summary_before_routine_digest;
revoke execute on function public.telegram_action_summary_before_routine_digest() from public,anon,authenticated;
create function public.telegram_action_summary() returns jsonb language sql security definer set search_path='' as $$
 select public.telegram_action_summary_before_routine_digest()||jsonb_build_object('operations_updates',
  coalesce((select jsonb_agg(to_jsonb(r) order by updated_at desc) from telegram_private.operations_updates(telegram_private.actor()) r),'[]'::jsonb))
$$;
revoke all on function public.telegram_action_summary() from public,anon;
grant execute on function public.telegram_action_summary() to authenticated;
do $$ declare f regprocedure;begin
 for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='telegram_private' and proname in ('routine_work','operations_updates','summary','workload','digest_window','batch_routine_insert','deliverable','digest_tick','digest_sent','schedule_alerts') loop
 execute format('revoke all on function %s from public,anon,authenticated',f);
 end loop;
end $$;

create function public.telegram_read_operations_update(p_path text,p_seen_until timestamptz)
returns void language sql security definer set search_path='' as $$
 update public.notifications set is_read=true
 where user_id=telegram_private.actor()::text and not coalesce(is_read,false)
 and link=p_path and p_path ~ '^/operations([?]|$)' and created_at<=least(p_seen_until,now())
$$;
revoke all on function public.telegram_read_operations_update(text,timestamptz) from public,anon;
grant execute on function public.telegram_read_operations_update(text,timestamptz) to authenticated;
