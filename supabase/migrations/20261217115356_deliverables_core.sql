-- Only the role-checked API can read this schema. Keep schedules, historical
-- cycles, per-person answers and delivery attempts separate.
create schema deliverables;
revoke all on schema deliverables from public,anon,authenticated;
create table deliverables.rooms (
 id uuid primary key default gen_random_uuid(), chat_id bigint unique not null check(chat_id<0),
 title text not null, linked_by uuid not null references public.hris_users, linked_at timestamptz not null default now(),
 enabled boolean not null default true, available_at timestamptz not null default now()
);
create table deliverables.plans (
 id uuid primary key default gen_random_uuid(), revision int not null default 1,
 name text not null check(length(btrim(name)) between 2 and 100), instructions text not null check(length(btrim(instructions)) between 1 and 2000),
 source text not null default 'manual' check(source in ('manual','offer','nte','pan','requisition')),
 people uuid[] not null default '{}', room uuid references deliverables.rooms,
 frequency text not null check(frequency in ('daily','weekdays','selected','weekly','monthly','once')),
 weekdays int[] not null default '{}', starts date not null, remind time not null, due time not null,
 due_days int not null default 0 check(due_days between 0 and 31), follow_minutes int check(follow_minutes between 0 and 10080),
 escalate_to uuid references public.hris_users, escalate_minutes int not null default 60 check(escalate_minutes between 0 and 10080),
 state text not null default 'paused' check(state in ('active','inactive','paused','deleted')),
 next_day date, updated_at timestamptz not null default now(), updated_by uuid references public.hris_users,
 check(due_days>0 or due>remind),check(weekdays <@ array[1,2,3,4,5,6,7] and (frequency<>'selected' or cardinality(weekdays)>0)),
 check(cardinality(people)<=50 and (state<>'active' or (cardinality(people)>0 and room is not null)))
);
create table deliverables.cycles (
 id uuid primary key default gen_random_uuid(), plan uuid not null references deliverables.plans, day date not null,
 snapshot jsonb not null, room uuid not null references deliverables.rooms, remind_at timestamptz not null, due_at timestamptz not null,
 follow_at timestamptz, escalate_at timestamptz, escalate_to uuid references public.hris_users, escalated_at timestamptz,
 unique(plan,day),check(due_at>remind_at)
);
create table deliverables.entries (
 cycle uuid not null references deliverables.cycles, person uuid not null references public.hris_users,
 submitted_at timestamptz, note text, no_items boolean not null default false, channel text, cancelled_at timestamptz,
 primary key(cycle,person),check(submitted_at is null or (cancelled_at is null and channel in ('hris','telegram')
 and note is not null and length(note) between 1 and 3000))
);
create index deliverables_person on deliverables.entries(person,submitted_at);
create index deliverables_open on deliverables.entries(cycle) where submitted_at is null and cancelled_at is null;
create index deliverables_day on deliverables.cycles(day);
create table deliverables.events (
 id bigint generated always as identity primary key, at timestamptz not null default clock_timestamp(),
 action text not null, actor uuid references public.hris_users, plan uuid references deliverables.plans, cycle uuid references deliverables.cycles,
 detail jsonb not null default '{}'
);
create index deliverables_history on deliverables.events(plan,id desc);
create table deliverables.jobs (
 id uuid primary key default gen_random_uuid(), cycle uuid not null references deliverables.cycles,
 kind text not null check(kind in ('reminder','follow_up')), status text not null default 'pending',
 next_at timestamptz not null default now(), attempts int not null default 0, lease uuid, lease_until timestamptz,
 sent_at timestamptz, unique(cycle,kind)
);
create index deliverables_queue on deliverables.jobs(next_at) where status in ('pending','sending');
create table deliverables.inbound (update_id bigint primary key, received timestamptz default now());
alter table deliverables.rooms enable row level security;
alter table deliverables.plans enable row level security;
alter table deliverables.entries enable row level security;
alter table deliverables.cycles enable row level security;
alter table deliverables.events enable row level security;
alter table deliverables.jobs enable row level security;
alter table deliverables.inbound enable row level security;
revoke all on all tables in schema deliverables from public,anon,authenticated;
revoke all on all sequences in schema deliverables from public,anon,authenticated;

create function deliverables.active(person uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.hris_users h where h.id=person and lower(h.status)='active'
   and not coalesce(h.is_duplicate,false) and h.auth_user_id is not null)
$$;
create function deliverables.manager(person uuid) returns boolean language sql stable set search_path='' as $$
 select deliverables.active(person) and exists(select from public.user_roles ur join public.roles r on r.id=ur.role_id
  where ur.user_id=person and ur.is_active and r.is_active and
    (ur.role_id='Admin' or (ur.role_id='HR Manager' and person=private.evaluation_hr_head())))
$$;

