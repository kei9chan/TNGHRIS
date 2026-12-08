-- Existing reports keep their original offer. New live alerts carry both possible rewards.
alter table theft.reports
  add column past_offer integer check (past_offer > 0),
  add column live_offer integer check (live_offer > 0),
  add column caught_in_act boolean;
alter table theft.review_events add column caught_in_act boolean;

-- Retire this offer for new reports and settings while retaining prior claims and rate history.
create or replace function theft.food_drink_rate(u uuid) returns integer
language sql stable set search_path='' as $$ select null::integer $$;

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
  standard_rate integer;
  quoted integer;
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
  quoted := theft.incident_offer(unit,timing,(args->>'offered_amount')::integer,kind);
  select r.standard_amount into standard_rate from theft.current_settings(unit) r;
  if timing='live' and args ? 'past_amount' and (args->>'past_amount')::integer is distinct from standard_rate then
    raise exception 'Past incident reward changed. Review the new amounts.' using errcode='P0409';
  end if;
  insert into theft.reports(claim_digest,fingerprint,unit_id,timing,location,observation,observed_when,primary_id,incident_type,reward_amount,past_offer,live_offer)
    values(digest,fingerprint,unit,timing,place,seen,observed,route,kind,quoted,standard_rate,case when timing='live' then quoted end) returning * into report;
  if photo is not null then insert into theft.photos values(report.id,photo); end if;
  if timing='live' then
    if route is null then perform theft.alert_backups(report); else job:=theft.alert(report,route); end if;
  end if;
  return jsonb_build_object('received_at',report.received_at,'job',job);
end $$;

create or replace function theft.review_action(p_report uuid,p_action text,p_payload jsonb,p_revision integer,p_request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=operations_private.actor(); r theft.reports; target theft.reports; e theft.review_events;
  u uuid; msg text:=trim(coalesce(p_payload->>'body','')); note text:=nullif(trim(p_payload->>'internal_note'),'');
  bag uuid:=(p_payload->>'disposal_id')::uuid; related uuid:=(p_payload->>'related')::uuid;
  fp bytea:=sha256(convert_to(coalesce(p_payload,'{}')::text,'UTF8'));
begin
  select unit_id into u from theft.reports where id=p_report and theft.is_bod(actor,unit_id);
  if u is null then raise exception 'Report unavailable' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text,302)); -- serialize incident merges and decisions per BU
  select * into r from theft.reports where id=p_report for update;
  if p_request is null or coalesce(p_action,'') not in ('question','confirm','unconfirmed','link','unlink') then raise exception 'Invalid review action'; end if;
  select * into e from theft.review_events where id=p_request;
  if e.id is not null then
    if e.report_id=r.id and e.actor_id=actor and e.kind=p_action and e.fingerprint=fp then return theft.board_view(p_report,false); end if;
    raise exception 'Request already used';
  end if;
  if p_revision is distinct from r.revision then raise exception 'This report changed. Refresh before saving.' using errcode='40001'; end if;
  perform theft.check_payout_review(r,p_action,related);
  if p_action in ('question','confirm','unconfirmed') and length(msg) not between 1 and 3000 then raise exception 'Write a message for the reporter'; end if;
  if p_action in ('confirm','unconfirmed') and coalesce(length(note),0) not between 1 and 2000 then raise exception 'Record the CCTV review or why footage was unavailable'; end if;
  if p_action='confirm' and (p_payload->'cctv_reviewed') is distinct from 'true'::jsonb then raise exception 'Confirm that you reviewed the footage'; end if;
  if p_action='confirm' and r.live_offer is not null then
    if jsonb_typeof(p_payload->'caught_in_act') is distinct from 'boolean' then
      raise exception 'Record whether the team caught the person in the act.' using errcode='22023';
    end if;
    if r.caught_in_act is distinct from (p_payload->>'caught_in_act')::boolean
      and exists (select 1 from theft.payouts p where p.report_id=r.id) then
      raise exception 'The reward outcome is locked after payout approval.';
    end if;
  end if;
  if related is not null and p_action<>'link' then raise exception 'Unexpected related report'; end if;
  if bag is not null and p_action not in('confirm','unconfirmed') then raise exception 'Choose a check when recording a decision'; end if;
  if bag is not null and not exists(select 1 from disposal.checks where id=bag and unit_id=u) then raise exception 'Choose a disposal check from this unit'; end if;
  if p_action='link' then
    select * into target from theft.reports where id=related and unit_id=u;
    if target.id is null or target.incident_id=r.incident_id then raise exception 'Choose a different incident in this unit'; end if;
    update theft.reports set incident_id=target.incident_id,revision=revision+1 where unit_id=u and incident_id in(r.incident_id,target.incident_id);
  elsif p_action='unlink' then
    if not exists(select 1 from theft.reports where unit_id=u and incident_id=r.incident_id and id<>r.id) then raise exception 'This report is already separate'; end if;
    update theft.reports set revision=revision+1,incident_id=case when id=r.id then gen_random_uuid() else incident_id end where unit_id=u and incident_id=r.incident_id;
  end if;
  insert into theft.review_events(id,report_id,kind,actor_id,body,internal_note,disposal_id,related_report,fingerprint,caught_in_act)
    values(p_request,r.id,p_action,actor,msg,note,bag,related,fp,case when p_action='confirm' and r.live_offer is not null then (p_payload->>'caught_in_act')::boolean end);
  update theft.reports set
    caught_in_act=case when p_action='confirm' and live_offer is not null then (p_payload->>'caught_in_act')::boolean else caught_in_act end,
    reward_amount=case when p_action='confirm' and live_offer is not null then
      case when (p_payload->>'caught_in_act')::boolean then live_offer else past_offer end else reward_amount end,
    review_state=case p_action when 'question' then 'needs_info' when 'confirm' then 'confirmed'
      when 'unconfirmed' then 'unconfirmed' else review_state end,
    revision=revision+1,last_activity_at=now(),acknowledged_at=coalesce(acknowledged_at,now()),acknowledged_by=coalesce(acknowledged_by,actor)
    where id=r.id;
  return theft.board_view(p_report,false);
