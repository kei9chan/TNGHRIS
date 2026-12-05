-- Anonymous intake, Board-only review and two-minute escalation.
create schema theft;
revoke all on schema theft from public, anon, authenticated;
grant usage on schema theft to anon, authenticated;

create table theft.routing (
  singleton boolean primary key default true check(singleton),
  primary_id uuid not null references public.hris_users(id)
);
create table theft.reports (
  id uuid primary key default gen_random_uuid(),
  claim_digest text not null unique check(claim_digest ~ '^[a-f0-9]{64}$'),
  fingerprint bytea not null,
  unit_id uuid not null references public.business_units(id),
  timing text not null check(timing in ('live','earlier')),
  location text not null check(length(location) between 1 and 160),
  observation text not null check(length(observation) between 1 and 3000),
  observed_when text check(length(observed_when) between 1 and 160),
  check ((timing='earlier')=(observed_when is not null)),
  received_at timestamptz not null default now(),
  primary_id uuid references public.hris_users(id),
  acknowledged_by uuid references public.hris_users(id),
  acknowledged_at timestamptz,
  escalated_at timestamptz,
  check ((acknowledged_by is null)=(acknowledged_at is null))
);
create index theft_reports_unit_received on theft.reports(unit_id,received_at desc,id desc);
create index theft_reports_due on theft.reports(received_at)
  where timing='live' and acknowledged_at is null and escalated_at is null;
create table theft.photos (
  report_id uuid primary key references theft.reports(id),
  jpeg bytea not null check(octet_length(jpeg) between 4 and 512000)
);
-- Short-lived counters have no reference to the reports or their claim codes.
create table theft.rate_limits (
  bucket text primary key, hits integer not null, expires_at timestamptz not null
);
alter table theft.routing enable row level security;
alter table theft.reports enable row level security;
alter table theft.photos enable row level security;
alter table theft.rate_limits enable row level security;
revoke all on all tables in schema theft from public,anon,authenticated;

create function theft.is_bod(employee uuid, unit uuid) returns boolean
language sql stable set search_path='' as $$
  select operations_private.role_unit(employee,unit,array['Board of Director'])
$$;

create function theft.units() returns table(id uuid,name text)
language sql stable security definer set search_path='' as $$
  select b.id,b.name::text from public.business_units b where private.business_unit_operating(b.id) order by b.name
$$;

create function theft.alert(report theft.reports,recipient uuid) returns uuid
language plpgsql set search_path='' as $$
declare
  notice uuid;
  job uuid;
  path text := '/operations?view=BOD%20Report%20Inbox&unit='||report.unit_id::text||'&report='||report.id::text;
begin
  if not theft.is_bod(recipient,report.unit_id) then return null; end if;
  insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
    values(recipient::text,'info','Live report awaiting BOD review','Open the private BOD inbox to acknowledge.',
           path,report.id::text,'theft-live:'||report.id::text)
    on conflict(user_id,dedupe_key) do nothing returning id into notice;
  if notice is null then return null; end if;
  -- Upgrade any general notification queued by the existing notification trigger.
  -- A connected duty recipient also gets this urgent category in approvals-only mode.
  insert into telegram_private.jobs(user_id,chat_id,kind,category,event_key,entity_id,path,payload)
    select recipient,a.chat_id,'notification','theft_live','notification:'||notice::text,report.id,path,'{}'::jsonb
    from telegram_private.accounts a where a.user_id=recipient and a.chat_id>0
    on conflict(user_id,event_key) do update set category=excluded.category,path=excluded.path,
      entity_id=excluded.entity_id,payload=excluded.payload
    returning id into job;
  return job;
end $$;

create function theft.alert_backups(report theft.reports) returns void
language plpgsql set search_path='' as $$
declare recipient uuid;
begin
  for recipient in select distinct r.user_id from public.user_roles r
    where r.is_active and r.role_id='Board of Director' and r.user_id is distinct from report.primary_id
      and theft.is_bod(r.user_id,report.unit_id)
  loop perform theft.alert(report,recipient); end loop;
  update theft.reports set escalated_at=now() where id=report.id;
end $$;

create function theft.tick() returns void language plpgsql security definer set search_path='' as $$
declare r theft.reports;
begin
  for r in select * from theft.reports where timing='live' and acknowledged_at is null and escalated_at is null
    and received_at<=now()-interval '2 minutes' order by received_at limit 100 for update skip locked
  loop perform theft.alert_backups(r); end loop;
  delete from theft.rate_limits where expires_at<=now();
end $$;

-- Use the running HRIS dispatch schedule. Keep every existing notification workflow.
alter function telegram_private.schedule_alerts() rename to schedule_alerts_before_theft;
create function telegram_private.schedule_alerts() returns void language plpgsql security definer set search_path='' as $$
begin
  perform telegram_private.schedule_alerts_before_theft();
  perform theft.tick();
