create table theft.reward_rates (
  unit_id uuid not null references public.business_units(id),
  revision integer not null,
  standard_amount integer not null check(standard_amount>0),
  live_amount integer not null check(live_amount>=standard_amount),
  changed_by uuid not null references public.hris_users(id),
  changed_at timestamptz not null default now(),
  primary key(unit_id,revision)
);
create function theft.rates(u uuid) returns table(standard_amount integer,live_amount integer,revision integer)
language sql stable set search_path='' as $$
  select coalesce(v.standard_amount,10000),coalesce(v.live_amount,20000),coalesce(v.revision,0)
  from (values(1)) seed(i) left join lateral
    (select * from theft.reward_rates where unit_id=u order by revision desc limit 1) v on true
$$;
create function theft.units_with_rates() returns table(id uuid,name text,standard_amount integer,live_amount integer)
language sql stable security definer set search_path='' as $$
  select b.id,b.name,r.standard_amount,r.live_amount from theft.units() b cross join lateral theft.rates(b.id) r order by b.name
$$;
create function theft.board_rates(p_unit uuid,p_version integer,p_standard integer,p_live integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=operations_private.actor(); old record;
begin
  if p_unit is null or not theft.is_bod(actor,p_unit) then raise exception 'Board access required' using errcode='42501'; end if;
  if p_version is not null then
    if not exists(select 1 from public.business_units where id=p_unit and private.business_unit_operating(id)) then raise exception 'Choose an active unit'; end if;
    if p_standard is null or p_standard<=0 or p_live is null or p_live<p_standard then raise exception 'Enter a positive standard reward and a live reward at least as large'; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_unit::text,301));
    select * into old from theft.rates(p_unit);
    if p_version<>old.revision then raise exception 'Rates changed. Refresh before saving.' using errcode='40001'; end if;
    if (old.standard_amount,old.live_amount) is distinct from (p_standard,p_live) then
      insert into theft.reward_rates(unit_id,revision,standard_amount,live_amount,changed_by)
        values(p_unit,old.revision+1,p_standard,p_live,actor);
    end if;
  end if;
  return (select to_jsonb(r) from theft.rates(p_unit) r);
end $$;

alter table theft.reports add column reward_amount integer,
  add column review_state text not null default 'received' check(review_state in ('received','under_review','needs_info','unconfirmed','confirmed')),
  add column incident_id uuid not null default gen_random_uuid(),
  add column revision integer not null default 1,
  add column last_activity_at timestamptz;
update theft.reports set reward_amount=case timing when 'live' then 20000 else 10000 end,
  last_activity_at=coalesce(acknowledged_at,received_at);
alter table theft.reports alter column reward_amount set not null,add check(reward_amount>0),
  alter column last_activity_at set default now(),alter column last_activity_at set not null;
create index theft_incident_order on theft.reports(unit_id,incident_id,received_at,id);
create index theft_inbox_activity on theft.reports(unit_id,last_activity_at desc,id desc);

create function theft.offer(u uuid,t text,displayed integer) returns integer language plpgsql stable set search_path='' as $$
declare amount integer;
begin
  select case t when 'live' then r.live_amount else r.standard_amount end into amount from theft.rates(u) r;
  if amount<>coalesce(displayed,case t when 'live' then 20000 else 10000 end) then
    raise exception 'Reward changed. Review the updated amount before submitting.' using errcode='P0409';
  end if;
  return amount;
end $$;
-- Keep Phase 2's signed, idempotent intake path; snapshot the offer at its atomic insert.
do $patch$
declare old text:=pg_get_functiondef('theft.accept_signed(bigint,uuid,text,text)'::regprocedure); revised text;
begin
  revised:=replace(old,'observation,observed_when,primary_id)','observation,observed_when,primary_id,reward_amount)');
  if revised=old then raise exception 'Intake columns changed'; end if;
  old:=revised;
  revised:=replace(old,'place,seen,observed,route) returning','place,seen,observed,route,theft.offer(unit,timing,(args->>''offered_amount'')::integer)) returning');
  if revised=old then raise exception 'Intake values changed'; end if;
  execute revised;
end $patch$;

create table theft.review_events (
  id uuid primary key,
  report_id uuid not null references theft.reports(id),
  kind text not null check(kind in('question','reply','confirm','unconfirmed','link','unlink')),
  actor_id uuid references public.hris_users(id),
  body text not null default '' check(length(body)<=3000),
  jpeg bytea check(octet_length(jpeg) between 4 and 512000),
  internal_note text check(length(internal_note)<=2000),
  disposal_id uuid references disposal.checks(id),
  related_report uuid references theft.reports(id),
  fingerprint bytea not null,
  created_at timestamptz not null default now(),
  check((kind='reply')=(actor_id is null))
);
create index theft_events_report on theft.review_events(report_id,created_at,id);
alter table theft.reward_rates enable row level security;
alter table theft.review_events enable row level security;
revoke all on theft.reward_rates,theft.review_events from public,anon,authenticated;

