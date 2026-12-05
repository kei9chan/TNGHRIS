create schema disposal;
revoke all on schema disposal from public, anon, authenticated;
grant usage on schema disposal to authenticated;

create table disposal.checks (
  id uuid primary key,
  unit_id uuid not null references public.business_units(id),
  station text not null check (length(trim(station)) between 1 and 100),
  checker_id uuid not null references public.hris_users(id),
  checked_at timestamptz not null default now(),
  found boolean not null,
  item text,
  secured_by text,
  witness_id uuid references public.hris_users(id),
  witnessed_at timestamptz,
  check ((witness_id is null) = (witnessed_at is null)),
  check (witness_id is distinct from checker_id),
  check (case when found then
    coalesce(length(trim(item)), 0) between 1 and 500 and
    coalesce(length(trim(secured_by)), 0) between 1 and 150
    else item is null and secured_by is null end)
);
create index disposal_checks_unit_time on disposal.checks(unit_id, checked_at desc);
create index disposal_checks_awaiting on disposal.checks(unit_id, checked_at) where witness_id is null;

-- Only exceptions have a photo. Save it in the same transaction as the check.
create table disposal.photos (
  check_id uuid primary key references disposal.checks(id),
  jpeg bytea not null check (octet_length(jpeg) between 4 and 512000)
);
alter table disposal.checks enable row level security;
alter table disposal.photos enable row level security;
revoke all on disposal.checks, disposal.photos from public, anon, authenticated;

create function disposal.in_unit(employee uuid, unit uuid) returns boolean
language sql stable set search_path = '' as $$
  select operations_private.member(employee, unit) or operations_private.manager(unit)
$$;

