-- Unit-local station settings. A station selection has no payroll cutoff.
-- Apply BU and employee permissions before limiting either audit feed.
create function punch_station.unit_workspace(p_bu uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare selected uuid; choices jsonb;
begin
 if private.attendance_admin() is not true or not (punch_station.manager() or coalesce(public.has_active_role('HR Staff'),false))
 then raise exception 'Scoped HR or Admin access required' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'name',u.name) order by u.name,u.id),'[]')
 into choices from public.business_units u where private.attendance_bu_admin(u.id);
 selected:=coalesce(p_bu,case when exists(select from jsonb_array_elements(choices) b where b->>'id'=punch_station.moa_unit()::text)
   then punch_station.moa_unit() else (choices#>>'{0,id}')::uuid end);
 if selected is null or not exists(select from jsonb_array_elements(choices) b where b->>'id'=selected::text)
 then raise exception 'Business unit unavailable for this account' using errcode='42501';end if;
 return jsonb_build_object('businessUnits',choices,'selected',selected,'matching',selected=punch_station.moa_unit(),
 'sites',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'business_unit_id',selected) order by s.name,s.id),'[]')
  from public.sites s where s.business_unit_id=selected),
 'devices',(select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'business_unit_id',selected,'kind',d.kind,'active',d.active,'site_id',d.site_id) order by d.name,d.id),'[]')
  from public.attendance_devices d where d.business_unit_id=selected and d.kind='qr'),
 'people',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
   select h.id,h.full_name,h.employee_id code, c.active is true and c.badge_hash is not null badge,
   c.active is true and c.pin_hash is not null pin, o.id is not null has_photo
   from public.hris_users h left join punch_station.credentials c on c.employee_id=h.id
   left join lateral (select f.storage_path from public.employee_profile_photos f where f.employee_id=h.id
                       order by f.created_at desc,f.id desc limit 1) p on true
   left join storage.objects o on o.name=p.storage_path and o.bucket_id='employee-profile-photos'
   where h.business_unit_id=selected and public.can_access_hris_user(h.id)
    and lower(trim(h.status))='active' and not coalesce(h.is_duplicate,false)
    and lower(trim(coalesce(h.employment_status,''))) not in ('resigned','terminated','separated','inactive','retired','end of contract','awol')
    and (h.end_date is null or h.end_date>=(now() at time zone 'Asia/Manila')::date)
   order by h.full_name,h.id) x),
 'captures',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
   select c.id,c.employee_id,h.full_name,c.action,c.method,c.captured_at,c.received_at,c.status,c.reason,c.device_id,c.photo_check
   from punch_station.captures c join public.attendance_devices d on d.id=c.device_id left join public.hris_users h on h.id=c.employee_id
   where d.business_unit_id=selected and (c.employee_id is null or public.can_access_hris_user(c.employee_id))
   order by c.received_at desc,c.id limit 200) x),
 'attempts',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
   select a.device_id,a.employee_id,a.reason,a.created_at from punch_station.attempts a join public.attendance_devices d on d.id=a.device_id
   where d.business_unit_id=selected and (a.employee_id is null or public.can_access_hris_user(a.employee_id))
   order by a.created_at desc limit 100) x));
end $$;
create function public.punch_station_workspace(p_bu uuid DEFAULT null)
returns jsonb language sql security invoker set search_path=''
begin atomic select punch_station.unit_workspace(p_bu);end;
revoke all on function punch_station.unit_workspace(uuid),public.punch_station_workspace(uuid) from public,anon,authenticated;
grant execute on function punch_station.unit_workspace(uuid),public.punch_station_workspace(uuid) to authenticated;
notify pgrst,'reload schema';