create function theft.visible_state(r theft.reports) returns text language sql immutable set search_path='' as $$
  select case when r.review_state='received' and r.acknowledged_at is not null then 'under_review' else r.review_state end
$$;
create function theft.priority(r theft.reports) returns text language sql stable set search_path='' as $$
  select case when r.review_state<>'confirmed' then 'pending'
    when exists(select 1 from theft.reports x where x.unit_id=r.unit_id and x.incident_id=r.incident_id and (x.received_at,x.id)<(r.received_at,r.id) and x.review_state='confirmed') then 'earlier_confirmed'
    when exists(select 1 from theft.reports x where x.unit_id=r.unit_id and x.incident_id=r.incident_id and (x.received_at,x.id)<(r.received_at,r.id) and x.review_state<>'unconfirmed') then 'checking_priority'
    else 'first_confirmed' end
$$;
-- Explicit allowlist. Neither reviewer identities nor internal evidence notes enter a claim response.
create function theft.claim_view(r theft.reports) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('unit_name',b.name,'received_at',r.received_at,'location',r.location,'timing',r.timing,
    'status',theft.visible_state(r),'amount',r.reward_amount,'priority',theft.priority(r),'messages',
    coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'body',e.body,'time',e.created_at,
      'has_photo',e.jpeg is not null) order by e.created_at,e.id) from theft.review_events e
      where e.report_id=r.id and e.kind in('question','reply','confirm','unconfirmed')),'[]'::jsonb))
  from public.business_units b where b.id=r.unit_id
$$;