-- A monthly recurrence anchored to the 29th–31st uses the last valid day of shorter months.
create function deliverables.next_date(p deliverables.plans, since date) returns date language sql immutable set search_path='' as $$
 select min(d) from (select greatest(p.starts,since)+i as d from generate_series(0,35) i) dates
 where case p.frequency when 'once' then d=p.starts when 'daily' then true
 when 'weekdays' then extract(isodow from d)<=5 when 'selected' then extract(isodow from d)::int=any(p.weekdays)
 when 'weekly' then extract(isodow from d)=extract(isodow from p.starts)
 when 'monthly' then extract(day from d)=least(extract(day from p.starts),extract(day from date_trunc('month',d::timestamp)+interval '1 month - 1 day'))
 else false end
$$;
create function deliverables.pending_count(person uuid,kind text) returns int language plpgsql set search_path='' as $$
begin
 if kind not in ('offer','pan','nte','requisition') or kind is null then return null; end if;
 return (select count(distinct request_id)::int from telegram_private.approvals(person) q where q.request_type=kind);
exception when others then return null; -- an unavailable source is never presented as a zero
end $$;

create function deliverables.make_cycles(plan_id uuid, today date) returns void language plpgsql set search_path='' as $$
declare p deliverables.plans; d date; cid uuid; due_time timestamptz; n int:=0;
begin
 select * into p from deliverables.plans where id=plan_id and state='active' for update;
 if not found then return; end if;
 d:=p.next_day;
 while d<=today and n<32 loop
   n:=n+1;
   due_time:=(d+p.due_days+p.due) at time zone 'Asia/Manila';
   insert into deliverables.cycles(plan,day,snapshot,room,remind_at,due_at,follow_at,escalate_at,escalate_to)
   values(p.id,d,to_jsonb(p)-'next_day',p.room,(d+p.remind) at time zone 'Asia/Manila',due_time,
     due_time+make_interval(mins=>p.follow_minutes),
     case when p.escalate_to is not null then due_time+make_interval(mins=>p.escalate_minutes) end,p.escalate_to)
   on conflict(plan,day) do nothing returning id into cid;
   if cid is not null then
     insert into deliverables.entries(cycle,person)
     select cid,x from unnest(p.people) x where deliverables.active(x);
     insert into deliverables.events(action,plan,cycle,detail)
       values('cycle_opened',p.id,cid,jsonb_build_object('day',d,'assigned',(select count(*) from deliverables.entries where cycle=cid)));
   end if;
   d:=deliverables.next_date(p,d+1);
 end loop;
 if p.next_day is distinct from d then update deliverables.plans set next_day=d where id=p.id;end if;
end $$;

create function deliverables.save_plan(actor_id uuid, x jsonb) returns uuid language plpgsql set search_path='' as $$
declare p deliverables.plans; prev deliverables.plans; today date:=(now() at time zone 'Asia/Manila')::date;
 existing boolean:=nullif(x->>'id','') is not null; action_name text; changed jsonb;
begin
 if not deliverables.manager(actor_id) then raise exception 'Only Admin and the HR Head can manage deliverables.' using errcode='42501';end if;
 if existing then
   select * into prev from deliverables.plans where id=(x->>'id')::uuid and state<>'deleted' for update;
   if not found or prev.revision is distinct from (x->>'revision')::int then
     raise exception 'This schedule changed. Refresh before saving.' using errcode='40001';end if;
 end if;
 if x->>'state'='deleted' and existing then p:=prev;p.state:='deleted';
 elsif x->>'state' in ('paused','inactive') and existing and not (x?'name') then p:=prev;p.state:=x->>'state';
 else
   p:=jsonb_populate_record(null::deliverables.plans,x);
   p.id:=coalesce(prev.id,gen_random_uuid());p.name:=btrim(p.name);p.instructions:=btrim(p.instructions);
   p.people:=array(select distinct u from unnest(p.people) u order by u);
   p.weekdays:=array(select distinct w from unnest(p.weekdays) w order by w);
   if p.state is null or p.state not in ('active','paused','inactive') or p.starts is null or p.starts not between date '2000-01-01' and today+3653
     or p.remind is null or p.due is null or p.due_days is null or (p.due_days=0 and p.due<=p.remind)
     or p.remind>=time '24:00' or p.due>=time '24:00' or extract(second from p.remind)<>0 or extract(second from p.due)<>0 then
     raise exception 'Check the dates. The deadline must be after the reminder.';end if;
   if exists(select from unnest(p.people) u where not deliverables.active(u)) or
      (p.escalate_to is not null and not deliverables.active(p.escalate_to)) then
     raise exception 'Choose active employees with HRIS accounts.';end if;
   if p.state='active' and (p.room is null or cardinality(p.people)=0 or not exists(select from deliverables.rooms where id=p.room and enabled)) then
     raise exception 'Select at least one employee and a connected group before activating.';end if;
 end if;
 p.revision:=coalesce(prev.revision,0)+1;p.updated_by:=actor_id;p.updated_at:=now();p.next_day:=null;
 if p.state='active' then
   p.next_day:=deliverables.next_date(p,today);
   if p.next_day=today and (today+p.due_days+p.due) at time zone 'Asia/Manila'<=now()
     then p.next_day:=deliverables.next_date(p,today+1);end if;
   if p.frequency='once' and p.next_day is null then raise exception 'Set a future deadline for this one-time update.';end if;
   if p.frequency='once' and exists(select from deliverables.cycles c where c.plan=p.id and c.day=p.next_day)
     and (to_jsonb(p)-array['revision','updated_by','updated_at','next_day','state']) is distinct from
         (to_jsonb(prev)-array['revision','updated_by','updated_at','next_day','state']) then
     raise exception 'This one-time cycle has opened. Choose another day or create a new schedule.';end if;
 end if;
 if existing then
   update deliverables.plans set name=p.name,instructions=p.instructions,source=p.source,people=p.people,room=p.room,
    frequency=p.frequency,weekdays=p.weekdays,starts=p.starts,remind=p.remind,due=p.due,due_days=p.due_days,
    follow_minutes=p.follow_minutes,escalate_to=p.escalate_to,escalate_minutes=p.escalate_minutes,
    state=p.state,revision=p.revision,next_day=p.next_day,updated_by=actor_id,updated_at=now() where id=p.id;
 else
   insert into deliverables.plans select (p).*;
 end if;
 action_name:=case when not existing then 'created' when p.state<>prev.state then p.state else 'edited' end;
 changed:=jsonb_build_object('before',case when existing then to_jsonb(prev) end,'after',to_jsonb(p));
 insert into deliverables.events(action,actor,plan,detail) values(action_name,actor_id,p.id,changed);
 if p.state in ('inactive','deleted') then
   update deliverables.entries a set cancelled_at=now() from deliverables.cycles c where c.plan=p.id
     and c.id=a.cycle and a.submitted_at is null and a.cancelled_at is null;
   update deliverables.jobs j set status='cancelled' from deliverables.cycles c
     where c.plan=p.id and c.id=j.cycle and j.status='pending';
 elsif p.state='active' then
   perform deliverables.make_cycles(p.id,today);
 end if;
 return p.id;
