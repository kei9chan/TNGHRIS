-- No existing badge is modified on installation. Private tables are not Data API resources.
create table private.employee_id_key (
  singleton boolean primary key default true check(singleton),
  secret bytea not null default extensions.gen_random_bytes(32)
);
insert into private.employee_id_key default values;
create table private.employee_id_brand (
  brand text primary key, logo text not null
);
create table private.employee_id_design (
  id uuid primary key default gen_random_uuid(),
  bu uuid not null references public.business_units(id), orientation text not null check(orientation in ('horizontal','vertical')),
  layout jsonb not null, created_by uuid not null, created_at timestamptz not null default clock_timestamp()
);
create index employee_id_design_latest on private.employee_id_design(bu,orientation,created_at desc);
create table private.employee_id_issued (
  employee uuid primary key references public.hris_users(id) on delete cascade,
  bu uuid not null, salt uuid not null, revision uuid not null default gen_random_uuid(),
  orientation text not null, design uuid references private.employee_id_design(id),
  photo uuid, issued_at timestamptz not null default now()
);
create table private.employee_id_events (
  id uuid primary key default gen_random_uuid(), employee uuid, bu uuid, actor uuid,
  action text not null, reason text, occurred_at timestamptz not null default now()
);
create table private.employee_id_retired (badge_hash text primary key, retired_at timestamptz default now());
revoke all on private.employee_id_key,private.employee_id_brand,private.employee_id_design,private.employee_id_issued,private.employee_id_events,private.employee_id_retired from public,anon,authenticated;

-- Use the same compact numeric Code 128 format as Punch Station. Only the station
-- hash and a random per-issue salt are kept with the employee. No raw token in audit.
create function private.employee_id_number(person uuid, salt uuid) returns text
language sql stable set search_path='' as $$
 with token as (select encode(extensions.hmac(convert_to(person::text||':'||salt::text,'UTF8'),secret,'sha256'),'hex') h from private.employee_id_key)
 select string_agg(lpad(((('x'||substr(h,1+i*10,10))::bit(40)::bigint)%1000000)::text,6,'0'),'' order by i)
 from token cross join generate_series(0,3) i
$$;
revoke all on function private.employee_id_number(uuid,uuid) from public,anon,authenticated;

-- A replacement through either HR screen also invalidates unused badge tickets.
create function private.employee_id_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and new.badge_hash is not distinct from old.badge_hash then return new;end if;
  if new.badge_hash is not null and exists(select from private.employee_id_retired where badge_hash=new.badge_hash) then
    raise exception 'This barcode has been retired. Generate a new one.';
  end if;
  if tg_op='UPDATE' and old.badge_hash is not null then
    insert into private.employee_id_retired(badge_hash) values(old.badge_hash) on conflict do nothing;
    update punch_station.tickets set used=true where employee_id=old.employee_id and method='BADGE' and not used and expires_at>now();
    delete from private.employee_id_issued where employee=old.employee_id;
  end if;
  return new;
end $$;
revoke all on function private.employee_id_guard() from public,anon,authenticated;
create trigger employee_id_guard before insert or update of badge_hash on punch_station.credentials for each row execute function private.employee_id_guard();

create function private.employee_id_exit() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (new.business_unit_id is distinct from old.business_unit_id or lower(coalesce(new.status,''))<>'active'
     or new.is_duplicate is true or lower(trim(coalesce(new.employment_status,''))) in ('resigned','terminated','separated','inactive','retired','end of contract','awol')
     or new.end_date<(now() at time zone 'Asia/Manila')::date)
    and exists(select from private.employee_id_issued where employee=new.id) then
    update punch_station.credentials set badge_hash=null where employee_id=new.id;
    insert into private.employee_id_events(employee,bu,actor,action) values(new.id,old.business_unit_id,public.current_hris_user_id(),'employment or unit change');
 end if;
 return new;
end $$;
revoke all on function private.employee_id_exit() from public,anon,authenticated;
create trigger employee_id_exit after update of business_unit_id,status,is_duplicate,employment_status,end_date on public.hris_users for each row execute function private.employee_id_exit();

