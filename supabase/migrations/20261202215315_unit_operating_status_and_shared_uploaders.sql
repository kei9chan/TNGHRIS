create table private.business_unit_operating_history (
 unit uuid not null references public.business_units(id),
 effective_day date not null, operating boolean not null,
 changed_by uuid references public.hris_users(id), primary key(unit,effective_day)
);
alter table private.business_unit_operating_history enable row level security;
revoke all on private.business_unit_operating_history from public,anon,authenticated;
create function private.business_unit_operating(p_unit uuid,p_day date default (now() at time zone 'Asia/Manila')::date)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select operating from private.business_unit_operating_history where unit=p_unit and effective_day<=p_day order by effective_day desc limit 1),true)
$$;
revoke all on function private.business_unit_operating(uuid,date) from public,anon,authenticated;

insert into private.business_unit_operating_history(unit,effective_day,operating)
select id,(now() at time zone 'Asia/Manila')::date,false from public.business_units where name='Gootopia SM North Edsa';

create function public.inactive_business_unit_ids() returns setof uuid language sql stable security definer set search_path='' as $$
 select id from public.business_units where not private.business_unit_operating(id)
$$;
create function public.set_business_unit_operating(p_unit uuid,p_operating boolean) returns void language plpgsql security definer set search_path='' as $$
declare actor uuid:=inventory_recon.actor();
begin
 if not public.has_feature_permission('Departments','manage') or not operations_private.role_unit(actor,p_unit,array['Admin','Board of Director','HR Manager']) then
   raise exception 'Unit administration permission required' using errcode='42501';
 end if;
 insert into private.business_unit_operating_history(unit,effective_day,operating,changed_by)
 values(p_unit,(now() at time zone 'Asia/Manila')::date,p_operating,actor)
 on conflict(unit,effective_day) do update set operating=excluded.operating,changed_by=excluded.changed_by;
end $$;
create function public.inventory_uploader_search(p_unit uuid,p_search text)
returns table(id uuid,name text,code text,home_unit text) language plpgsql stable security definer set search_path='' as $$
declare term text:=lower(btrim(p_search));
begin
 if not inventory_recon.capability(p_unit,'manage') then raise exception 'Unit administration permission required' using errcode='42501';end if;
 if length(term)<2 then return; end if;
 return query select h.id,h.full_name::text,h.employee_id::text,b.name::text from public.hris_users h
 left join public.business_units b on b.id=h.business_unit_id where lower(h.status)='active'
 and (strpos(lower(h.full_name),term)>0 or strpos(lower(h.employee_id::text),term)>0)
 order by h.full_name,h.id limit 30;
end $$;
revoke all on function public.inventory_uploader_search(uuid,text),public.inactive_business_unit_ids(),public.set_business_unit_operating(uuid,boolean) from public,anon;
grant execute on function public.inventory_uploader_search(uuid,text),public.inactive_business_unit_ids(),public.set_business_unit_operating(uuid,boolean) to authenticated;

do $migration$
declare definition text:=pg_get_functiondef('inventory_recon.capability(uuid,text)'::regprocedure);
begin
 if strpos(definition,$old$g.unit=u and g.user_id=a and operations_private.member(a,u)$old$)=0 then raise exception 'Unexpected inventory_recon.capability(uuid,text) body'; end if;
 execute replace(definition,$old$g.unit=u and g.user_id=a and operations_private.member(a,u)$old$,$new$g.unit=u and g.user_id=a$new$);
end $migration$;

do $migration$
declare definition text:=pg_get_functiondef('inventory_recon.mutate(text,uuid,integer,uuid,jsonb)'::regprocedure);
begin
 if strpos(definition,$old$if not exists(select 1 from public.hris_users h where h.id=(p_payload->>'user_id')::uuid and h.business_unit_id=u and lower(h.status)='active') then raise exception 'Choose an active unit employee';end if;$old$)=0 then raise exception 'Unexpected inventory_recon.mutate(text,uuid,integer,uuid,jsonb) body'; end if;
 execute replace(definition,$old$if not exists(select 1 from public.hris_users h where h.id=(p_payload->>'user_id')::uuid and h.business_unit_id=u and lower(h.status)='active') then raise exception 'Choose an active unit employee';end if;$old$,$new$if (p_payload->>'enabled')::boolean and (not private.business_unit_operating(u) or not exists(select 1 from public.hris_users h where h.id=(p_payload->>'user_id')::uuid and lower(h.status)='active')) then raise exception 'Choose an active employee and an operating business unit';end if;$new$);
end $migration$;

do $migration$
declare definition text:=pg_get_functiondef('inventory_recon.mutate(text,uuid,integer,uuid,jsonb)'::regprocedure);
begin
 if strpos(definition,$old$if p_version is distinct from 0 or not inventory_recon.capability(u,'upload')$old$)=0 then raise exception 'Unexpected inventory_recon.mutate(text,uuid,integer,uuid,jsonb) body'; end if;
 execute replace(definition,$old$if p_version is distinct from 0 or not inventory_recon.capability(u,'upload')$old$,$new$if not private.business_unit_operating(u) then raise exception 'This business unit is inactive'; end if;
  if p_version is distinct from 0 or not inventory_recon.capability(u,'upload')$new$);
end $migration$;

do $migration$
declare definition text:=pg_get_functiondef('inventory_recon.monthly_targets(date,uuid)'::regprocedure);
begin
 if strpos(definition,$old$where case u.cadence$old$)=0 then raise exception 'Unexpected inventory_recon.monthly_targets(date,uuid) body'; end if;
 execute replace(definition,$old$where case u.cadence$old$,$new$where private.business_unit_operating(u.id,month_start+d) and case u.cadence$new$);
end $migration$;

do $migration$
declare definition text:=pg_get_functiondef('inventory_recon.monthly_targets(date,uuid)'::regprocedure);
begin
 if strpos(definition,$old$from units u);$old$)=0 then raise exception 'Unexpected inventory_recon.monthly_targets(date,uuid) body'; end if;
 execute replace(definition,$old$from units u);$old$,$new$from units u where private.business_unit_operating(u.id,month_end) or exists(select 1 from slots s where s.id=u.id));$new$);
end $migration$;

do $migration$
declare definition text:=pg_get_functiondef('inventory_recon.access()'::regprocedure);
begin
 if strpos(definition,$old$'upload',inventory_recon.capability(b.id,'upload')$old$)=0 then raise exception 'Unexpected inventory_recon.access() body'; end if;
 execute replace(definition,$old$'upload',inventory_recon.capability(b.id,'upload')$old$,$new$'operating',private.business_unit_operating(b.id),'upload',private.business_unit_operating(b.id) and inventory_recon.capability(b.id,'upload')$new$);
end $migration$;