end $$;
alter function telegram_private.deliverable(telegram_private.jobs) rename to deliverable_before_theft;
create function telegram_private.deliverable(j telegram_private.jobs) returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  if j.category='theft_live' then
    return exists(select 1 from theft.reports r join telegram_private.accounts a
      on a.user_id=j.user_id and a.chat_id=j.chat_id and a.chat_id>0
      where r.id=j.entity_id and r.timing='live' and r.acknowledged_at is null and theft.is_bod(j.user_id,r.unit_id)
        and (j.user_id=r.primary_id or r.escalated_at is not null));
  end if;
  return telegram_private.deliverable_before_theft(j);
end $$;
revoke all on function telegram_private.schedule_alerts(),telegram_private.deliverable(telegram_private.jobs) from public,anon,authenticated;

create function theft.accept_signed(p_time bigint,p_nonce uuid,p_payload text,p_signature text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  secret text;
  args jsonb;
  unit uuid;
  route uuid;
  timing text;
  place text;
  seen text;
  observed text;
  digest text;
  rate_key text;
  photo bytea;
  fingerprint bytea;
  report theft.reports;
  job uuid;
  hits integer;
begin
  if p_time is null or abs(extract(epoch from clock_timestamp())-p_time::numeric)>120 or p_nonce is null
    or p_signature is null or p_signature !~ '^[a-f0-9]{64}$' or p_payload is null or octet_length(p_payload)>710000 then
    raise exception 'Unauthorized submission' using errcode='42501';
  end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name='tng_phone_push_signing';
  if secret is null or encode(extensions.hmac(convert_to(p_time::text||E'\n'||p_nonce::text||E'\ntheft:intake\n'||p_payload,'UTF8'),
    convert_to(secret,'UTF8'),'sha256'),'hex') is distinct from p_signature then
    raise exception 'Unauthorized submission' using errcode='42501';
  end if;
  args:=p_payload::jsonb;
  unit:=(args->>'unit')::uuid; timing:=args->>'timing'; place:=trim(args->>'location'); seen:=trim(args->>'observation');
  observed:=nullif(trim(args->>'when'),''); digest:=args->>'claim_digest'; rate_key:=args->>'bucket';
  if unit is null or timing is null or timing not in ('earlier','live') or coalesce(length(place),0) not between 1 and 160
    or coalesce(length(seen),0) not between 1 and 3000 or (timing='earlier')<>(observed is not null) or length(observed)>160
    or coalesce(digest,'') !~ '^[a-f0-9]{64}$' or coalesce(rate_key,'') !~ '^[a-f0-9]{64}$'
  then raise exception 'Check the business unit, location and report details' using errcode='22023'; end if;

  fingerprint:=sha256(convert_to((args-'bucket')::text,'UTF8'));
  -- Serialize retries for this private receipt, including concurrent requests.
  perform pg_advisory_xact_lock(hashtextextended(digest,119));
  select * into report from theft.reports where claim_digest=digest;
  if found then
    if report.fingerprint is distinct from fingerprint then raise exception 'This claim code already belongs to a submitted report' using errcode='23505'; end if;
    return jsonb_build_object('received_at',report.received_at);
  end if;
  if not exists(select 1 from public.business_units where id=unit and private.business_unit_operating(id)) then
    raise exception 'Select an active business unit' using errcode='22023';
  end if;
  insert into theft.rate_limits as l(bucket,hits,expires_at) values(rate_key,1,now()+interval '11 minutes')
    on conflict(bucket) do update set hits=l.hits+1 returning l.hits into hits;
  if hits>20 then raise exception 'Too many reports in a short period. Please try again shortly.' using errcode='P0429'; end if;
  if args->>'photo' is not null then
    if length(args->>'photo') not between 8 and 682668 then raise exception 'Photo exceeds 500 KB' using errcode='22023'; end if;
    photo:=decode(args->>'photo','base64');
    if octet_length(photo) not between 4 and 512000 or substring(photo from 1 for 2)<>decode('ffd8','hex')
      or substring(photo from octet_length(photo)-1 for 2)<>decode('ffd9','hex') then raise exception 'Choose a JPEG photo' using errcode='22023'; end if;
  end if;
  select primary_id into route from theft.routing where theft.is_bod(primary_id,unit);
  insert into theft.reports(claim_digest,fingerprint,unit_id,timing,location,observation,observed_when,primary_id)
    values(digest,fingerprint,unit,timing,place,seen,observed,route) returning * into report;
  if photo is not null then insert into theft.photos values(report.id,photo); end if;
  if timing='live' then
    if route is null then perform theft.alert_backups(report); else job:=theft.alert(report,route); end if;
  end if;
  return jsonb_build_object('received_at',report.received_at,'job',job);
end $$;

create function theft.inbox(p_unit uuid,p_before timestamptz,p_before_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=operations_private.actor(); result jsonb;
begin
  if not exists(select 1 from public.business_units b where (p_unit is null or b.id=p_unit) and theft.is_bod(actor,b.id)) then
    raise exception 'Board access required for this business unit' using errcode='42501'; end if;
  select coalesce(jsonb_agg(to_jsonb(q) order by received_at desc,id desc),'[]'::jsonb) into result from (
    select r.id,b.name as unit_name,r.timing,r.location,r.received_at,r.acknowledged_at,r.escalated_at
    from theft.reports r join public.business_units b on b.id=r.unit_id
    where (p_unit is null or r.unit_id=p_unit) and theft.is_bod(actor,r.unit_id)
      and (p_before is null or (r.received_at,r.id)<(p_before,p_before_id))
    order by r.received_at desc,r.id desc limit 40
  ) q;
  return result;
end $$;
create function theft.detail(p_id uuid,p_ack boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=operations_private.actor(); result jsonb;
begin
  if not exists(select 1 from theft.reports r where r.id=p_id and theft.is_bod(actor,r.unit_id)) then
    raise exception 'Report unavailable' using errcode='42501'; end if;
  if p_ack then
    update theft.reports r set acknowledged_by=actor,acknowledged_at=now()
    where r.id=p_id and r.acknowledged_at is null and theft.is_bod(actor,r.unit_id);
  end if;
  select jsonb_build_object('id',r.id,'unit_name',b.name,'timing',r.timing,'location',r.location,'observation',r.observation,
    'observed_when',r.observed_when,'received_at',r.received_at,'acknowledged_at',r.acknowledged_at,'acknowledged_by',h.full_name,
    'escalated_at',r.escalated_at,'photo',replace(encode(p.jpeg,'base64'),chr(10),''))
    into result from theft.reports r join public.business_units b on b.id=r.unit_id
    left join public.hris_users h on h.id=r.acknowledged_by left join theft.photos p on p.report_id=r.id
    where r.id=p_id and theft.is_bod(actor,r.unit_id);
  return result;
end $$;

create function public.theft_intake_units() returns table(id uuid,name text)
language sql stable security invoker set search_path='' as $$select * from theft.units()$$;
create function public.theft_intake_submit(p_time bigint,p_nonce uuid,p_payload text,p_signature text) returns jsonb
language sql security invoker set search_path='' as $$select theft.accept_signed(p_time,p_nonce,p_payload,p_signature)$$;
create function public.theft_bod_inbox(p_unit uuid,p_before timestamptz,p_before_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$select theft.inbox(p_unit,p_before,p_before_id)$$;
create function public.theft_bod_report(p_id uuid,p_ack boolean) returns jsonb
language sql security invoker set search_path='' as $$select theft.detail(p_id,p_ack)$$;

revoke all on all functions in schema theft from public,anon,authenticated;
revoke all on function public.theft_intake_units(),public.theft_intake_submit(bigint,uuid,text,text),
  public.theft_bod_inbox(uuid,timestamptz,uuid),public.theft_bod_report(uuid,boolean) from public,anon,authenticated;
grant execute on function public.theft_intake_units(),theft.units(),
  public.theft_intake_submit(bigint,uuid,text,text),theft.accept_signed(bigint,uuid,text,text) to anon;
grant execute on function public.theft_bod_inbox(uuid,timestamptz,uuid),theft.inbox(uuid,timestamptz,uuid),
  public.theft_bod_report(uuid,boolean),theft.detail(uuid,boolean) to authenticated;

-- Keep live alerts urgent when the recipient changes personal notification preferences.
do $routing$
declare definition text; revised text;
begin
  definition:=pg_get_functiondef('public.telegram_alert_mode(text)'::regprocedure);
  revised:=replace(definition,'category not in(''oncall'',''approval_digest'',''guest_manager_request'')',
    'category not in(''oncall'',''approval_digest'',''guest_manager_request'',''theft_live'')');
  if revised=definition then raise exception 'Review the current Telegram preference categories before applying'; end if;
  execute revised;
  definition:=pg_get_functiondef('telegram_private.worker_before_stock86(bigint,uuid,text,text,text)'::regprocedure);
  revised:=replace(definition,'when q.category in(''oncall'',''guest_manager_request'') then 1',
    'when q.category in(''oncall'',''guest_manager_request'',''theft_live'') then 1');
  if revised=definition then raise exception 'Review the current urgent Telegram queue before applying'; end if;
  execute revised;
end $routing$;
