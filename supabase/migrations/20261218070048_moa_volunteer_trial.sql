-- One voluntary 14-day test at the paired MOA station. No face data, official
-- attendance events, badge credentials or payroll inputs go through this API.
create schema moa_trial;
revoke all on schema moa_trial from public, anon, authenticated;
grant usage on schema moa_trial to anon, authenticated;

create table moa_trial.window (
  singleton boolean primary key default true check(singleton),
  device_hash text not null, opened_by uuid not null, opened_at timestamptz not null,
  until_at timestamptz not null, failures integer not null default 0, blocked_until timestamptz
);
create table moa_trial.members (
  id uuid primary key default gen_random_uuid(),
  singleton boolean not null default true references moa_trial.window(singleton) on delete cascade,
  employee uuid not null unique references public.hris_users(id) on delete cascade,
  invited_by uuid not null, invited_at timestamptz not null,
  invite_hash text unique, invite_until timestamptz, consent_at timestamptz,
  activated timestamptz, access_hash text unique,
  check ((activated is null) = (access_hash is null))
);
-- A server share is useless without the non-exportable installation key and
-- the local ciphertext. Revocation destroys the share and cancels all tickets.
create table moa_trial.shares (
  member uuid primary key references moa_trial.members(id) on delete cascade,
  secret text not null default encode(extensions.gen_random_bytes(32),'hex')
);
create table moa_trial.attempts (
  ticket uuid primary key default gen_random_uuid(),
  member uuid not null references moa_trial.members(id) on delete cascade,
  action text not null check(action in ('enroll','in','out')),
  started timestamptz not null, deadline timestamptz not null,
  tries smallint not null default 1 check(tries in (1,2)),
  confirmed timestamptz, closed boolean not null default false
);
create index on moa_trial.attempts(member,started desc);
create unique index moa_one_open on moa_trial.attempts(member) where not closed;
create table moa_trial.history (
  id bigint generated always as identity primary key, occurred_at timestamptz not null default clock_timestamp(),
  event text not null, actor uuid, slot uuid
);
do $$declare t text;begin
  foreach t in array array['window','members','shares','attempts','history'] loop
    execute format('alter table moa_trial.%I enable row level security',t);
  end loop;
end $$;
revoke all on all tables in schema moa_trial from public,anon,authenticated;
revoke all on all sequences in schema moa_trial from public,anon,authenticated;

create function moa_trial.eligible(u public.hris_users) returns boolean language sql stable set search_path='' as $$
 select coalesce(u.business_unit_id='defed16d-7e65-4570-b9f2-183955d143aa' and lower(trim(u.status))='active'
   and lower(trim(coalesce(u.employment_status,''))) in ('regular','probationary','contractual')
   and (u.end_date is null or u.end_date>=(now() at time zone 'Asia/Manila')::date),false)
$$;

create function moa_trial.sweep() returns void language plpgsql security definer set search_path='' as $$
declare d punch_station.moa_pilot; stamp timestamptz;
begin
  select * into strict d from punch_station.moa_pilot where singleton for update;
  stamp:=clock_timestamp();
  delete from moa_trial.window where until_at<=stamp or device_hash is distinct from d.device_hash or coalesce(d.valid_until<=stamp,true);
  if found then insert into moa_trial.history(event) values('expired'); end if;
  with removed as (
    delete from moa_trial.members m
    where (m.activated is null and m.invite_until<=stamp)
      or not exists(select 1 from public.hris_users u where u.id=m.employee and moa_trial.eligible(u))
    returning m.id
  ) insert into moa_trial.history(event,slot) select 'withdrawn',id from removed;
  update moa_trial.attempts set closed=true where not closed and deadline<=stamp;
  delete from moa_trial.history where occurred_at<stamp-interval '30 days';
end $$;

create function moa_trial.on_release() returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from moa_trial.window;
  if found then insert into moa_trial.history(event) values('unpaired'); end if;
  return new;
end $$;
create trigger moa_trial_release after update of device_hash on punch_station.moa_pilot
  for each row when (old.device_hash is distinct from new.device_hash) execute function moa_trial.on_release();

