-- Phase 7. The face-only trial stays separate from official attendance and pay.
-- Each window has its own concurrency token and an independently latched hold.
alter table moa_trial.window
  add column daily_revision uuid not null default gen_random_uuid(),
  add column paused boolean not null default false;

-- Append-only while the pilot exists. Only numeric site observations and
-- operator actions, never photos, face scores, attendee identifiers or prose.
create table moa_trial.daily_log (
  id bigint generated always as identity primary key,
  singleton boolean not null default true references moa_trial.window(singleton) on delete cascade,
  revision uuid not null unique,
  recorded_at timestamptz not null,
  actor uuid not null,
  action text not null check (action in ('save','pause','resume')),
  day date,
  observations jsonb,
  paused boolean not null,
  investigated boolean not null,
  check ((action='save')=(day is not null) and (action='save')=(observations is not null)),
  check ((action='resume')=investigated)
);
alter table moa_trial.daily_log enable row level security;
revoke all on moa_trial.daily_log, moa_trial.daily_log_id_seq from public,anon,authenticated;
create index on moa_trial.daily_log (day,id desc) where day is not null;

-- Preserve all existing scope, pairing, consent, withdrawal, and cleanup checks.
-- The previous entry points are now internal. The device row serializes these
-- calls with the pause transaction, including an already-issued confirmation.
alter function moa_trial.manage(text,uuid,boolean) rename to manage_before_daily;
alter function moa_trial.kiosk(text,text,text,uuid,boolean) rename to kiosk_before_daily;
revoke all on function moa_trial.manage_before_daily(text,uuid,boolean),
  moa_trial.kiosk_before_daily(text,text,text,uuid,boolean) from public,anon,authenticated;