create function private.employee_id_cards(p_action text,p_unit uuid,p_employee uuid,p_options jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=public.current_hris_user_id(); staff boolean; allowed uuid[]; unit_id uuid:=p_unit;
 h public.hris_users; c punch_station.credentials; card private.employee_id_issued;
 unit_name text; brand_key text; brand_logo text; unit_logo text; picture uuid; photo_path text;
 design_id uuid; design_data jsonb; dir text:=coalesce(p_options->>'orientation','horizontal');
 result jsonb; token text; nonce uuid; reason text:=btrim(coalesce(p_options->>'reason','')); scope jsonb;
begin
 if actor is null or auth.uid() is null then raise exception 'Sign in required' using errcode='42501';end if;
 staff:=coalesce(public.current_hris_roles() && array['HR Manager','HR Staff','Admin'],false);
 if p_action is null or p_action not in ('units','list','save','view','issue','replace','revoke','refresh') then raise exception 'Invalid ID operation';end if;
 if dir not in ('horizontal','vertical') then raise exception 'Select an orientation';end if;
 if staff then
   scope:=public.current_data_scope();
   select coalesce(array_agg(b.id),'{}') into allowed from public.business_units b
   where (scope->>'type'='GLOBAL' or (scope->>'type'='SPECIFIC' and (scope->'allowedBuIds') ? b.id::text)
    or (scope->>'type'='HOME_ONLY' and exists(select from public.hris_users me where me.id=actor and me.business_unit_id=b.id)))
   and (public.has_feature_permission('Employees','view') or public.has_feature_permission('EmployeeList','view') or public.has_active_role('Admin'));
 end if;
 if p_action='units' and staff then
   return (select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name),'[]') from public.business_units b where b.id=any(allowed));
 end if;
 if p_action in ('view','issue','replace','revoke','refresh') then
   if p_action='view' then select * into h from public.hris_users where id=p_employee;
   else select * into h from public.hris_users where id=p_employee for update;end if;
   if h.id is null or (p_action<>'view' and p_unit is distinct from h.business_unit_id)
      or (p_employee<>actor and public.can_access_hris_user(h.id) is not true) then
     raise exception 'Employee unavailable' using errcode='42501';end if;
   unit_id:=h.business_unit_id;
 end if;
 if (p_action='view' and actor=p_employee) is not true and (staff and unit_id=any(allowed)) is not true then
   raise exception 'HR access to this business unit required' using errcode='42501';end if;
 select b.name,case when l.is_removed is not true then l.logo_path end into unit_name,unit_logo
 from public.business_units b left join public.business_unit_logos l on l.business_unit_id=b.id where b.id=unit_id;
 if unit_name is null then return null;end if;
 brand_key:=case when unit_name ilike 'Gootopia%' then 'gootopia' when unit_name ilike 'Bakebe%' then 'bakebe'
   when unit_name ilike '%Fun Roof%' then 'fun-roof' when unit_name ilike '%Dessert Museum%' then 'tdm'
   when unit_name ilike 'Inflatable%' then 'inflatable' else 'tng' end;
 select logo into brand_logo from private.employee_id_brand where brand=brand_key;
 if brand_key='tng' and unit_name ilike 'TNG%' then
   select split_part(t.logo_url,'/object/public/application-page-assets/',2) into unit_logo
    from public.applicant_page_themes t where t.business_unit_id=unit_id and t.is_active
    and t.logo_url like '%/object/public/application-page-assets/%' order by t.updated_at desc limit 1;
 end if;
 result:=jsonb_build_object('unit',unit_id,'unitName',unit_name,'brand',brand_key,'logo',brand_logo,'logoPath',unit_logo,'logoBucket',case when unit_name ilike 'TNG%' then 'application-page-assets' else 'business-unit-logos' end);
 if p_action='list' then
   return result||jsonb_build_object('designs',(select coalesce(jsonb_object_agg(d.orientation,jsonb_build_object('id',d.id,'layout',d.layout)),'{}') from
      (select distinct on (orientation) * from private.employee_id_design where bu=unit_id order by orientation,created_at desc) d),
     'people',(select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'name',u.full_name,'number',u.employee_id,'position',u.position,'department',u.department,
      'photo',f.storage_path,'photoId',f.id,'badge',k.badge_hash is not null,'blocked',k.active is false,
      'issued',i.employee is not null,'orientation',i.orientation,'revision',coalesce(i.revision::text,case when k.badge_hash is not null then md5(k.badge_hash) else '' end))
       order by u.full_name,u.id),'[]')
      from public.hris_users u left join punch_station.credentials k on k.employee_id=u.id
      left join private.employee_id_issued i on i.employee=u.id and i.bu=unit_id
      left join lateral (select z.storage_path,z.id from public.employee_profile_photos z where z.employee_id=u.id order by z.created_at desc,z.id desc limit 1) f on true
      where u.business_unit_id=unit_id and public.can_access_hris_user(u.id)
       and lower(trim(u.status))='active' and not coalesce(u.is_duplicate,false)
       and lower(trim(coalesce(u.employment_status,''))) not in ('resigned','terminated','separated','inactive','retired','end of contract','awol')
       and (u.end_date is null or u.end_date>=(now() at time zone 'Asia/Manila')::date)));
 end if;
 if p_action='save' then
   perform pg_advisory_xact_lock(hashtextextended('id-layout:'||unit_id::text||dir,0));
   design_data:=p_options->'layout';
   if jsonb_typeof(design_data) is distinct from 'object' or octet_length(design_data::text)>2100000
     or jsonb_typeof(design_data->'items') is distinct from 'object'
     or (design_data->>'accent') is null or (design_data->>'accent')!~'^#[0-9a-fA-F]{6}$'
     or exists(select from unnest(array['logo','background']) k where coalesce(design_data->>k,'')<>'' and
       (design_data->>k)!~'^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$') then raise exception 'Invalid template or artwork too large.';end if;
   select id into design_id from private.employee_id_design where bu=unit_id and orientation=dir order by created_at desc limit 1;
   if coalesce(design_id::text,'') is distinct from (p_options->>'design') then raise exception 'Template changed. Reload before saving.';end if;
   insert into private.employee_id_design(bu,orientation,layout,created_by) values(unit_id,dir,design_data,actor) returning id into design_id;
   insert into private.employee_id_events(bu,actor,action) values(unit_id,actor,'save '||dir);
   return jsonb_build_object('id',design_id);
 end if;
 if lower(trim(coalesce(h.status,'')))<>'active' or coalesce(h.is_duplicate,false)
    or lower(trim(coalesce(h.employment_status,''))) in ('resigned','terminated','separated','inactive','retired','end of contract','awol')
    or h.end_date<(now() at time zone 'Asia/Manila')::date then return null;end if;
 if p_action='view' then
   select * into c from punch_station.credentials where employee_id=h.id;
 else
   select * into c from punch_station.credentials where employee_id=h.id for update;
 end if;
 select * into card from private.employee_id_issued where employee=h.id and bu=unit_id;
 if p_action<>'view' then
   if coalesce(card.revision::text,case when c.badge_hash is not null then md5(c.badge_hash) else '' end) is distinct from p_options->>'revision'
      then raise exception 'ID changed. Refresh before continuing.';end if;
   if (p_action='issue' and c.badge_hash is not null) or (p_action in ('replace','revoke') and c.badge_hash is null)
      or (p_action='refresh' and card.employee is null) then raise exception 'ID status changed. Refresh before continuing.';end if;
   if p_action in ('replace','revoke') and length(reason) not between 3 and 240 then raise exception 'Enter a reason for the change.';end if;
   if p_action='revoke' then
     update punch_station.credentials set badge_hash=null where employee_id=h.id;
   else
     if c.active is false then raise exception 'Access is suspended. Contact the HR Head.';end if;
     select id into design_id from private.employee_id_design where bu=unit_id and orientation=dir order by created_at desc limit 1;
     if coalesce(design_id::text,'') is distinct from (p_options->>'design') then raise exception 'Template changed. Refresh before issuing.';end if;
     select id into picture from public.employee_profile_photos where employee_id=h.id order by created_at desc,id desc limit 1;
     if coalesce(picture::text,'') is distinct from (p_options->>'photoId') then raise exception 'Portrait changed. Refresh and check the new photo.';end if;
     if p_action='refresh' then
       update private.employee_id_issued set design=design_id,orientation=dir,photo=picture,revision=gen_random_uuid() where employee=h.id;
     else
       nonce:=gen_random_uuid();
       token:=private.employee_id_number(h.id,nonce);
       insert into punch_station.credentials(employee_id,badge_hash,active) values(h.id,punch_station.hash(token),true)
       on conflict(employee_id) do update set badge_hash=excluded.badge_hash
         where punch_station.credentials.active is true and punch_station.credentials.badge_hash is not distinct from c.badge_hash;
       if not found then raise exception 'Access changed. Refresh before continuing.';end if;
       insert into private.employee_id_issued(employee,bu,salt,orientation,design,photo) values(h.id,unit_id,nonce,dir,design_id,picture);
     end if;
   end if;
   insert into private.employee_id_events(employee,bu,actor,action,reason) values(h.id,unit_id,actor,p_action,left(reason,240));
   return jsonb_build_object('ok',true);
 end if;
 if c.active is not true or card.employee is null then return null;end if;
 token:=private.employee_id_number(h.id,card.salt);
 if c.badge_hash is distinct from punch_station.hash(token) then return null;end if;
 select f.storage_path into photo_path from public.employee_profile_photos f where f.id=card.photo and f.employee_id=h.id;
 select layout into design_data from private.employee_id_design where id=card.design and bu=unit_id;
 return result||jsonb_build_object('name',h.full_name,'number',h.employee_id,'position',h.position,'department',h.department,'id',h.id,
    'photo',photo_path,'issuedAt',card.issued_at,'orientation',card.orientation,'layout',design_data,'token',token,'revision',card.revision);
end $$;
revoke all on function private.employee_id_cards(text,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.employee_id_cards(text,uuid,uuid,jsonb) to authenticated;
create function public.employee_id_cards(p_action text,p_unit uuid default null,p_employee uuid default null,p_options jsonb default '{}')
returns jsonb language sql security invoker set search_path=''
return private.employee_id_cards(p_action,p_unit,p_employee,p_options);
revoke all on function public.employee_id_cards(text,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.employee_id_cards(text,uuid,uuid,jsonb) to authenticated;
