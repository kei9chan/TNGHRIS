alter table theft.reward_rates add column live_enabled boolean not null default true;

create function theft.current_settings(u uuid)
returns table(standard_amount integer,live_amount integer,revision integer,live_enabled boolean)
language sql stable set search_path='' as $$
 select coalesce(r.standard_amount,10000),coalesce(r.live_amount,20000),coalesce(r.revision,0),coalesce(r.live_enabled,true)
 from (values(1)) seed(i) left join lateral
 (select * from theft.reward_rates where unit_id=u order by revision desc limit 1) r on true
$$;

create function theft.board_settings(p_unit uuid,p_version integer,p_standard integer,p_live integer,p_enabled boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid:=operations_private.actor(); prior record; enabled boolean;
begin
 if p_unit is null or not theft.is_bod(actor,p_unit) then raise exception 'Board access required' using errcode='42501'; end if;
 if p_version is not null then
  if not exists(select 1 from public.business_units where id=p_unit and private.business_unit_operating(id)) then raise exception 'Choose an active unit'; end if;
  if p_standard is null or p_standard<=0 or p_live is null or p_live<p_standard then raise exception 'Enter a positive standard reward and a live reward at least as large'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_unit::text,301));
  select * into prior from theft.current_settings(p_unit);
  if prior.revision<>p_version then raise exception 'Rates changed. Refresh before saving.' using errcode='40001'; end if;
  enabled:=coalesce(p_enabled,prior.live_enabled);
  if (p_standard,p_live,enabled) is distinct from (prior.standard_amount,prior.live_amount,prior.live_enabled) then
   insert into theft.reward_rates(unit_id,revision,standard_amount,live_amount,live_enabled,changed_by)
   values(p_unit,prior.revision+1,p_standard,p_live,enabled,actor);
  end if;
 end if;
 return (select to_jsonb(r) from theft.current_settings(p_unit) r);
end $$;
-- Older clients can still edit amounts while preserving the current switch.
create or replace function theft.board_rates(p_unit uuid,p_version integer,p_standard integer,p_live integer) returns jsonb
language sql security definer set search_path='' as $$
 select theft.board_settings(p_unit,p_version,p_standard,p_live,null)-'live_enabled'
$$;
create function public.theft_bod_settings(p_unit uuid,p_version integer,p_standard integer,p_live integer,p_enabled boolean) returns jsonb
language sql security invoker set search_path='' as $$ select theft.board_settings(p_unit,p_version,p_standard,p_live,p_enabled) $$;

create function theft.reporting_options() returns table(id uuid,name text,standard_amount integer,live_amount integer,live_enabled boolean)
language sql stable security definer set search_path='' as $$
 select b.id,b.name,r.standard_amount,r.live_amount,r.live_enabled from theft.units() b cross join lateral theft.current_settings(b.id) r order by b.name
$$;
create function public.theft_reporting_options() returns table(id uuid,name text,standard_amount integer,live_amount integer,live_enabled boolean)
language sql stable security invoker set search_path='' as $$select * from theft.reporting_options()$$;

create or replace function theft.offer(u uuid,t text,displayed integer) returns integer language plpgsql volatile set search_path='' as $$
declare r record; amount integer;
begin
 perform pg_advisory_xact_lock_shared(hashtextextended(u::text,301));
 select * into r from theft.current_settings(u);
 if t='live' and not r.live_enabled then raise exception 'Live reporting is off for this business unit.' using errcode='P0412'; end if;
 amount:=case t when 'live' then r.live_amount else r.standard_amount end;
 if amount<>coalesce(displayed,case t when 'live' then 20000 else 10000 end) then
  raise exception 'Reward changed. Review the updated amount before submitting.' using errcode='P0409'; end if;
 return amount;
end $$;

revoke all on function theft.current_settings(uuid),theft.board_settings(uuid,integer,integer,integer,boolean),
 public.theft_bod_settings(uuid,integer,integer,integer,boolean),theft.reporting_options(),public.theft_reporting_options() from public,anon,authenticated;
grant execute on function theft.board_settings(uuid,integer,integer,integer,boolean),public.theft_bod_settings(uuid,integer,integer,integer,boolean) to authenticated;
grant execute on function theft.reporting_options(),public.theft_reporting_options() to anon;
notify pgrst,'reload schema';
