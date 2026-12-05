-- The winning report owns the reward. Wallet details live in Vault only while needed for transfer.
create table theft.payouts (
  report_id uuid primary key references theft.reports(id),
  unit_id uuid not null references public.business_units(id),
  incident_id uuid not null,
  amount integer not null check(amount>0),
  state text not null check(state in ('awaiting_recipient','ready','processing','paid')),
  approved_at timestamptz not null default now(),
  recipient_at timestamptz,
  last_four text check(last_four ~ '^[0-9]{4}$'),
  secret_id uuid unique,
  processor uuid references public.hris_users(id),
  started_at timestamptz,
  paid_at timestamptz,
  reference text unique check(reference ~ '^[A-Z0-9]{4,64}$'),
  unique(unit_id,incident_id),
  check((state in ('ready','processing'))=(secret_id is not null)),
  check((state<>'awaiting_recipient')=(last_four is not null)),
  check((state<>'awaiting_recipient')=(recipient_at is not null)),
  check((state in ('processing','paid'))=(processor is not null)),
  check((state in ('processing','paid'))=(started_at is not null)),
  check((state='paid')=(paid_at is not null) and (state='paid')=(reference is not null))
);
create table theft.payout_events (
  id uuid primary key,
  report_id uuid not null references theft.reports(id),
  action text not null check(action in ('approve','recipient','start','release','takeover','paid','withdraw')),
  actor_id uuid references public.hris_users(id),
  fingerprint bytea not null,
  created_at timestamptz not null default now(),
  check((action='recipient')=(actor_id is null))
);
create index payout_events_by_report on theft.payout_events(report_id,created_at desc);
alter table theft.payouts enable row level security;
alter table theft.payout_events enable row level security;
revoke all on theft.payouts,theft.payout_events from public,anon,authenticated;

create function theft.payout_view(r theft.reports) returns jsonb language plpgsql stable set search_path='' as $$
declare p theft.payouts; status text;
begin
  select * into p from theft.payouts where unit_id=r.unit_id and incident_id=r.incident_id;
  if p.report_id=r.id then
    status:=p.state;
    if status in ('awaiting_recipient','ready') and theft.priority(r)<>'first_confirmed' then status:='on_hold'; end if;
    return jsonb_strip_nulls(jsonb_build_object('state',status,'version',r.revision,'amount',p.amount,'last_four',p.last_four,
      'approved_at',p.approved_at,'recipient_at',p.recipient_at,'started_at',p.started_at,'paid_at',p.paid_at,'reference',p.reference));
  end if;
  if r.review_state='confirmed' and p.report_id is not null then
    return jsonb_build_object('state',case when p.state='paid' then 'awarded_elsewhere' else 'incident_reserved' end);
  end if;
  if theft.priority(r)='first_confirmed' then return '{"state":"awaiting_approval"}'::jsonb; end if;
  if exists(select 1 from theft.payout_events where report_id=r.id and action='withdraw') then return '{"state":"in_review"}'::jsonb; end if;
  return null;
end $$;

create function theft.payout_admin(r theft.reports,actor uuid) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('handler',h.full_name,'mine',coalesce(p.processor=actor,false),
    'can_takeover',coalesce(p.state='processing' and p.report_id=r.id and not theft.is_bod(p.processor,r.unit_id),false),
    'related_report',case when p.report_id<>r.id then p.report_id end,
    'history',coalesce((select jsonb_agg(jsonb_build_object('action',e.action,'time',e.created_at,'by',u.full_name)
        order by e.created_at,e.id) from theft.payout_events e left join public.hris_users u on u.id=e.actor_id where e.report_id=r.id),'[]'::jsonb))
  from (select 1) seed left join theft.payouts p on p.unit_id=r.unit_id and p.incident_id=r.incident_id
    left join public.hris_users h on h.id=p.processor and p.report_id=r.id
$$;

