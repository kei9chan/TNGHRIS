create table inventory_recon.schedules (
  unit uuid not null references public.business_units(id),
  effective_month date not null check (extract(day from effective_month)=1),
  cadence text not null check (cadence in ('Weekly','Twice monthly','Monthly','Unscheduled')),
  primary key (unit,effective_month)
);
alter table inventory_recon.schedules enable row level security;
revoke all on inventory_recon.schedules from public, anon, authenticated;

insert into inventory_recon.schedules(unit,effective_month,cadence)
select id,date '2026-12-01',case when name in ('The Fun Roof','Inflatable Island Beach Club') then 'Weekly' else 'Monthly' end
from public.business_units where name in ('The Fun Roof','Inflatable Island Beach Club','The Dessert Museum')
or name like 'Bakebe%' or name like 'Gootopia%';

create function inventory_recon.monthly_targets(p_month date,p_unit uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  month_start date := date_trunc('month',p_month)::date;
  month_end date := (month_start + interval '1 month - 1 day')::date;
begin
  perform inventory_recon.actor();
  return (with units as materialized (
    select b.id,b.name,coalesce(s.cadence,'Unscheduled') cadence, inventory_recon.capability(b.id,'manage') as manage
    from public.business_units b left join lateral (
      select cadence from inventory_recon.schedules where unit=b.id and effective_month<=month_start
      order by effective_month desc limit 1
    ) s on true
    where (p_unit is null or b.id=p_unit) and inventory_recon.capability(b.id,'view')
  ), deadlines as (
    select u.*,month_start + d as due from units u
    cross join generate_series(0,month_end-month_start) d
    where case u.cadence when 'Weekly' then extract(isodow from month_start+d)=7
      when 'Twice monthly' then d=14 or month_start+d=month_end
      when 'Monthly' then month_start+d=month_end else false end
  ), windows as (
    select *,case when cadence='Weekly' then due-6
      when cadence='Twice monthly' and due=month_end then month_start+15 else month_start end as starts
    from deadlines
  ), slots as (
    select w.*,exists(select 1 from inventory_recon.reports r where r.unit=w.id
      and r.count_date between w.starts and w.due and r.status in ('Submitted','Operations reviewed','Finance verified')) as completed,
      exists(select 1 from inventory_recon.reports r where r.unit=w.id
      and r.count_date between w.starts and w.due and r.status='Finance verified') as verified
    from windows w
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'name',u.name,'cadence',u.cadence,'manage',u.manage,
    'slots',coalesce((select jsonb_agg(jsonb_build_object('start',s.starts,'due',s.due,'completed',s.completed,'verified',s.verified)
      order by s.due) from slots s where s.id=u.id),'[]'::jsonb)) order by u.name),'[]'::jsonb) from units u);
end $$;

create function inventory_recon.set_cadence(p_unit uuid,p_month date,p_cadence text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not inventory_recon.capability(p_unit,'manage') then raise exception 'Unit administrator access required' using errcode='42501'; end if;
  if p_month is null or extract(day from p_month)<>1 or p_month < date_trunc('month',now() at time zone 'Asia/Manila')::date
    then raise exception 'Choose the current month or a future month'; end if;
  insert into inventory_recon.schedules(unit,effective_month,cadence) values(p_unit,p_month,p_cadence)
  on conflict(unit,effective_month) do update set cadence=excluded.cadence;
end $$;

create function public.inventory_recon_monthly_targets(p_month date,p_unit uuid default null) returns jsonb
language sql security invoker set search_path='' as $$select inventory_recon.monthly_targets(p_month,p_unit)$$;
create function public.inventory_recon_set_cadence(p_unit uuid,p_month date,p_cadence text) returns void
language sql security invoker set search_path='' as $$select inventory_recon.set_cadence(p_unit,p_month,p_cadence)$$;
revoke all on function inventory_recon.monthly_targets(date,uuid), inventory_recon.set_cadence(uuid,date,text),
 public.inventory_recon_monthly_targets(date,uuid), public.inventory_recon_set_cadence(uuid,date,text) from public,anon;
grant execute on function inventory_recon.monthly_targets(date,uuid), inventory_recon.set_cadence(uuid,date,text),
 public.inventory_recon_monthly_targets(date,uuid), public.inventory_recon_set_cadence(uuid,date,text) to authenticated;
