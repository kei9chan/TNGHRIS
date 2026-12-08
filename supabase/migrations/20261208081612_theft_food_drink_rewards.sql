-- Eligibility is attached to a business unit ID so a future rename preserves its offer.
create table theft.food_drink_units (unit_id uuid primary key references public.business_units(id));
alter table theft.food_drink_units enable row level security;
revoke all on theft.food_drink_units from public, anon, authenticated;
insert into theft.food_drink_units(unit_id)
  select id from public.business_units where lower(btrim(name)) in ('the fun roof','inflatable island beach club');

alter table theft.reward_rates add column food_drink_amount integer check (food_drink_amount > 0);
alter table theft.reports add column incident_type text not null default 'theft'
  check (incident_type in ('theft','food_drink'));

create function theft.food_drink_rate(u uuid) returns integer
language sql stable set search_path = '' as $$
  select coalesce((select r.food_drink_amount from theft.reward_rates r where r.unit_id = u
    and r.food_drink_amount is not null order by r.revision desc limit 1),1000)
  from theft.food_drink_units f where f.unit_id = u
$$;

create function theft.reward_settings(p_unit uuid, p_version integer, p_standard integer, p_live integer,
  p_enabled boolean, p_food_drink integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := operations_private.actor();
  previous record;
  food integer;
  next_food integer;
  enabled boolean;
begin
  if p_unit is null or not theft.is_bod(actor,p_unit) then
    raise exception 'Board access required' using errcode='42501';
  end if;
  if p_version is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_unit::text,301));
  end if;
  select * into previous from theft.current_settings(p_unit);
  food := theft.food_drink_rate(p_unit);
  if p_version is not null then
    if not exists(select 1 from public.business_units b where b.id=p_unit and private.business_unit_operating(b.id)) then
      raise exception 'Choose an active unit';
    end if;
    if previous.revision <> p_version then raise exception 'Rates changed. Refresh before saving.' using errcode='40001'; end if;
    if p_standard is null or p_standard <= 0 or p_live is null or p_live < p_standard then
      raise exception 'Enter a positive standard reward and a live reward at least as large';
    end if;
    if p_food_drink is not null and (food is null or p_food_drink <= 0) then
      raise exception 'Choose an eligible unit and a positive food or drink reward.' using errcode='22023';
    end if;
    next_food := coalesce(p_food_drink, food);
    enabled := coalesce(p_enabled, previous.live_enabled);
    if (p_standard,p_live,enabled,next_food) is distinct from
       (previous.standard_amount,previous.live_amount,previous.live_enabled,food) then
      insert into theft.reward_rates(unit_id,revision,standard_amount,live_amount,live_enabled,food_drink_amount,changed_by)
        values(p_unit,previous.revision+1,p_standard,p_live,enabled,next_food,actor);
      select * into previous from theft.current_settings(p_unit);
      food := next_food;
    end if;
  end if;
  return to_jsonb(previous) || jsonb_build_object('food_drink_amount',food);
end $$;

-- Older settings screens participate in the same revision check and preserve the new rate.
create or replace function theft.board_settings(p_unit uuid,p_version integer,p_standard integer,p_live integer,p_enabled boolean) returns jsonb
language sql security definer set search_path='' as $$
  select theft.reward_settings(p_unit,p_version,p_standard,p_live,p_enabled,null) - 'food_drink_amount'
$$;
create function public.theft_bod_reward_settings(p_unit uuid,p_version integer,p_standard integer,p_live integer,p_enabled boolean,p_food_drink integer)
returns jsonb language sql security invoker set search_path=''
return theft.reward_settings(p_unit,p_version,p_standard,p_live,p_enabled,p_food_drink);

create function theft.reporting_offers()
returns table(id uuid,name text,standard_amount integer,live_amount integer,live_enabled boolean,food_drink_amount integer)
language sql stable security definer set search_path='' as $$
  select r.*,theft.food_drink_rate(r.id) from theft.reporting_options() r order by r.name
$$;
create function public.theft_reporting_offers()
returns table(id uuid,name text,standard_amount integer,live_amount integer,live_enabled boolean,food_drink_amount integer)
language sql stable security invoker set search_path='' as $$
  select * from theft.reporting_offers()
$$;