-- Keep the receipt, BOD detail and queue interfaces compatible with existing clients.
create or replace function theft.claim_view(r theft.reports) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('unit_name',b.name,'received_at',r.received_at,'location',r.location,'timing',r.timing,
    'payout',theft.payout_view(r),'status',theft.visible_state(r),'amount',r.reward_amount,'priority',theft.priority(r),'messages',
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
    'audit',coalesce((select jsonb_agg(jsonb_build_object('kind',e.kind,'time',e.created_at,'note',e.internal_note,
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
    select r.id,b.name as unit_name,r.timing,r.location,r.received_at,r.acknowledged_at,r.escalated_at,r.last_activity_at,
      (theft.payout_view(r)->>'state') as payout_state,theft.visible_state(r) as status,(select e.kind from theft.review_events e where e.report_id=r.id order by e.created_at desc,e.id desc limit 1) as latest
    from theft.reports r join public.business_units b on b.id=r.unit_id where (p_unit is null or r.unit_id=p_unit)
      and theft.is_bod(actor,r.unit_id) and (p_before is null or (r.last_activity_at,r.id)<(p_before,p_before_id))
    order by r.last_activity_at desc,r.id desc limit 40) q);
end $$;

-- review_action already holds the same BU lock used by approvals and payouts.
create function theft.check_payout_review(r theft.reports,act text,related uuid) returns void language plpgsql set search_path='' as $$
declare own_p theft.payouts; other_p theft.payouts;
begin
  select * into own_p from theft.payouts where unit_id=r.unit_id and incident_id=r.incident_id;
  if own_p.report_id=r.id and own_p.state in ('processing','paid') and act in ('question','unconfirmed') then
    raise exception 'This reward has entered payment. Its verified decision is locked.'; end if;
  if act='link' then
    select p.* into other_p from theft.payouts p join theft.reports x on x.unit_id=p.unit_id and x.incident_id=p.incident_id
      where x.id=related and x.unit_id=r.unit_id and x.incident_id<>r.incident_id;
    if own_p.report_id is not null and other_p.report_id is not null then
      raise exception 'Both incidents have reward records. Reconcile their payouts before linking.'; end if;
  end if;
  if act in ('link','unlink') and (own_p.state='processing' or other_p.state='processing') then
    raise exception 'Finish recording the transfer or release it before regrouping these reports.'; end if;
end $$;
create function theft.sync_reward_incident() returns trigger language plpgsql set search_path='' as $$
begin
  update theft.payouts set incident_id=new.incident_id where report_id=new.id;
  return new;
end $$;
create trigger sync_reward_incident after update of incident_id on theft.reports
  for each row when (old.incident_id is distinct from new.incident_id) execute function theft.sync_reward_incident();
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

-- Called only after claim_gateway verifies the signature and locks the unit and report.
create function theft.nominate(r theft.reports,args jsonb,signing_secret text) returns jsonb language plpgsql set search_path='' as $$
declare p theft.payouts; previous theft.payout_events; token uuid:=(args->>'entry')::uuid;
  phone text:=args->>'number'; wallet uuid; fp bytea;
begin
  if token is null or coalesce(phone,'') !~ '^09[0-9]{9}$' then raise exception 'Invalid GCash number' using errcode='22023'; end if;
  fp:=sha256(convert_to(signing_secret||'/theft/recipient/'||token::text||'/'||phone,'UTF8'));
  select * into previous from theft.payout_events where id=token;
  if previous.id is not null then
    if previous.report_id=r.id and previous.action='recipient' and previous.fingerprint=fp then return theft.claim_view(r); end if;
    return '{"error":"payout_changed"}'::jsonb;
  end if;
  select * into p from theft.payouts where report_id=r.id;
  if p.state is null or p.state not in ('awaiting_recipient','ready') or theft.priority(r)<>'first_confirmed'
    or (args->>'version')::integer is distinct from r.revision then return '{"error":"payout_changed"}'::jsonb; end if;
  if p.secret_id is null then
    wallet:=vault.create_secret(phone,'theft-recipient-'||r.id::text);
  else
    wallet:=p.secret_id;
    perform vault.update_secret(wallet,phone);
  end if;
  update theft.payouts set secret_id=wallet,last_four=right(phone,4),recipient_at=now(),state='ready' where report_id=r.id;
  insert into theft.payout_events(id,report_id,action,fingerprint) values(token,r.id,'recipient',fp);
  update theft.reports set revision=revision+1,last_activity_at=now() where id=r.id returning * into r;
  return theft.claim_view(r);
end $$;
create or replace function theft.claim_gateway(p_time bigint,p_nonce uuid,p_payload text,p_signature text) returns jsonb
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
  if coalesce(action,'') not in('lookup','reply','photo','recipient') or coalesce(key,'') !~ '^[a-f0-9]{64}$'
    or coalesce(args->>'claim_digest','') !~ '^[a-f0-9]{64}$' then raise exception 'Invalid request' using errcode='22023'; end if;
  insert into theft.rate_limits as l(bucket,hits,expires_at) values(key,1,now()+interval '11 minutes')
    on conflict(bucket) do update set hits=l.hits+1 returning l.hits into n;
  if n>(case when action in ('reply','recipient') then 24 else 180 end) then return '{"error":"rate_limit"}'; end if;
  if action in ('reply','recipient') then
    perform pg_advisory_xact_lock(hashtextextended(r.unit_id::text,302)) from theft.reports r where r.claim_digest=args->>'claim_digest';
    select * into report from theft.reports where claim_digest=args->>'claim_digest' for update;
  else select * into report from theft.reports where claim_digest=args->>'claim_digest'; end if;
  if report.id is null then return '{"error":"unknown_claim"}'; end if;
  if action='recipient' then return theft.nominate(report,args,secret); end if;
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

create function theft.manage_payout(p_report uuid,p_action text,p_version integer,p_request uuid,p_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=operations_private.actor(); u uuid; r theft.reports; p theft.payouts; prior theft.payout_events;
  receipt text:=upper(regexp_replace(trim(coalesce(p_reference,'')),'[[:space:]-]','','g')); fp bytea;
begin
  select unit_id into u from theft.reports where id=p_report and theft.is_bod(actor,unit_id);
  if u is null then raise exception 'Report unavailable' using errcode='42501'; end if;
  if p_request is null or coalesce(p_action,'') not in('approve','start','release','takeover','paid','withdraw') then raise exception 'Invalid payout action'; end if;
  if p_action='paid' and (receipt !~ '^[A-Z0-9]{4,64}$' or length(p_reference)>100) then raise exception 'Enter the GCash transfer reference from the receipt'; end if;
  if p_action<>'paid' and p_reference is not null then raise exception 'Unexpected reference'; end if;
  fp:=sha256(convert_to(p_action||'/'||receipt,'UTF8'));
  perform pg_advisory_xact_lock(hashtextextended(u::text,302));
  select * into r from theft.reports where id=p_report for update;
  select * into prior from theft.payout_events where id=p_request;
  if prior.id is not null then
    if prior.report_id=r.id and prior.actor_id=actor and prior.action=p_action and prior.fingerprint=fp then return theft.board_view(r.id,false); end if;
    raise exception 'Request changed. Refresh the report.'; end if;
  if p_version is distinct from r.revision then raise exception 'This report changed. Refresh before continuing.' using errcode='40001'; end if;
  select * into p from theft.payouts where unit_id=u and incident_id=r.incident_id;
  if p_action='approve' then
    if theft.priority(r)<>'first_confirmed' then raise exception 'Approve only the first verified report after reviewing earlier submissions.'; end if;
    if p.report_id is not null then raise exception 'This incident already has a reward approval.'; end if;
    insert into theft.payouts(report_id,unit_id,incident_id,amount,state) values(r.id,u,r.incident_id,r.reward_amount,'awaiting_recipient');
  else
    if p.report_id is distinct from r.id then raise exception 'No reward on this report.'; end if;
    case p_action
    when 'start' then
      if p.state<>'ready' or theft.priority(r)<>'first_confirmed' then raise exception 'Check the recipient and first-report priority before starting.'; end if;
      update theft.payouts set state='processing',started_at=now(),processor=actor where report_id=r.id;
    when 'takeover' then
      if p.state<>'processing' or theft.is_bod(p.processor,u) then raise exception 'The assigned BOD member is handling this transfer.'; end if;
      update theft.payouts set processor=actor where report_id=r.id;
    when 'release' then
      if p.state<>'processing' or p.processor is distinct from actor then raise exception 'Only the assigned BOD member can release this transfer.'; end if;
      update theft.payouts set state='ready',started_at=null,processor=null where report_id=r.id;
    when 'paid' then
      if p.state<>'processing' or p.processor is distinct from actor then raise exception 'Only the assigned BOD member can record this transfer.'; end if;
      begin
        update theft.payouts set state='paid',paid_at=now(),reference=receipt,secret_id=null where report_id=r.id;
      exception when unique_violation then raise exception 'This GCash reference has already been recorded.'; end;
      delete from vault.secrets where id=p.secret_id and name='theft-recipient-'||r.id::text;
    when 'withdraw' then
      if p.state not in ('awaiting_recipient','ready') then raise exception 'Only an unstarted reward can be returned to review.'; end if;
      delete from theft.payouts where report_id=r.id;
      delete from vault.secrets where id=p.secret_id and name='theft-recipient-'||r.id::text;
    end case;
  end if;
  insert into theft.payout_events(id,report_id,action,actor_id,fingerprint) values(p_request,r.id,p_action,actor,fp);
  update theft.reports set revision=revision+1,last_activity_at=now() where id=r.id;
  return theft.board_view(r.id,false);
end $$;

-- The number is available only to the director who reserved this transfer; it never enters list/detail RPCs.
create function theft.payout_wallet(p_report uuid) returns text language plpgsql security definer set search_path='' as $$
declare actor uuid:=operations_private.actor(); wallet text;
begin
  select v.decrypted_secret into wallet from theft.payouts p join vault.decrypted_secrets v on v.id=p.secret_id
    and v.name='theft-recipient-'||p.report_id::text
    where p.report_id=p_report and p.state='processing' and p.processor=actor and theft.is_bod(actor,p.unit_id);
  if wallet is null then raise exception 'Recipient unavailable for this account or payout stage.' using errcode='42501'; end if;
  return wallet;
end $$;
create function public.theft_manage_payout(p_report uuid,p_action text,p_version integer,p_request uuid,p_reference text)
returns jsonb language sql security invoker set search_path='' as $$select theft.manage_payout(p_report,p_action,p_version,p_request,p_reference)$$;
create function public.theft_payout_recipient(p_report uuid) returns text language sql security invoker set search_path='' as $$select theft.payout_wallet(p_report)$$;

revoke all on function theft.payout_view(theft.reports),theft.payout_admin(theft.reports,uuid),theft.check_payout_review(theft.reports,text,uuid),
  theft.sync_reward_incident(),theft.nominate(theft.reports,jsonb,text),theft.manage_payout(uuid,text,integer,uuid,text),theft.payout_wallet(uuid),
  public.theft_manage_payout(uuid,text,integer,uuid,text),public.theft_payout_recipient(uuid) from public,anon,authenticated;
grant execute on function public.theft_manage_payout(uuid,text,integer,uuid,text),public.theft_payout_recipient(uuid),
  theft.manage_payout(uuid,text,integer,uuid,text),theft.payout_wallet(uuid) to authenticated;
