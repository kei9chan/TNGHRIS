-- Registry is separate from operational assignments. No backfill to employee or payroll tables.
create table private.employer_entities(
 id uuid primary key default gen_random_uuid(), name text not null unique check(length(trim(name)) between 2 and 180),
 evidence text not null, actor uuid, recorded timestamptz not null default now()
);
create unique index employer_name_unique on private.employer_entities(lower(trim(name)));
create table private.employer_units(
 unit_id uuid primary key, entity uuid not null references private.employer_entities,
 evidence text not null, actor uuid, recorded timestamptz not null default now()
);
create table private.employer_history(
 rev bigint generated always as identity primary key, person uuid not null,
 event text not null check(event in ('baseline','assignment','confirm','flag','resolve','location')),
 entity uuid references private.employer_entities, unit_id uuid, dept uuid, site uuid, site_name text,
 evidence text not null, actor uuid, recorded timestamptz not null default clock_timestamp()
);
create index employer_person_history on private.employer_history(person,rev desc);
create unique index one_employer_confirmation on private.employer_history(person) where event='confirm';
create table private.employer_authorities(
 id uuid primary key default gen_random_uuid(), entity uuid not null references private.employer_entities,
 person uuid not null, mandate text not null check(length(trim(mandate)) between 4 and 160),
 starts date not null, ends date not null check(ends>=starts), evidence text not null,
 actor uuid not null check(actor<>person),recorded timestamptz not null default now()
);
create table private.employer_revocations(
 authority uuid primary key references private.employer_authorities,
 evidence text not null, actor uuid not null,recorded timestamptz not null default now()
);
do $$
declare t text;
begin
 foreach t in array array['employer_entities','employer_units','employer_history','employer_authorities','employer_revocations'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;

-- Import existing private labels as reference evidence only. Fresh installations start empty.
do $$
begin
 if to_regclass('private.rsvp_unit_employers') is not null then
  insert into private.employer_entities(name,evidence)
    select distinct trim(employer),'Existing notice mapping' from private.rsvp_unit_employers where nullif(trim(employer),'') is not null;
  insert into private.employer_units(unit_id,entity,evidence)
    select m.unit,e.id,'Existing notice mapping' from private.rsvp_unit_employers m
    join private.employer_entities e on e.name=trim(m.employer);
 end if;
end $$;

create function private.employer_pay(person_id uuid) returns table(company uuid,conflict boolean)
language sql stable set search_path='' as $$
 select case when count(*)=count(m.entity) and count(distinct m.entity)=1 then min(m.entity::text)::uuid end,
   count(*)<>count(m.entity) or count(distinct m.entity)>1
 from public.payroll_pay_packages p left join public.payroll_access_scopes s on s.id=p.scope_id
 left join private.employer_units m on m.unit_id=s.business_unit_id
 where p.employee_id=person_id and p.status='approved' and p.approval_state='approved'
 and p.stream='employee_payroll' and p.effective_from<=(now() at time zone 'Asia/Manila')::date
$$;
revoke all on function private.employer_pay(uuid) from public,anon,authenticated;
insert into private.employer_history(person,event,entity,unit_id,dept,evidence)
 select h.id,'baseline',m.entity,h.business_unit_id,h.department_id,
 case when p.conflict or p.company is distinct from m.entity and p.company is not null then 'Payroll discrepancy'
 when m.entity is null then 'No unit mapping' when p.company is null then 'Unit mapping only'
 else 'Payroll and unit agree' end
 from public.hris_users h left join private.employer_units m on m.unit_id=h.business_unit_id
 cross join lateral private.employer_pay(h.id) p;

create function private.track_employer_assignment() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' or (old.business_unit_id,old.department_id) is distinct from (new.business_unit_id,new.department_id) then
  insert into private.employer_history(person,event,entity,unit_id,dept,evidence,actor)
   values(new.id,case when tg_op='INSERT' then 'baseline' else 'assignment' end,
    (select entity from private.employer_units where unit_id=new.business_unit_id),
    new.business_unit_id,new.department_id,case when tg_op='INSERT' then 'New account' else 'Operational assignment changed' end,
    (select id from public.hris_users where auth_user_id=auth.uid() limit 1));
 end if;
 return new;
end $$;
revoke all on function private.track_employer_assignment() from public,anon,authenticated;
create trigger employer_assignment_history after insert or update of business_unit_id,department_id on public.hris_users
 for each row execute function private.track_employer_assignment();

-- Profile edits, imports and PANs cannot change the recorded employer. Explicit review flags suspend reliance.
create view private.employer_roster as
 select h.id,h.full_name as name,h.employee_id as number,h.status,h.business_unit_id as unit_id,b.name as unit,
 d.name as department,branch.location as branch,case when loc.site is not null then loc.site_name end as location,
 base.entity as baseline, confirmed.entity as employer,m.entity as mapped,p.company as payroll,
 last_event.rev,
 case when decision.event='flag' then 'Flagged'
 when p.conflict or (p.company is not null and p.company is distinct from coalesce(confirmed.entity,base.entity,m.entity))
 or (coalesce(confirmed.entity,base.entity) is not null and m.entity is distinct from coalesce(confirmed.entity,base.entity))
 or (h.department_id is not null and d.business_unit_id is distinct from h.business_unit_id)
 or (loc.site is not null and (s.id is null or s.business_unit_id is distinct from h.business_unit_id))
 then 'Conflict'
 when m.entity is null then 'Unmapped'
 when confirmed.entity is not null then 'Confirmed'
 when p.company=m.entity then 'Payroll match'
 else 'Review' end as state
 from public.hris_users h left join public.business_units b on b.id=h.business_unit_id
 left join public.departments d on d.id=h.department_id
 left join employee_lifecycle.locations branch on branch.employee=h.id
 left join private.employer_units m on m.unit_id=h.business_unit_id
 cross join lateral private.employer_pay(h.id) p
 left join lateral (select entity from private.employer_history where person=h.id and event in ('baseline','assignment') and entity is not null order by rev limit 1) base on true
 left join private.employer_history confirmed on confirmed.person=h.id and confirmed.event='confirm'
 left join lateral (select event from private.employer_history where person=h.id and event in ('confirm','flag','resolve') order by rev desc limit 1) decision on true
 left join lateral (select site,site_name from private.employer_history where person=h.id and event='location' order by rev desc limit 1) loc on true
 left join public.sites s on s.id=loc.site
 left join lateral (select rev from private.employer_history where person=h.id order by rev desc limit 1) last_event on true
 where not coalesce(h.is_duplicate,false) and coalesce(h.registration_status,'Approved')='Approved';
revoke all on private.employer_roster from public,anon,authenticated,service_role;

create function public.employer_registry(action text default 'read',args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=public.current_hris_user_id(); board boolean; who uuid; org uuid; target uuid;
 note text:=trim(args->>'evidence'); item private.employer_roster; label text;
 today date:=(now() at time zone 'Asia/Manila')::date;
begin
 if public.file_review_access() is not true or me is null then raise insufficient_privilege; end if;
 select bool_or(ur.role_id='Board of Director') into board from public.user_roles ur
 join public.roles ro on ro.id=ur.role_id and ro.is_active join public.hris_users h on h.id=ur.user_id
 where ur.user_id=me and h.auth_user_id=auth.uid() and h.status='Active' and not coalesce(h.is_duplicate,false)
 and ur.scope_type='GLOBAL' and ur.is_active and ur.role_id in ('HR Manager','Board of Director');
 if board is null then raise insufficient_privilege; end if;
 who:=(args->>'person')::uuid; org:=(args->>'entity')::uuid; target:=(args->>'target')::uuid;
 if action='history' then
  return (select coalesce(jsonb_agg(jsonb_build_object('event',l.event,'recorded',l.recorded,'evidence',l.evidence,
    'company',e.name,'unit',b.name,'department',d.name,'site',l.site_name,'actor',a.full_name) order by l.rev desc),'[]')
    from private.employer_history l left join public.hris_users a on a.id=l.actor
    left join private.employer_entities e on e.id=l.entity left join public.business_units b on b.id=l.unit_id
    left join public.departments d on d.id=l.dept where l.person=who);
 end if;
 if action is distinct from 'read' then
  if coalesce(length(note),0) not between 6 and 240 or note ~ '[[:cntrl:]]' then raise exception 'Provide a document reference'; end if;
  if action in ('confirm','flag','resolve','location','authorize') then
   if who is null or who=me then raise insufficient_privilege; end if;
   perform 1 from public.hris_users where id=who for update;
   select * into item from private.employer_roster where id=who;
   if not found or item.status is distinct from 'Active' or item.rev is distinct from (args->>'rev')::bigint then
    raise exception 'Refresh the employee record'; end if;
  end if;
  if action in ('confirm','flag','resolve','location') then
   if action='confirm' and (item.employer is not null or item.state not in ('Review','Payroll match') or org is null or org is distinct from item.mapped) then
    raise exception 'Resolve employer discrepancy first'; end if;
   if action='resolve' and (not board or item.state<>'Flagged') then raise insufficient_privilege; end if;
   if action='location' and target is not null then
    select name into strict label from public.sites where id=target and business_unit_id=item.unit_id;
   end if;
   insert into private.employer_history(person,event,entity,unit_id,dept,site,site_name,evidence,actor)
    values(who,action,case when action='confirm' then org else item.employer end,item.unit_id,
      (select department_id from public.hris_users where id=who),case when action='location' then target end,label,note,me);
  elsif not board then raise insufficient_privilege;
  elsif action='company' then
   insert into private.employer_entities(name,evidence,actor) values(trim(args->>'name'),note,me);
  elsif action='map' then
   insert into private.employer_units(unit_id,entity,evidence,actor)
    values((select id from public.business_units where id=target),org,note,me);
  elsif action='authorize' then
   if org is null or (args->>'ends')::date<today or (args->>'starts')::date<today then raise exception 'Use current or future validity dates'; end if;
   insert into private.employer_authorities(entity,person,mandate,starts,ends,evidence,actor)
    values(org,who,trim(args->>'mandate'),(args->>'starts')::date,(args->>'ends')::date,note,me);
  elsif action='revoke' then
   insert into private.employer_revocations(authority,evidence,actor) values(target,note,me);
  else raise exception 'Unsupported registry operation'; end if;
 end if;
 return jsonb_build_object('viewer',me,'board',board,
  'companies',(select coalesce(jsonb_agg(e order by e.name),'[]') from private.employer_entities e),
  'units',(select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'entity',m.entity,'evidence',m.evidence) order by b.name),'[]')
    from public.business_units b left join private.employer_units m on m.unit_id=b.id),
  'sites',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'unit',s.business_unit_id) order by s.name),'[]') from public.sites s),
  'people',(select coalesce(jsonb_agg(p order by p.name),'[]') from private.employer_roster p where p.status='Active' or exists(select from private.employer_history h where h.person=p.id and h.event<>'baseline')),
  'authorities',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'entity',a.entity,'name',h.full_name,'mandate',a.mandate,
    'starts',a.starts,'ends',a.ends,'evidence',a.evidence,'revocation',r.evidence,
    'state',case when r.authority is not null then 'Revoked' when h.status is distinct from 'Active' or coalesce(h.is_duplicate,false) then 'Inactive'
     when a.ends<today then 'Expired' when a.starts>today then 'Scheduled' else 'Active' end) order by a.recorded desc),'[]')
   from private.employer_authorities a left join public.hris_users h on h.id=a.person left join private.employer_revocations r on r.authority=a.id));