end $$;

create or replace function theft.claim_view(r theft.reports) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('unit_name',b.name,'received_at',r.received_at,'location',r.location,'timing',r.timing,'incident_type',r.incident_type,
    'caught_in_act',r.caught_in_act,'past_offer',r.past_offer,'live_offer',r.live_offer,'payout',theft.payout_view(r),'status',theft.visible_state(r),'amount',r.reward_amount,'priority',theft.priority(r),'messages',
    coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'body',e.body,'time',e.created_at,
      'has_photo',e.jpeg is not null) order by e.created_at,e.id) from theft.review_events e
      where e.report_id=r.id and e.kind in('question','reply','confirm','unconfirmed')),'[]'::jsonb))
  from public.business_units b where b.id=r.unit_id
$$;

create or replace function theft.board_view(p_id uuid,p_ack boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare base jsonb; report theft.reports;
begin
  base:=theft.detail(p_id,p_ack); -- checks active, scoped BOD membership on every open and acknowledgment
  select * into strict report from theft.reports where id=p_id;
  return base||theft.claim_view(report)||jsonb_build_object('payout_admin',theft.payout_admin(report,operations_private.actor()),'unit_id',report.unit_id,'revision',report.revision,
    'group_count',(select count(*) from theft.reports where unit_id=report.unit_id and incident_id=report.incident_id),
    'audit',coalesce((select jsonb_agg(jsonb_build_object('kind',e.kind,'time',e.created_at,'note',e.internal_note,'caught_in_act',e.caught_in_act,
       'check',e.disposal_id,'check_day',(c.checked_at at time zone 'Asia/Manila')::date,'related',e.related_report,'reviewer',h.full_name) order by e.created_at desc,e.id)
       from theft.review_events e join public.hris_users h on h.id=e.actor_id left join disposal.checks c on c.id=e.disposal_id and c.unit_id=report.unit_id where e.report_id=p_id and e.kind<>'question'),'[]'::jsonb));
end $$;

create or replace function theft.active_inbox(p_unit uuid,p_before timestamptz,p_before_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=operations_private.actor();
begin
  if not exists(select 1 from public.business_units b where (p_unit is null or b.id=p_unit) and theft.is_bod(actor,b.id)) then
    raise exception 'Board access required for this business unit' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(q) order by last_activity_at desc,id desc),'[]') from (
    select r.id,b.name as unit_name,r.incident_type,r.caught_in_act,r.timing,r.location,r.received_at,r.acknowledged_at,r.escalated_at,r.last_activity_at,
      (theft.payout_view(r)->>'state') as payout_state,theft.visible_state(r) as status,(select e.kind from theft.review_events e where e.report_id=r.id order by e.created_at desc,e.id desc limit 1) as latest
    from theft.reports r join public.business_units b on b.id=r.unit_id where (p_unit is null or r.unit_id=p_unit)
      and theft.is_bod(actor,r.unit_id) and (p_before is null or (r.last_activity_at,r.id)<(p_before,p_before_id))
    order by r.last_activity_at desc,r.id desc limit 40) q);
end $$;
notify pgrst, 'reload schema';
