-- Advisory output from the tablet only. Null denotes a legacy client.
-- No templates, scores, extra photos, changes to wages or attendance decisions.
alter table punch_station.captures add column photo_check text
  check (photo_check in ('one','none','multiple','unavailable'));
alter table punch_station.credentials add constraint punch_no_sample_badge
  check (badge_hash is distinct from punch_station.hash('DEMO0001'));

-- Keep the same ticket, scope, photo, time, duplicate and offline checks as
-- the original RPC. Old encrypted queue entries still use the original RPC.
create function punch_station.submit_checked(p_device_token text,p_id uuid,p_ticket text,p_action text,
 p_photo text,p_captured_at timestamptz,p_offline_badge text,p_photo_check text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d uuid:=punch_station.device(p_device_token); response jsonb; seen boolean;
begin
 if d is null then
   return jsonb_build_object('error','Device authorization expired. Keep pending captures and contact HR.');
 end if;
 if upper(p_offline_badge)='DEMO0001' then
   return jsonb_build_object('error','This test card cannot record attendance.');
 end if;
 perform pg_advisory_xact_lock(hashtextextended('punch-submit:'||d::text,0));
 seen:=exists(select from punch_station.captures where id=p_id);
 response:=public.punch_station_submit(p_device_token,p_id,p_ticket,p_action,p_photo,p_captured_at,p_offline_badge);
 if not seen and response->>'id'=p_id::text then
   update punch_station.captures set photo_check=case
     when p_photo_check in ('one','none','multiple') then p_photo_check else 'unavailable' end
   where id=p_id and device_id=d and photo_check is null;
 end if;
 return response;
end $$;
create function public.punch_station_submit_checked(p_device_token text,p_id uuid,p_ticket text,p_action text,
 p_photo text,p_captured_at timestamptz,p_offline_badge text,p_photo_check text)
returns jsonb language sql security invoker set search_path=''
begin atomic
  select punch_station.submit_checked(p_device_token,p_id,p_ticket,p_action,p_photo,p_captured_at,p_offline_badge,p_photo_check);
end;
revoke all on function punch_station.submit_checked(text,uuid,text,text,text,timestamptz,text,text),
 public.punch_station_submit_checked(text,uuid,text,text,text,timestamptz,text,text) from public,anon,authenticated;
grant execute on function punch_station.submit_checked(text,uuid,text,text,text,timestamptz,text,text),
 public.punch_station_submit_checked(text,uuid,text,text,text,timestamptz,text,text) to anon;

-- Preserve the existing HR-only list and BU filter. Photo reads remain separate and audited.
create or replace function public.punch_station_admin() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if private.attendance_admin() is not true then raise exception 'HR/Admin required' using errcode='42501';end if;
 return jsonb_build_object(
  'captures',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
    select c.id,c.employee_id,h.full_name,c.action,c.method,c.captured_at,c.received_at,c.status,c.reason,c.device_id,c.photo_check
    from punch_station.captures c join public.attendance_devices d on d.id=c.device_id left join public.hris_users h on h.id=c.employee_id
    where private.attendance_bu_admin(d.business_unit_id) order by c.received_at desc limit 200) x),
  'attempts',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (
    select a.device_id,a.employee_id,a.reason,a.created_at from punch_station.attempts a join public.attendance_devices d on d.id=a.device_id
    where private.attendance_bu_admin(d.business_unit_id) order by a.created_at desc limit 100) x));
end $$;
revoke all on function public.punch_station_admin() from public,anon;
grant execute on function public.punch_station_admin() to authenticated;
notify pgrst,'reload schema';
