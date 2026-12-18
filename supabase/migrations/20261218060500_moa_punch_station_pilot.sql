-- A test pairing never grants a live attendance device token. No employee or face input.
create table punch_station.moa_pilot (
  singleton boolean primary key default true check (singleton),
  revision uuid not null default gen_random_uuid(),
  setup_hash text,
  setup_until timestamptz,
  device_hash text,
  valid_until timestamptz,
  check ((setup_hash is null) = (setup_until is null)),
  check ((device_hash is null) = (valid_until is null))
);
create table punch_station.moa_pilot_log (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default clock_timestamp(),
  event text not null check(event in ('issue','claim','release','renew')),
  actor uuid,
  revision uuid not null
);
alter table punch_station.moa_pilot enable row level security;
alter table punch_station.moa_pilot_log enable row level security;
revoke all on punch_station.moa_pilot, punch_station.moa_pilot_log from public,anon,authenticated;
insert into punch_station.moa_pilot(singleton) values(true);

create function public.moa_pilot_admin(p_action text default 'status',p_revision uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r punch_station.moa_pilot;
  actor_id uuid:=public.current_hris_user_id();
  -- Existing business unit Gootopia - SM MOA. A rename must not change scope.
  unit_id constant uuid:='defed16d-7e65-4570-b9f2-183955d143aa';
  code text;
  stamped timestamptz;
begin
  if actor_id is null or private.attendance_bu_admin(unit_id) is not true then
    raise exception 'MOA attendance administrator access required' using errcode='42501';
  end if;
  if p_action='status' then
    select * into strict r from punch_station.moa_pilot where singleton;
  else
    select * into strict r from punch_station.moa_pilot where singleton for update;
    if p_revision is distinct from r.revision then raise exception 'Setup changed. Refresh and try again.'; end if;
    stamped:=clock_timestamp();
    if p_action='issue' then
      if r.valid_until>stamped then raise exception 'A test iPad is already paired.'; end if;
      code:=upper(encode(extensions.gen_random_bytes(8),'hex'));
      r.setup_hash:=punch_station.hash('moa-code:'||code);
      r.setup_until:=stamped+interval '10 minutes';
      r.device_hash:=null;
      r.valid_until:=null;
    elsif p_action='renew' then
      if r.device_hash is null or r.valid_until<=stamped then raise exception 'Pair this iPad again.'; end if;
      r.valid_until:=stamped+interval '30 days';
    elsif p_action='release' then
      r.device_hash:=null;
      r.valid_until:=null;
      r.setup_hash:=null;
      r.setup_until:=null;
    else
      raise exception 'Unsupported setup action';
    end if;
    r.revision:=gen_random_uuid();
    update punch_station.moa_pilot set setup_hash=r.setup_hash,setup_until=r.setup_until,
      device_hash=r.device_hash,valid_until=r.valid_until,revision=r.revision where singleton;
    insert into punch_station.moa_pilot_log(event,actor,revision) values(p_action,actor_id,r.revision);
  end if;
  return jsonb_strip_nulls(jsonb_build_object('revision',r.revision,'code',code,
    'expires',case when r.valid_until>clock_timestamp() then r.valid_until end,
    'pendingUntil',case when r.setup_until>clock_timestamp() then r.setup_until end));
end $$;

-- A high-entropy code can be redeemed once, atomically. The installation creates
-- its own random credential before redemption so a lost response is recoverable.
create function public.moa_pilot_check(p_key text,p_code text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  digest text;
  expires timestamptz;
  new_revision uuid;
begin
  if p_key is null or length(p_key)<>64 or p_key!~'^[a-f0-9]{64}$' then
    return jsonb_build_object('active',false);
  end if;
  digest:=punch_station.hash('moa-install:'||p_key);
  if p_code is not null then
    if length(p_code)<>16 or p_code!~'^[A-F0-9]{16}$' then return jsonb_build_object('active',false); end if;
    update punch_station.moa_pilot set device_hash=digest, valid_until=clock_timestamp()+interval '30 days',
      setup_hash=null,setup_until=null,revision=gen_random_uuid()
      where singleton and setup_hash=punch_station.hash('moa-code:'||p_code)
        and setup_until>clock_timestamp() and device_hash is null
      returning valid_until,revision into expires,new_revision;
    if found then
      insert into punch_station.moa_pilot_log(event,revision) values('claim',new_revision);
    end if;
  else
    select valid_until into expires from punch_station.moa_pilot
      where singleton and device_hash=digest and valid_until>clock_timestamp();
  end if;
  if expires is null then return jsonb_build_object('active',false);end if;
  return jsonb_build_object('active',true,'expires',expires,'serverTime',clock_timestamp());
end $$;
revoke all on function public.moa_pilot_admin(text,uuid),public.moa_pilot_check(text,text) from public,anon,authenticated;
grant execute on function public.moa_pilot_admin(text,uuid) to authenticated;
grant execute on function public.moa_pilot_check(text,text) to anon;
notify pgrst, 'reload schema';
