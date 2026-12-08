-- A public link identifies one operating venue. It carries no staff or reporter identifier.
create function theft.reporting_unit(p_unit uuid)
returns table(id uuid,name text,standard_amount integer,live_amount integer,live_enabled boolean)
language sql stable security definer set search_path='' as $$
  select b.id,b.name::text,r.standard_amount,r.live_amount,r.live_enabled
  from public.business_units b cross join lateral theft.current_settings(b.id) r
  where b.id=p_unit and private.business_unit_operating(b.id)
$$;

create function public.theft_reporting_unit(p_unit uuid)
returns table(id uuid,name text,standard_amount integer,live_amount integer,live_enabled boolean)
language sql stable security invoker set search_path=''
as $$ select * from theft.reporting_unit(p_unit) $$;
revoke all on function public.theft_reporting_unit(uuid),theft.reporting_unit(uuid) from public,anon,authenticated;
grant execute on function public.theft_reporting_unit(uuid),theft.reporting_unit(uuid) to anon;
notify pgrst,'reload schema';