create function moa_trial.manage(p_action text,p_subject uuid,p_confirmed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare response jsonb; held boolean;
begin
  -- manage_before_daily checks permission, locks the device and sweeps the
  -- window. A paused invitation rolls back atomically without releasing a code.
  response:=moa_trial.manage_before_daily(p_action,p_subject,p_confirmed);
  held:=exists(select 1 from moa_trial.window where paused);
  if held and p_action='invite' then raise exception 'Pilot paused. No invitation issued.'; end if;
  return response||jsonb_build_object('paused',held,'asOf',clock_timestamp());
end $$;

create function moa_trial.kiosk(p_key text,p_action text,p_code text,p_ticket uuid,p_consent boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare state jsonb; held boolean;
begin
  if p_action='cancel' then
    return moa_trial.kiosk_before_daily(p_key,p_action,p_code,p_ticket,p_consent);
  end if;
  -- Validate and lock through the existing status path, including expiry and
  -- eligibility cleanup. Retain authorized slots so a hold cannot purge them.
  state:=moa_trial.kiosk_before_daily(p_key,'status',null,null,false);
  if state->>'ok' is distinct from 'true' then return state; end if;
  held:=exists(select 1 from moa_trial.window where paused);
  if p_action='status' then return state||jsonb_build_object('paused',held); end if;
  if held then return '{"ok":false,"paused":true}'::jsonb; end if;
  return moa_trial.kiosk_before_daily(p_key,p_action,p_code,p_ticket,p_consent);
end $$;

create or replace function public.moa_volunteer_hr(p_action text default 'status',p_subject uuid default null,p_confirmed boolean default false)
returns jsonb language sql security invoker set search_path=''
begin atomic select moa_trial.manage(p_action,p_subject,p_confirmed);end;
create or replace function public.moa_volunteer_station(p_key text,p_action text,p_code text default null,p_ticket uuid default null,p_consent boolean default false)
returns jsonb language sql security invoker set search_path=''
begin atomic select moa_trial.kiosk(p_key,p_action,p_code,p_ticket,p_consent);end;

revoke all on function moa_trial.manage(text,uuid,boolean),moa_trial.kiosk(text,text,text,uuid,boolean),
  public.moa_volunteer_hr(text,uuid,boolean),public.moa_volunteer_station(text,text,text,uuid,boolean)
  from public,anon,authenticated;
grant execute on function moa_trial.manage(text,uuid,boolean),public.moa_volunteer_hr(text,uuid,boolean) to authenticated;
grant execute on function moa_trial.kiosk(text,text,text,uuid,boolean),public.moa_volunteer_station(text,text,text,uuid,boolean) to anon;

create function moa_trial.daily(p_action text,p_day date,p_values jsonb,p_revision text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  bu constant uuid:='defed16d-7e65-4570-b9f2-183955d143aa';
  actor_id uuid:=public.current_hris_user_id();
  manager boolean:=coalesce(public.has_active_role('HR Manager'),false);
  can_pay boolean; can_resume boolean;
  stamp timestamptz; first_day date; today date; w moa_trial.window;
  empty_observations constant jsonb:='{"queueMax":null,"missing":null,"duplicates":null,"payroll":null,
    "wrongTests":null,"wrongAccepted":null,"replayTests":null,"replayAccepted":null,"escapes":null}';
  previous jsonb; updated jsonb; k text; v jsonb; n numeric;
  hold boolean; days jsonb;
begin
  if actor_id is null or private.attendance_bu_admin(bu) is not true
     or (manager or public.has_active_role('HR Staff')) is not true then
    raise exception 'Scoped MOA HR access required' using errcode='42501';
  end if;
  if p_action is null or p_action not in ('status','save','pause','resume')
    or (p_action='save')<>(p_day is not null)
    or (p_action in ('status','pause') and p_values is not null)
    or (p_action='resume' and p_values is distinct from '{"investigated":true}'::jsonb)
    then raise exception 'Invalid daily review action or confirmation'; end if;

  can_pay:=exists(select 1 from public.payroll_access_scopes s
    where s.kind='business_unit' and s.business_unit_id=bu and private.payroll_time_permission(s.id,'view') is true);
  if p_action<>'status' then
    perform 1 from punch_station.moa_pilot where singleton for update;
  end if;
  stamp:=clock_timestamp();
  select win.* into w from moa_trial.window win join punch_station.moa_pilot d
    on d.singleton=win.singleton and d.device_hash=win.device_hash
    where win.opened_at<=stamp and win.until_at>stamp and d.valid_until>stamp;
  if not found then
    if p_action<>'status' then raise exception 'No active pilot';end if;
    return jsonb_build_object('asOf',stamp,'openedAt',null,'until',null,'revision','',
      'paused',false,'canResume',false,'canReviewPay',can_pay,'days','[]'::jsonb);
  end if;
  can_resume:=manager or w.opened_by=actor_id;
  first_day:=(w.opened_at at time zone 'Asia/Manila')::date;
  today:=(stamp at time zone 'Asia/Manila')::date;

  if p_action<>'status' then
    if p_revision is distinct from w.daily_revision::text then
      raise exception 'Pilot changed. Refresh before saving.';
    end if;
    hold:=w.paused;
    if p_action='save' then
      if p_day not between first_day and today or jsonb_typeof(p_values) is distinct from 'object' or p_values='{}'::jsonb
        then raise exception 'Invalid review day or measurements';end if;
      if p_values ? 'payroll' and not can_pay then
        raise exception 'MOA Timekeeping view access required' using errcode='42501';
      end if;
      select observations into previous from moa_trial.daily_log where day=p_day order by id desc limit 1;
      previous:=coalesce(previous,empty_observations);
      updated:=previous;
      for k,v in select key,value from jsonb_each(p_values) loop
        if not (empty_observations ? k) or jsonb_typeof(v) not in ('number','null')
          then raise exception 'Invalid measurement'; end if;
        if v<>'null'::jsonb then
          n:=v::text::numeric;
          if n<0 or n>9999 or n<>trunc(n) then raise exception 'Invalid measurement';end if;
          v:=to_jsonb(n::integer);
        end if;
        updated:=jsonb_set(updated,array[k],v);
      end loop;
      foreach k in array array['wrong','replay'] loop
        if updated->>(k||'Accepted') is not null and
          (coalesce((updated->>(k||'Tests'))::integer,0)<1 or
           (updated->>(k||'Accepted'))::integer>(updated->>(k||'Tests'))::integer)
          then raise exception 'Check accepted and total tests';end if;
      end loop;
      -- Never erase a past incident just to resume. Further incidents latch
      -- a fresh hold. Editing a value downward never clears an existing hold.
      foreach k in array array['wrongAccepted','replayAccepted','escapes','payroll'] loop
        if (updated->>k)::integer>coalesce((previous->>k)::integer,0) then hold:=true;end if;
      end loop;
    elsif p_action='pause' then
      if w.paused then raise exception 'Pilot already paused';end if;
      hold:=true;
    else
      if not can_resume then raise exception 'Only the opener or HR manager can resume' using errcode='42501';end if;
      if not w.paused then raise exception 'Pilot is already running';end if;
      hold:=false;
    end if;

    if hold and not w.paused then
      -- A pre-pause match cannot be reused after an investigation.
      update moa_trial.attempts set closed=true where not closed;
      -- Revoke unfinished enrollment shares. An untouched invitation may still
      -- be used before its deadline after resumption. Never remove live profiles.
      delete from moa_trial.members where activated is null and consent_at is not null;
    end if;
    update moa_trial.window set daily_revision=gen_random_uuid(),paused=hold
      where singleton and daily_revision=w.daily_revision and until_at>clock_timestamp() returning * into w;
    if not found then raise exception 'Pilot changed. Refresh before saving.';end if;
    insert into moa_trial.daily_log(revision,recorded_at,actor,action,day,observations,paused,investigated)
      values(w.daily_revision,stamp,actor_id,p_action,p_day,updated,hold,p_action='resume');
  end if;

  -- Group by first attempt, including a confirmation after midnight. Use all
  -- scoped actions, not the latest 100 in the HR activity list. Unfinished
  -- tickets remain pending only until their server deadline.
  with scoped as (
    select (a.started at time zone 'Asia/Manila')::date as day,a.started,a.confirmed,a.tries,
      (a.closed and a.confirmed is not null and a.confirmed between a.started and stamp and a.confirmed<a.deadline) done,
      (not a.closed and a.confirmed is null and a.deadline>stamp) pending
    from moa_trial.attempts a join moa_trial.members m on m.id=a.member
    join public.hris_users u on u.id=m.employee
    where m.consent_at<=m.activated and moa_trial.eligible(u) and public.can_access_hris_user(u.id)
      and a.action in ('in','out') and a.started between greatest(w.opened_at,m.activated) and stamp
  ), summaries as (
    select day,count(*) filter(where done) completed,count(*) filter(where not done and not pending) incomplete,
      count(*) filter(where pending) in_progress,count(*) filter(where tries=2) retried,
      sum(extract(epoch from (confirmed-started))) filter(where done) total_seconds
    from scoped group by day
  ), dates as (select first_day+i as day from generate_series(0,today-first_day) i)
  select jsonb_agg(jsonb_build_object('date',d.day,'completed',coalesce(s.completed,0),
    'incomplete',coalesce(s.incomplete,0),'inProgress',coalesce(s.in_progress,0),'retried',coalesce(s.retried,0),
    'totalSeconds',coalesce(s.total_seconds,0),'updatedAt',l.recorded_at,
    'observations',coalesce(l.observations,empty_observations)||
      case when can_pay then '{}'::jsonb else '{"payroll":null}'::jsonb end) order by d.day)
  into days from dates d left join summaries s using(day) left join lateral (
    select observations,recorded_at from moa_trial.daily_log where day=d.day order by id desc limit 1
  ) l on true;
  -- A read does not lock the device or delay a volunteer. Reject a result
  -- if another HR action changed or closed its window while it was loading.
  if not exists(select 1 from moa_trial.window win join punch_station.moa_pilot d
      on d.singleton=win.singleton and d.device_hash=win.device_hash
      where win.daily_revision=w.daily_revision and win.until_at>clock_timestamp() and d.valid_until>clock_timestamp())
    then raise exception 'Pilot changed. Refresh.';end if;
  return jsonb_build_object('asOf',stamp,'openedAt',w.opened_at,'until',w.until_at,'revision',w.daily_revision,
    'paused',w.paused,'canResume',can_resume,'canReviewPay',can_pay,'days',days);
end $$;

create function public.moa_pilot_daily(p_action text default 'status',p_day date default null,
    p_values jsonb default null,p_revision text default null)
returns jsonb language sql security invoker set search_path=''
begin atomic select moa_trial.daily(p_action,p_day,p_values,p_revision);end;
revoke all on function moa_trial.daily(text,date,jsonb,text),public.moa_pilot_daily(text,date,jsonb,text) from public,anon,authenticated;
grant execute on function moa_trial.daily(text,date,jsonb,text),public.moa_pilot_daily(text,date,jsonb,text) to authenticated;
notify pgrst,'reload schema';