create function theft.incident_offer(u uuid,t text,shown integer,kind text) returns integer
language plpgsql volatile set search_path='' as $$
declare amount integer;
begin
  if kind = 'theft' then return theft.offer(u,t,shown); end if;
  if kind is distinct from 'food_drink' then raise exception 'Choose a valid incident type.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock_shared(hashtextextended(u::text,301));
  amount := theft.food_drink_rate(u);
  if amount is null then raise exception 'Food and drink reports are unavailable at this business unit.' using errcode='P0413'; end if;
  if t='live' and not (select r.live_enabled from theft.current_settings(u) r) then
    raise exception 'Live reporting is off for this business unit.' using errcode='P0412';
  end if;
  if amount is distinct from shown then raise exception 'Reward changed. Review the updated amount.' using errcode='P0409'; end if;
  return amount;
end $$;

create or replace function theft.accept_signed(p_time bigint,p_nonce uuid,p_payload text,p_signature text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  secret text;
  args jsonb;
  unit uuid;
  route uuid;
  timing text;
  kind text;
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

  kind := coalesce(args->>'incident_type','theft');
  -- Standard reports have the same retry identity before and after this migration.
  if kind = 'theft' then args := args - 'incident_type'; end if;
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
  insert into theft.reports(claim_digest,fingerprint,unit_id,timing,location,observation,observed_when,primary_id,incident_type,reward_amount)
    values(digest,fingerprint,unit,timing,place,seen,observed,route,kind,theft.incident_offer(unit,timing,(args->>'offered_amount')::integer,kind)) returning * into report;
  if photo is not null then insert into theft.photos values(report.id,photo); end if;
  if timing='live' then
    if route is null then perform theft.alert_backups(report); else job:=theft.alert(report,route); end if;
  end if;
  return jsonb_build_object('received_at',report.received_at,'job',job);
end $$;

create or replace function theft.claim_view(r theft.reports) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('unit_name',b.name,'received_at',r.received_at,'location',r.location,'timing',r.timing,'incident_type',r.incident_type,
    'payout',theft.payout_view(r),'status',theft.visible_state(r),'amount',r.reward_amount,'priority',theft.priority(r),'messages',
    coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'body',e.body,'time',e.created_at,
      'has_photo',e.jpeg is not null) order by e.created_at,e.id) from theft.review_events e
      where e.report_id=r.id and e.kind in('question','reply','confirm','unconfirmed')),'[]'::jsonb))
  from public.business_units b where b.id=r.unit_id
$$;

create or replace function theft.active_inbox(p_unit uuid,p_before timestamptz,p_before_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=operations_private.actor();
begin
  if not exists(select 1 from public.business_units b where (p_unit is null or b.id=p_unit) and theft.is_bod(actor,b.id)) then
    raise exception 'Board access required for this business unit' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(q) order by last_activity_at desc,id desc),'[]') from (
    select r.id,b.name as unit_name,r.incident_type,r.timing,r.location,r.received_at,r.acknowledged_at,r.escalated_at,r.last_activity_at,
      (theft.payout_view(r)->>'state') as payout_state,theft.visible_state(r) as status,(select e.kind from theft.review_events e where e.report_id=r.id order by e.created_at desc,e.id desc limit 1) as latest
    from theft.reports r join public.business_units b on b.id=r.unit_id where (p_unit is null or r.unit_id=p_unit)
      and theft.is_bod(actor,r.unit_id) and (p_before is null or (r.last_activity_at,r.id)<(p_before,p_before_id))
    order by r.last_activity_at desc,r.id desc limit 40) q);
end $$;

revoke all on function theft.food_drink_rate(uuid), theft.incident_offer(uuid,text,integer,text),
  theft.reward_settings(uuid,integer,integer,integer,boolean,integer), public.theft_bod_reward_settings(uuid,integer,integer,integer,boolean,integer),
  theft.reporting_offers(), public.theft_reporting_offers() from public, anon, authenticated;
grant execute on function theft.reward_settings(uuid,integer,integer,integer,boolean,integer),
  public.theft_bod_reward_settings(uuid,integer,integer,integer,boolean,integer) to authenticated;
grant execute on function theft.reporting_offers(), public.theft_reporting_offers() to anon;
notify pgrst, 'reload schema';