end $$;

create function deliverables.submit(person_id uuid,cycle_id uuid,answer text,clear_items boolean,via text)
returns jsonb language plpgsql set search_path='' as $$
declare a deliverables.entries;c deliverables.cycles; stamp timestamptz; pending int;
begin
 select * into a from deliverables.entries where cycle=cycle_id and person=person_id and cancelled_at is null for update;
 if not found or not deliverables.active(person_id) then raise exception 'This update is not assigned to your active account.' using errcode='42501';end if;
 if a.submitted_at is not null then return jsonb_build_object('at',a.submitted_at,'duplicate',true);end if;
 select * into c from deliverables.cycles where id=cycle_id;
 answer:=regexp_replace(coalesce(answer,''),'^[[:space:]]+|[[:space:]]+$','','g');
 clear_items:=coalesce(clear_items,false) or lower(answer)='no pending items';
 if clear_items then
   pending:=deliverables.pending_count(person_id,c.snapshot->>'source');
   if pending>0 then raise exception 'You still have pending approvals. Send a written status update.' using errcode='22023';end if;
   answer:='No pending items';
 elsif length(answer) not between 1 and 3000 then raise exception 'Enter an update or confirm No pending items.' using errcode='22023';
 end if;
 stamp:=clock_timestamp();
 update deliverables.entries set submitted_at=stamp,note=answer,no_items=coalesce(clear_items,false),channel=via
 where cycle=cycle_id and person=person_id;
 insert into deliverables.events(action,actor,plan,cycle,detail)
   values('submitted',person_id,c.plan,cycle_id,jsonb_build_object('channel',via,'late',stamp>c.due_at,'noItems',clear_items));
 return jsonb_build_object('at',stamp,'duplicate',false);
end $$;

insert into deliverables.plans(name,instructions,source,frequency,starts,remind,due,follow_minutes,escalate_to)
select x.n,x.i,x.s,'weekdays',(now() at time zone 'Asia/Manila')::date,time '08:00',x.d::time,15,private.evaluation_hr_head()
from (values
 ('Hiring Update for Back-Office','List open roles, interviews completed and the next hiring steps.','manual','10:00'),
 ('Hiring Update for Operations','Report staffing gaps by business unit, interviews and expected start dates.','manual','10:00'),
 ('Job Offer (JO) for Approval','Review your pending job offers. Report the next action or confirm there are no pending items.','offer','09:00'),
 ('Notice to Explain (NTE) for Approval','Check your NTE approval queue. Report progress without including case details.','nte','10:00'),
 ('Personnel Action Notice (PAN) for Approval','Review personnel actions awaiting your approval and report any blockers.','pan','12:00'),
 ('Job Request for Approval','Check the job requisitions in your approval queue and report progress.','requisition','12:00')
) x(n,i,s,d);
insert into deliverables.events(action,plan,detail) select 'template_added',id,jsonb_build_object('after',to_jsonb(p)) from deliverables.plans p;
revoke all on all functions in schema deliverables from public,anon,authenticated;