end $$;
revoke all on function public.employer_registry(text,jsonb) from public,anon;
grant execute on function public.employer_registry(text,jsonb) to authenticated;

-- Keep prior notice checks intact. Stop release if a reassignment could switch the named employer.
do $outer$
begin
 if to_regprocedure('private.rsvp_employer(uuid,uuid)') is not null then
  alter function private.rsvp_employer(uuid,uuid) rename to rsvp_employer_before_registry;
  execute $ddl$
   create function private.rsvp_employer(uid uuid,home_unit uuid) returns table(employer text,employer_source text)
   language sql stable security definer set search_path='' as $body$
    select case when guard.blocked then null else prior.employer end,
           case when guard.blocked then 'conflict' else prior.employer_source end
    from private.rsvp_employer_before_registry(uid,home_unit) prior
    left join private.employer_roster p on p.id=uid
    left join private.employer_entities e on e.id=coalesce(p.employer,p.baseline)
    cross join lateral (select p.state='Flagged' or p.unit_id is distinct from home_unit or
      (e.id is not null and prior.employer is distinct from e.name) as blocked) guard
   $body$
  $ddl$;
  revoke all on function private.rsvp_employer(uuid,uuid),private.rsvp_employer_before_registry(uuid,uuid) from public,anon,authenticated;
 end if;
end $outer$;