create function disposal.record_check(p_id uuid, p_unit uuid, p_station text, p_found boolean,
  p_item text, p_secured_by text, p_photo text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := operations_private.actor();
  saved disposal.checks;
  photo bytea;
begin
  if p_unit is null or not disposal.in_unit(actor,p_unit) or not exists
     (select 1 from public.business_units where id=p_unit) then
    raise exception 'Choose an authorized business unit' using errcode='42501';
  end if;
  if not private.business_unit_operating(p_unit) then raise exception 'This business unit is inactive'; end if;
  p_station := trim(p_station);
  p_item := nullif(trim(p_item),'');
  p_secured_by := nullif(trim(p_secured_by),'');
  if p_id is null or coalesce(length(p_station),0) not between 1 and 100 or p_found is null then
    raise exception 'Enter a station and select a result';
  end if;
  if p_found then
    if coalesce(length(p_item),0) not between 1 and 500 or coalesce(length(p_secured_by),0) not between 1 and 150 then
      raise exception 'Describe the item and record who secured it';
    end if;
    if coalesce(length(p_photo),0) not between 8 and 682668 then raise exception 'Attach a JPEG photo up to 500 KB'; end if;
    photo := decode(p_photo,'base64');
    if octet_length(photo) not between 4 and 512000 or substring(photo from 1 for 2) <> decode('ffd8','hex')
      or substring(photo from octet_length(photo)-1 for 2) <> decode('ffd9','hex') then
      raise exception 'Attach a JPEG photo up to 500 KB';
    end if;
  elsif p_item is not null or p_secured_by is not null or p_photo is not null then
    raise exception 'Select Item found to attach item details';
  end if;

  insert into disposal.checks(id,unit_id,checker_id,station,found,item,secured_by)
    values(p_id,p_unit,actor,p_station,p_found,p_item,p_secured_by)
    on conflict(id) do nothing returning * into saved;
  if saved.id is null then
    select * into saved from disposal.checks where id=p_id;
    if (saved.unit_id,saved.checker_id,saved.station,saved.found,saved.item,saved.secured_by)
      is distinct from (p_unit,actor,p_station,p_found,p_item,p_secured_by)
      or (select jpeg from disposal.photos where check_id=p_id) is distinct from photo then
      raise exception 'This check was already submitted with different details';
    end if;
    return p_id;
  end if;
  if p_found then
    insert into disposal.photos(check_id,jpeg) values(p_id,photo);
    insert into public.notifications(user_id,type,title,message,link,related_entity_id,dedupe_key)
      select distinct r.user_id::text,'info','Disposal Check · item found',
        b.name || ' · ' || p_station || ' · ' || to_char(saved.checked_at at time zone 'Asia/Manila','HH24:MI') || ' Manila',
        '/operations?view=Disposal%20Check&unit=' || p_unit::text || '&day=' ||
          to_char(saved.checked_at at time zone 'Asia/Manila','YYYY-MM-DD') || '&check=' || p_id::text,
        p_id::text,'disposal-found:' || p_id::text
      from public.user_roles r join public.business_units b on b.id=p_unit
      where r.role_id='Board of Director' and r.is_active
        and operations_private.role_unit(r.user_id,p_unit,array['Board of Director'])
      on conflict do nothing;
  end if;
  return p_id;
end $$;

create function disposal.witness_check(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := operations_private.actor(); entry disposal.checks;
begin
  select * into entry from disposal.checks where id=p_id for update;
  if entry.id is null or not disposal.in_unit(actor,entry.unit_id) then
    raise exception 'Check unavailable' using errcode='42501';
  end if;
  if entry.checker_id=actor then raise exception 'A different employee must witness this check'; end if;
  if entry.witness_id=actor then return; end if;
  if entry.witness_id is not null then raise exception 'Another witness has already confirmed this check'; end if;
  update disposal.checks set witness_id=actor,witnessed_at=now() where id=p_id;
end $$;

create function disposal.read_log(p_unit uuid,p_day date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid := operations_private.actor();
  today date := (now() at time zone 'Asia/Manila')::date;
  start_time timestamptz := p_day::timestamp at time zone 'Asia/Manila';
  end_time timestamptz := (p_day+1)::timestamp at time zone 'Asia/Manila';
  result jsonb;
begin
  if p_day is null then raise exception 'Choose a date'; end if;
  if p_unit is not null and not disposal.in_unit(actor,p_unit) then
    raise exception 'Choose an authorized business unit' using errcode='42501';
  end if;
  with units as materialized (
    select b.id,b.name,private.business_unit_operating(b.id) as active,
           private.business_unit_operating(b.id,p_day) as operating_on_day
    from public.business_units b where (p_unit is null or b.id=p_unit) and disposal.in_unit(actor,b.id)
  ), entries as (
    select c.id,c.unit_id,u.name as unit_name,c.station,c.checked_at,c.found,c.item,c.secured_by,
           h.full_name as checker,w.full_name as witness,c.witnessed_at,
           c.witness_id is null and c.checker_id<>actor as can_witness,
           c.found and (actor in(c.checker_id,c.witness_id) or operations_private.manager(c.unit_id)) is true as can_view_photo,
           c.checked_at < start_time as carried_over
    from disposal.checks c join units u on u.id=c.unit_id join public.hris_users h on h.id=c.checker_id
    left join public.hris_users w on w.id=c.witness_id
    where (c.checked_at>=start_time and c.checked_at<end_time)
       or (p_day=today and c.witness_id is null and c.checked_at<start_time)
  )
  select jsonb_build_object(
    'units',coalesce((select jsonb_agg(to_jsonb(u) order by name) from units u),'[]'::jsonb),
    'entries',coalesce((select jsonb_agg(to_jsonb(e) order by checked_at desc,id) from entries e),'[]'::jsonb)
  ) into result;
  return result;
end $$;

create function disposal.read_photo(p_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := operations_private.actor(); photo text;
begin
  select replace(encode(p.jpeg,'base64'),chr(10),'') into photo
  from disposal.photos p join disposal.checks c on c.id=p.check_id
  where c.id=p_id and disposal.in_unit(actor,c.unit_id)
    and (actor in(c.checker_id,c.witness_id) or operations_private.manager(c.unit_id));
  if photo is null then raise exception 'Photo unavailable' using errcode='42501'; end if;
  return photo;
end $$;

-- The public API uses invoker wrappers. Only validated operations can touch private rows.
create function public.ops_disposal_record(p_id uuid,p_unit uuid,p_station text,p_found boolean,
  p_item text,p_secured_by text,p_photo text) returns uuid language sql security invoker set search_path = '' as $$
  select disposal.record_check(p_id,p_unit,p_station,p_found,p_item,p_secured_by,p_photo)
$$;
create function public.ops_disposal_witness(p_id uuid) returns void language sql security invoker set search_path = '' as $$
  select disposal.witness_check(p_id)
$$;
create function public.ops_disposal_log(p_unit uuid,p_day date) returns jsonb language sql stable security invoker set search_path = '' as $$
  select disposal.read_log(p_unit,p_day)
$$;
create function public.ops_disposal_photo(p_id uuid) returns text language sql stable security invoker set search_path = '' as $$
  select disposal.read_photo(p_id)
$$;

revoke all on all functions in schema disposal from public,anon,authenticated;
grant execute on function disposal.record_check(uuid,uuid,text,boolean,text,text,text),disposal.witness_check(uuid),
  disposal.read_log(uuid,date),disposal.read_photo(uuid) to authenticated;
revoke all on function public.ops_disposal_record(uuid,uuid,text,boolean,text,text,text),public.ops_disposal_witness(uuid),
  public.ops_disposal_log(uuid,date),public.ops_disposal_photo(uuid) from public,anon,authenticated;
grant execute on function public.ops_disposal_record(uuid,uuid,text,boolean,text,text,text),public.ops_disposal_witness(uuid),
  public.ops_disposal_log(uuid,date),public.ops_disposal_photo(uuid) to authenticated;