create function moa_trial.manage(p_action text,p_subject uuid,p_confirmed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=public.current_hris_user_id();
  unit_id constant uuid:='defed16d-7e65-4570-b9f2-183955d143aa';
  hr boolean:=coalesce(public.has_active_role('HR Manager') or public.has_active_role('HR Staff'),false);
  d punch_station.moa_pilot; w moa_trial.window; existing moa_trial.members;
  stamp timestamptz; invitation text; slot_id uuid; result jsonb; people jsonb; roster jsonb; events jsonb;
begin
  if actor is null or private.attendance_bu_admin(unit_id) is not true or
     (not hr and p_action is distinct from 'status') then
    raise exception 'Scoped MOA HR access required' using errcode='42501';
  end if;
  select * into strict d from punch_station.moa_pilot where singleton for update;
  perform moa_trial.sweep();
  stamp:=clock_timestamp();
  select * into w from moa_trial.window;
  if p_action='start' then
    if p_confirmed is not true or w.singleton or d.device_hash is null or d.valid_until<=stamp then
      raise exception 'Check pairing and pilot readiness first'; end if;
    insert into moa_trial.window(device_hash,opened_by,opened_at,until_at)
      values(d.device_hash,actor,stamp,least(stamp+interval '14 days',d.valid_until)) returning * into w;
    insert into moa_trial.history(event,actor) values('readiness_confirmed',actor);
  elsif p_action='end' then
    if p_confirmed is not true or w.opened_at is null or w.opened_by is distinct from actor and public.has_active_role('HR Manager') is not true
      then raise exception 'Only the opener or HR manager can end this pilot'; end if;
    delete from moa_trial.window;
    insert into moa_trial.history(event,actor) values('ended',actor);
    w:=null;
  elsif p_action='invite' then
    if p_confirmed is not true or w.opened_at is null or p_subject=actor or public.can_access_hris_user(p_subject) is not true
      or not exists(select 1 from public.hris_users u where u.id=p_subject and moa_trial.eligible(u))
      then raise exception 'Check volunteer eligibility and identity'; end if;
    if (select count(*) from moa_trial.members)>=10 then raise exception 'All ten places are in use'; end if;
    if exists(select 1 from moa_trial.members where employee=p_subject) then raise exception 'Already invited';end if;
    invitation:=lpad(((('x'||encode(extensions.gen_random_bytes(6),'hex'))::bit(48)::bigint)%1000000000000)::text,12,'0');
    insert into moa_trial.members(employee,invited_by,invited_at,invite_hash,invite_until)
      values(p_subject,actor,stamp,punch_station.hash('moa-invite:'||invitation),least(stamp+interval '10 minutes',w.until_at))
      returning id into slot_id;
    insert into moa_trial.history(event,actor,slot) values('invited',actor,slot_id);
  elsif p_action='remove' then
    select * into existing from moa_trial.members where id=p_subject;
    if p_confirmed is not true or existing.id is null or public.can_access_hris_user(existing.employee) is not true
      then raise exception 'Check volunteer access';end if;
    delete from moa_trial.members where id=existing.id;
    insert into moa_trial.history(event,actor,slot) values('erased',actor,existing.id);
  elsif p_action is distinct from 'status' then raise exception 'Unknown pilot action'; end if;

  result:=jsonb_strip_nulls(jsonb_build_object('hr',hr,'paired',coalesce(d.valid_until>stamp,false),
    'until',w.until_at,'canEnd',hr and (actor=w.opened_by or public.has_active_role('HR Manager')),
    'invitation',invitation,'invitedSlot',slot_id));
  if not hr or w.opened_at is null then return result; end if;
  select jsonb_agg(jsonb_build_object('id',u.id,'name',u.full_name,'code',u.employee_id) order by u.full_name)
    into people from public.hris_users u where u.business_unit_id=unit_id and u.id<>actor and moa_trial.eligible(u)
    and not exists(select 1 from moa_trial.members m where m.employee=u.id) and public.can_access_hris_user(u.id);
  select jsonb_agg(jsonb_build_object('id',m.id,'name',u.full_name,'code',u.employee_id,'activated',m.activated,
    'pendingUntil',m.invite_until,'inProgress',m.invite_hash is null and m.activated is null) order by m.invited_at desc)
    into roster from moa_trial.members m join public.hris_users u on u.id=m.employee where public.can_access_hris_user(u.id);
  select jsonb_agg(e.row order by e.stamp desc) into events from (
    select a.started stamp,jsonb_build_object('name',u.full_name,'action',a.action,'started',a.started,
      'confirmed',a.confirmed,'tries',a.tries,'closed',a.closed) as row
    from moa_trial.attempts a join moa_trial.members m on m.id=a.member join public.hris_users u on u.id=m.employee
    where public.can_access_hris_user(u.id) order by a.started desc limit 100
  ) e;
  return result||jsonb_build_object('people',coalesce(people,'[]'),'members',coalesce(roster,'[]'),
    'events',coalesce(events,'[]'),'remaining',10-(select count(*) from moa_trial.members));
end $$;

-- Only a paired installation can reach the pilot. A slot is an opaque, rotating
-- identifier, never an employee ID. Tickets authorize just one simulated action.
create function moa_trial.kiosk(p_key text,p_action text,p_code text,p_ticket uuid,p_consent boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  d punch_station.moa_pilot; w moa_trial.window; m moa_trial.members; a moa_trial.attempts;
  stamp timestamptz; share text; test_id text; next_action text;
  denied constant jsonb:='{"ok":false}'::jsonb;
begin
  if p_key is null or length(p_key)<>64 or p_key!~'^[0-9a-f]{64}$' then return denied;end if;
  select * into d from punch_station.moa_pilot where singleton and valid_until>clock_timestamp()
    and device_hash=punch_station.hash('moa-install:'||p_key) for update;
  if not found then return denied; end if;
  perform moa_trial.sweep();
  select * into w from moa_trial.window;
  stamp:=clock_timestamp();
  if w.opened_at is null or w.until_at<=stamp or d.valid_until<=stamp then return denied; end if;
  if p_action='status' then
    return jsonb_build_object('ok',true,'until',w.until_at,'slots',
       coalesce((select jsonb_agg(id) from moa_trial.members where consent_at is not null),'[]'));
  end if;
  if p_action in ('enroll','punch') then
    if p_consent is not true or w.blocked_until>stamp or p_code is null or length(p_code)>12 then return denied;end if;
    if p_action='enroll' and p_code~'^[0-9]{12}$' then
      select * into m from moa_trial.members where invite_hash=punch_station.hash('moa-invite:'||p_code)
        and activated is null and invite_until>stamp;
    elsif p_action='punch' and p_code~'^[0-9]{8}$' then
      select * into m from moa_trial.members where access_hash=punch_station.hash('moa-test-id:'||p_code)
        and activated is not null;
    end if;
    if m.id is null then
      update moa_trial.window set failures=(failures+1)%5,
        blocked_until=case when failures>=4 then stamp+interval '1 minute' end;
      return denied;
    end if;
    update moa_trial.window set failures=0,blocked_until=null;
    if p_action='enroll' then
      update moa_trial.members set invite_hash=null,consent_at=stamp,invite_until=least(stamp+interval '5 minutes',w.until_at) where id=m.id;
      insert into moa_trial.shares(member) values(m.id);
      next_action:='enroll';
    else
      select case when action='in' then 'out' else 'in' end into next_action from moa_trial.attempts
        where member=m.id and confirmed is not null and action<>'enroll' order by confirmed desc limit 1;
      next_action:=coalesce(next_action,'in');
    end if;
    update moa_trial.attempts set closed=true where member=m.id and not closed;
    insert into moa_trial.attempts(member,action,started,deadline) values(m.id,next_action,stamp,least(stamp+interval '5 minutes',w.until_at)) returning * into a;
    select secret into strict share from moa_trial.shares where member=m.id;
    return jsonb_build_object('ok',true,'slot',m.id,'share',share,'ticket',a.ticket,'action',a.action,'until',w.until_at);
  end if;
  select * into a from moa_trial.attempts where ticket=p_ticket and not closed and deadline>stamp;
  if not found then return denied; end if;
  if p_action='retry' and a.tries=1 then
    update moa_trial.attempts set tries=2 where ticket=p_ticket;
    return jsonb_build_object('ok',true);
  elsif p_action='cancel' then
    update moa_trial.attempts set closed=true where ticket=p_ticket;
    if a.action='enroll' then delete from moa_trial.members where id=a.member;end if;
    return jsonb_build_object('ok',true);
  elsif p_action='confirm' then
    if a.action='enroll' then
      loop
        test_id:=lpad(((('x'||encode(extensions.gen_random_bytes(4),'hex'))::bit(32)::bigint)%100000000)::text,8,'0');
        exit when not exists(select 1 from moa_trial.members where access_hash=punch_station.hash('moa-test-id:'||test_id));
      end loop;
      update moa_trial.members set activated=stamp,invite_until=null,
        access_hash=punch_station.hash('moa-test-id:'||test_id) where id=a.member and activated is null and consent_at is not null;
      if not found then return denied;end if;
      insert into moa_trial.history(event,slot) values('enrolled',a.member);
    end if;
    update moa_trial.attempts set confirmed=stamp,closed=true where ticket=p_ticket;
    return jsonb_strip_nulls(jsonb_build_object('ok',true,'action',a.action,'testId',test_id,'recorded',stamp));
  end if;
  return denied;
end $$;
revoke execute on all functions in schema moa_trial from public, anon, authenticated;
grant execute on function moa_trial.manage(text,uuid,boolean) to authenticated;
grant execute on function moa_trial.kiosk(text,text,text,uuid,boolean) to anon;

create function public.moa_volunteer_hr(p_action text default 'status',p_subject uuid default null,p_confirmed boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
  select moa_trial.manage(p_action,p_subject,p_confirmed)
$$;
create function public.moa_volunteer_station(p_key text,p_action text,p_code text default null,p_ticket uuid default null,p_consent boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
  select moa_trial.kiosk(p_key,p_action,p_code,p_ticket,p_consent)
$$;
revoke all on function public.moa_volunteer_hr(text,uuid,boolean), public.moa_volunteer_station(text,text,text,uuid,boolean) from public,anon,authenticated;
grant execute on function public.moa_volunteer_hr(text,uuid,boolean) to authenticated;
grant execute on function public.moa_volunteer_station(text,text,text,uuid,boolean) to anon;
-- No background messages or attendance mutations. Recheck eligibility on every
-- request as well, including new punches and final confirmations.
select cron.schedule('moa-volunteer-expiry','* * * * *','select moa_trial.sweep()');
notify pgrst,'reload schema';
