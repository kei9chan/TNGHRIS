create table private.staff_calendar_events (
 id uuid primary key default gen_random_uuid(), revision int not null default 1,
 title text not null check(char_length(trim(title)) between 1 and 100),
 holiday_date date not null check(holiday_date between '2000-01-01' and '2100-12-31'),
 scope text not null check(scope in ('National','Local','Company')),
 category text not null check(category in ('Regular','Special non-working','Special working','Company')),
 units uuid[] not null, source_note text not null check(char_length(trim(source_note)) between 1 and 300),
 state text not null check(state in ('Draft','Published','Withdrawn')),
 changed_by uuid not null, changed_at timestamptz not null default now(),
 check(scope<>'Local' or cardinality(units)>0),check(scope<>'National' or cardinality(units)=0)
);
create unique index staff_calendar_unique on private.staff_calendar_events(holiday_date,lower(trim(title)),units) where state='Published';
create table private.staff_calendar_history(event_id uuid, revision int, snapshot jsonb not null,primary key(event_id,revision));
alter table private.staff_calendar_events enable row level security;
alter table private.staff_calendar_history enable row level security;
revoke all on private.staff_calendar_events,private.staff_calendar_history from public,anon,authenticated;

create function public.staff_calendar_dates(p_start date) returns jsonb
language sql stable security definer set search_path='' as $f$
 select coalesce(jsonb_agg(jsonb_build_object('title',e.title,'date',e.holiday_date,'kind',e.category,'scope',e.scope) order by e.holiday_date,e.title),'[]'::jsonb)
 from private.staff_calendar_events e join public.hris_users h on h.id=public.current_hris_user_id()
 where e.state='Published' and e.holiday_date between p_start and p_start+41
 and (cardinality(e.units)=0 or h.business_unit_id=any(e.units))
$f$;

create function public.staff_calendar_admin(p_edit jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $f$
declare actor uuid:=public.current_hris_user_id(); rowdata private.staff_calendar_events; ids uuid[]; target uuid; action text;
begin
 if actor is null or not coalesce(public.has_feature_permission('Holidays','manage') or (public.has_active_role('HR Manager') and public.has_feature_permission('Holidays','view')),false) then raise exception 'Holiday management access required'; end if;
 if p_edit is not null then
   target:=(p_edit->>'id')::uuid; action:=p_edit->>'state';
   if target is not null then
    select * into rowdata from private.staff_calendar_events where id=target for update;
    if not found or rowdata.revision is distinct from (p_edit->>'revision')::int then raise exception 'Calendar changed. Refresh before editing.'; end if;
    if rowdata.state='Published' and action<>'Withdrawn' then raise exception 'Withdraw this notice before editing.'; end if;
   end if;
   if action='Withdrawn' then
    if rowdata.state is distinct from 'Published' then raise exception 'Select a published holiday.'; end if;
    update private.staff_calendar_events set state=action,revision=revision+1,changed_by=actor,changed_at=now() where id=target returning * into rowdata;
   else
    if jsonb_typeof(p_edit->'units') is distinct from 'array' then raise exception 'Select applicable branches.';end if;
    ids:=array(select distinct x::uuid from jsonb_array_elements_text(p_edit->'units') x order by 1);
    if cardinality(ids)<>(select count(*) from public.business_units where id=any(ids)) then raise exception 'Invalid branch.'; end if;
    if target is null then
      insert into private.staff_calendar_events(title,holiday_date,scope,category,units,source_note,state,changed_by)
      values(trim(p_edit->>'title'),(p_edit->>'holiday_date')::date,p_edit->>'scope',p_edit->>'category',ids,trim(p_edit->>'source_note'),action,actor) returning * into rowdata;
    else
      update private.staff_calendar_events set title=trim(p_edit->>'title'),holiday_date=(p_edit->>'holiday_date')::date,scope=p_edit->>'scope',
       category=p_edit->>'category',units=ids,source_note=trim(p_edit->>'source_note'),state=action,changed_by=actor,changed_at=now(),revision=revision+1
       where id=target returning * into rowdata;
    end if;
   end if;
   insert into private.staff_calendar_history values(rowdata.id,rowdata.revision,to_jsonb(rowdata));
 end if;
 return jsonb_build_object('branches',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]') from public.business_units),
 'events',(select coalesce(jsonb_agg(to_jsonb(e)-'changed_by' order by holiday_date desc,title),'[]') from private.staff_calendar_events e));
end $f$;
revoke all on function public.staff_calendar_admin(jsonb),public.staff_calendar_dates(date) from public,anon;
grant execute on function public.staff_calendar_admin(jsonb),public.staff_calendar_dates(date) to authenticated;