create function theft.claim_gateway(p_time bigint,p_nonce uuid,p_payload text,p_signature text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare secret text; args jsonb; action text; key text; n integer; report theft.reports;
  entry uuid; msg text; photo bytea; existing theft.review_events; fp bytea;
begin
  if p_time is null or abs(extract(epoch from clock_timestamp())-p_time::numeric)>120 or p_nonce is null or p_payload is null
    or octet_length(p_payload)>710000 or coalesce(p_signature,'') !~ '^[a-f0-9]{64}$' then raise exception 'Unauthorized' using errcode='42501'; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name='tng_phone_push_signing';
  if secret is null or encode(extensions.hmac(convert_to(p_time::text||E'\n'||p_nonce::text||E'\ntheft:claim\n'||p_payload,'UTF8'),
    convert_to(secret,'UTF8'),'sha256'),'hex') is distinct from p_signature then raise exception 'Unauthorized' using errcode='42501'; end if;
  args:=p_payload::jsonb; action:=args->>'action'; key:=args->>'bucket';
  if coalesce(action,'') not in('lookup','reply','photo') or coalesce(key,'') !~ '^[a-f0-9]{64}$'
    or coalesce(args->>'claim_digest','') !~ '^[a-f0-9]{64}$' then raise exception 'Invalid request' using errcode='22023'; end if;
  insert into theft.rate_limits as l(bucket,hits,expires_at) values(key,1,now()+interval '11 minutes')
    on conflict(bucket) do update set hits=l.hits+1 returning l.hits into n;
  if n>(case when action='reply' then 24 else 180 end) then return '{"error":"rate_limit"}'; end if;
  if action='reply' then
    select * into report from theft.reports where claim_digest=args->>'claim_digest' for update;
  else select * into report from theft.reports where claim_digest=args->>'claim_digest'; end if;
  if report.id is null then return '{"error":"unknown_claim"}'; end if;
  if action='lookup' then return theft.claim_view(report); end if;
  entry:=(args->>'entry')::uuid;
  if action='photo' then
    select jpeg into photo from theft.review_events where id=entry and report_id=report.id and kind='reply';
    if photo is null then return '{"error":"unavailable"}'; end if;
    return jsonb_build_object('photo',replace(encode(photo,'base64'),chr(10),''));
  end if;
  msg:=trim(coalesce(args->>'body','')); fp:=sha256(convert_to((args-'bucket')::text,'UTF8'));
  if entry is null or length(msg)>3000 or (msg='' and args->>'photo' is null) then raise exception 'Add a message or photo' using errcode='22023'; end if;
  select * into existing from theft.review_events where id=entry;
  if existing.id is not null then
    if existing.kind='reply' and existing.report_id=report.id and existing.fingerprint=fp then return theft.claim_view(report); end if;
    raise exception 'Reply changed. Reopen the claim before retrying.' using errcode='23505';
  end if;
  if report.review_state='confirmed' then return '{"error":"closed"}'; end if;
  if args->>'photo' is not null then
    if length(args->>'photo') not between 8 and 682668 then raise exception 'Choose a smaller JPEG' using errcode='22023'; end if;
    photo:=decode(args->>'photo','base64');
    if octet_length(photo) not between 4 and 512000 or substring(photo from 1 for 2)<>decode('ffd8','hex')
      or substring(photo from octet_length(photo)-1 for 2)<>decode('ffd9','hex') then raise exception 'Choose a JPEG photo' using errcode='22023'; end if;
  end if;
  insert into theft.review_events(id,report_id,kind,body,jpeg,fingerprint) values(entry,report.id,'reply',msg,photo,fp);
  update theft.reports set review_state=case when review_state in ('needs_info','unconfirmed') then 'under_review' else review_state end,
    last_activity_at=now(),revision=revision+1 where id=report.id returning * into report;
  return theft.claim_view(report);
end $$;

create function theft.board_view(p_id uuid,p_ack boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare base jsonb; report theft.reports;
begin
  base:=theft.detail(p_id,p_ack); -- checks active, scoped BOD membership on every open and acknowledgment
  select * into strict report from theft.reports where id=p_id;
  return base||theft.claim_view(report)||jsonb_build_object('unit_id',report.unit_id,'revision',report.revision,
    'group_count',(select count(*) from theft.reports where unit_id=report.unit_id and incident_id=report.incident_id),
    'audit',coalesce((select jsonb_agg(jsonb_build_object('kind',e.kind,'time',e.created_at,'note',e.internal_note,
       'check',e.disposal_id,'check_day',(c.checked_at at time zone 'Asia/Manila')::date,'related',e.related_report,'reviewer',h.full_name) order by e.created_at desc,e.id)
       from theft.review_events e join public.hris_users h on h.id=e.actor_id left join disposal.checks c on c.id=e.disposal_id and c.unit_id=report.unit_id where e.report_id=p_id and e.kind<>'question'),'[]'::jsonb));
end $$;

create function theft.board_evidence(p_report uuid,p_event uuid) returns text language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=operations_private.actor(); encoded text;
begin
  select replace(encode(e.jpeg,'base64'),chr(10),'') into encoded from theft.review_events e join theft.reports r on r.id=e.report_id
    where r.id=p_report and e.id=p_event and theft.is_bod(actor,r.unit_id);
  if encoded is null then raise exception 'Photo unavailable' using errcode='42501'; end if;
  return encoded;
end $$;
create function theft.board_options(p_id uuid,p_search text,p_day date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=operations_private.actor(); r theft.reports; term text:=lower(trim(coalesce(p_search,'')));
begin
  select * into r from theft.reports where id=p_id and theft.is_bod(actor,unit_id);
  if r.id is null then raise exception 'Report unavailable' using errcode='42501'; end if;
  return jsonb_build_object('reports',coalesce((select jsonb_agg(to_jsonb(q)) from (
    select x.id,x.location,x.received_at,theft.visible_state(x) as status,x.incident_id=r.incident_id as linked
    from theft.reports x where x.unit_id=r.unit_id and x.id<>r.id
      and (term='' or strpos(lower(x.location),term)>0 or strpos(x.id::text,term)>0)
    order by x.received_at desc,x.id limit 50) q),'[]'::jsonb),
    'checks',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'station',c.station,'time',c.checked_at,'found',c.found) order by c.checked_at desc,c.id)
    from disposal.checks c where c.unit_id=r.unit_id and c.checked_at>=p_day::timestamp at time zone 'Asia/Manila'
      and c.checked_at<(p_day+1)::timestamp at time zone 'Asia/Manila'),'[]'::jsonb));
end $$;

create function theft.review_action(p_report uuid,p_action text,p_payload jsonb,p_revision integer,p_request uuid) returns jsonb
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
  if p_action in ('question','confirm','unconfirmed') and length(msg) not between 1 and 3000 then raise exception 'Write a message for the reporter'; end if;
  if p_action in ('confirm','unconfirmed') and coalesce(length(note),0) not between 1 and 2000 then raise exception 'Record the CCTV review or why footage was unavailable'; end if;
  if p_action='confirm' and (p_payload->'cctv_reviewed') is distinct from 'true'::jsonb then raise exception 'Confirm that you reviewed the footage'; end if;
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
  insert into theft.review_events(id,report_id,kind,actor_id,body,internal_note,disposal_id,related_report,fingerprint)
    values(p_request,r.id,p_action,actor,msg,note,bag,related,fp);
  update theft.reports set review_state=case p_action when 'question' then 'needs_info' when 'confirm' then 'confirmed'
      when 'unconfirmed' then 'unconfirmed' else review_state end,
    revision=revision+1,last_activity_at=now(),acknowledged_at=coalesce(acknowledged_at,now()),acknowledged_by=coalesce(acknowledged_by,actor)
    where id=r.id;
  return theft.board_view(p_report,false);
end $$;
create function theft.active_inbox(p_unit uuid,p_before timestamptz,p_before_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=operations_private.actor();
begin
  if not exists(select 1 from public.business_units b where (p_unit is null or b.id=p_unit) and theft.is_bod(actor,b.id)) then
    raise exception 'Board access required for this business unit' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(q) order by last_activity_at desc,id desc),'[]') from (
    select r.id,b.name as unit_name,r.timing,r.location,r.received_at,r.acknowledged_at,r.escalated_at,r.last_activity_at,
      theft.visible_state(r) as status,(select e.kind from theft.review_events e where e.report_id=r.id order by e.created_at desc,e.id desc limit 1) as latest
    from theft.reports r join public.business_units b on b.id=r.unit_id where (p_unit is null or r.unit_id=p_unit)
      and theft.is_bod(actor,r.unit_id) and (p_before is null or (r.last_activity_at,r.id)<(p_before,p_before_id))
    order by r.last_activity_at desc,r.id desc limit 40) q);
end $$;

create function public.theft_reporting_units() returns table(id uuid,name text,standard_amount integer,live_amount integer)
language sql stable security invoker set search_path='' as $$select * from theft.units_with_rates()$$;
create function public.theft_claim_access(p_time bigint,p_nonce uuid,p_payload text,p_signature text) returns jsonb
language sql security invoker set search_path='' as $$select theft.claim_gateway(p_time,p_nonce,p_payload,p_signature)$$;
create function public.theft_bod_rates(p_unit uuid,p_version integer,p_standard integer,p_live integer) returns jsonb
language sql security invoker set search_path='' as $$select theft.board_rates(p_unit,p_version,p_standard,p_live)$$;
create function public.theft_review_inbox(p_unit uuid,p_before timestamptz,p_before_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$select theft.active_inbox(p_unit,p_before,p_before_id)$$;
create function public.theft_review_detail(p_id uuid,p_ack boolean) returns jsonb language sql security invoker set search_path='' as $$select theft.board_view(p_id,p_ack)$$;
create function public.theft_review_options(p_id uuid,p_search text,p_day date) returns jsonb language sql stable security invoker set search_path='' as $$select theft.board_options(p_id,p_search,p_day)$$;
create function public.theft_review_photo(p_report uuid,p_event uuid) returns text language sql stable security invoker set search_path='' as $$select theft.board_evidence(p_report,p_event)$$;
create function public.theft_review_action(p_report uuid,p_action text,p_payload jsonb,p_revision integer,p_request uuid) returns jsonb language sql security invoker set search_path='' as $$select theft.review_action(p_report,p_action,p_payload,p_revision,p_request)$$;

do $grants$
declare name regprocedure;
begin
  for name in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace where
    (n.nspname='theft' and p.proname in ('rates','board_rates','offer','units_with_rates','visible_state','priority','claim_view','claim_gateway','board_view','board_evidence','board_options','review_action','active_inbox'))
    or (n.nspname='public' and p.proname in ('theft_reporting_units','theft_claim_access','theft_bod_rates','theft_review_inbox','theft_review_detail','theft_review_options','theft_review_photo','theft_review_action'))
  loop execute format('revoke all on function %s from public,anon,authenticated',name); end loop;
end $grants$;
grant execute on function public.theft_reporting_units(),theft.units_with_rates(),public.theft_claim_access(bigint,uuid,text,text),theft.claim_gateway(bigint,uuid,text,text) to anon;
grant execute on function public.theft_bod_rates(uuid,integer,integer,integer),theft.board_rates(uuid,integer,integer,integer),
  public.theft_review_inbox(uuid,timestamptz,uuid),theft.active_inbox(uuid,timestamptz,uuid),
  public.theft_review_detail(uuid,boolean),theft.board_view(uuid,boolean),public.theft_review_options(uuid,text,date),theft.board_options(uuid,text,date),
  public.theft_review_photo(uuid,uuid),theft.board_evidence(uuid,uuid),
  public.theft_review_action(uuid,text,jsonb,integer,uuid),theft.review_action(uuid,text,jsonb,integer,uuid) to authenticated;
