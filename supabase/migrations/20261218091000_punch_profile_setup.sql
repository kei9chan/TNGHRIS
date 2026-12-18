-- No existing personal PINs at cutover. Never silently strand existing users.
lock table punch_station.credentials in share row exclusive mode;
do $$begin
 if exists(select 1 from punch_station.credentials where pin_hash is not null)
 then raise exception 'Personal PINs already exist. Coordinate reset before cutover.';end if;
end $$;

create or replace function public.punch_station_credential(p_employee uuid,p_badge text,p_pin text,p_supervisor_pin text,p_active boolean,p_reason text) returns void language plpgsql security definer set search_path='' as $$
begin
 if private.attendance_admin() is not true or public.can_access_hris_user(p_employee) is not true then raise exception 'Scoped HR/Admin access required' using errcode='42501';end if;
 if length(trim(coalesce(p_reason,'')))<3 then raise exception 'Reason required';end if;
 if p_pin is not null and p_pin!~'^[0-9]{6}$' then raise exception 'Personal PIN must be six digits';end if;
 if p_supervisor_pin is not null and p_supervisor_pin!~'^[0-9]{8,12}$' then raise exception 'Supervisor PIN must be 8–12 digits';end if;
 if p_badge is not null and p_badge!~'^[A-Za-z0-9_-]{8,128}$' then raise exception 'Invalid badge reader output';end if;
 insert into punch_station.credentials(employee_id,badge_hash,pin_hash,supervisor_hash,active)
 values(p_employee,case when p_badge is not null then punch_station.hash(p_badge) end,case when p_pin is not null then extensions.crypt(p_pin,extensions.gen_salt('bf',10)) end,
 case when p_supervisor_pin is not null then extensions.crypt(p_supervisor_pin,extensions.gen_salt('bf',10)) end,p_active)
 on conflict(employee_id) do update set badge_hash=coalesce(excluded.badge_hash,punch_station.credentials.badge_hash),pin_hash=coalesce(excluded.pin_hash,punch_station.credentials.pin_hash),supervisor_hash=coalesce(excluded.supervisor_hash,punch_station.credentials.supervisor_hash),active=excluded.active;
 -- Existing audit structure, containing no credentials.
 insert into public.attendance_device_audit(device_id,actor,detail)
 select d.id,public.current_hris_user_id(),jsonb_build_object('action','Punch credential changed','employee',p_employee,'active',p_active,'reason',p_reason)
 from public.attendance_devices d join public.hris_users h on h.business_unit_id=d.business_unit_id where h.id=p_employee and d.active;
end $$;
create or replace function public.punch_station_auth(p_device_token text,p_badge text default null,p_employee_code text default null,p_pin text default null,p_supervisor boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
declare d uuid:=punch_station.device(p_device_token);e uuid;subject text:=punch_station.hash(coalesce(p_employee_code,p_badge));c punch_station.credentials;t text;ctx jsonb;ok boolean:=false;begin
 if d is null then return jsonb_build_object('error','This Punch Station needs supervisor setup before it can be used.');end if;
 perform pg_advisory_xact_lock(hashtextextended('punch-auth:'||d::text,0));
 if (select count(*) from punch_station.attempts where device_id=d and created_at>now()-interval '1 minute')>=60 or
 (select count(*) from punch_station.attempts where subject_hash=subject and not success and created_at>now()-interval '15 minutes')>=5 then return jsonb_build_object('error','Too many attempts. Please contact your supervisor.');end if;
 select h.id into e from public.hris_users h join punch_station.credentials k on k.employee_id=h.id join public.attendance_devices a on a.id=d
 where lower(h.status)='active' and h.business_unit_id=a.business_unit_id and k.active and not coalesce(h.is_duplicate,false)
 and ((p_badge is not null and not p_supervisor and k.badge_hash=punch_station.hash(p_badge)) or (p_badge is null and h.employee_id=p_employee_code));
 if p_badge is null and (select count(*) from public.hris_users h join public.attendance_devices a on a.id=d where h.employee_id=p_employee_code and h.business_unit_id=a.business_unit_id)<>1 then e:=null;end if;
 select * into c from punch_station.credentials where employee_id=e;
 if e is not null then
 if p_supervisor then ok:=coalesce(extensions.crypt(coalesce(p_pin,''),c.supervisor_hash)=c.supervisor_hash,false) and exists(select 1 from private.effective_role_ids(e) r where r.role_id in('Admin','HR Manager','HR Staff','Business Unit Manager','Manager'));
 else ok:=p_badge is not null or (coalesce(p_pin,'')~'^[0-9]{6}$' and coalesce(extensions.crypt(p_pin,c.pin_hash)=c.pin_hash,false));end if;end if;
 insert into punch_station.attempts(device_id,employee_id,subject_hash,success,reason) values(d,e,subject,ok,case when ok then case when p_supervisor then 'Supervisor authenticated' else 'Authenticated' end else 'Credential rejected' end);
 if not ok then return jsonb_build_object('error','Badge or employee ID/PIN not recognized. Please try again.');end if;
 t:=encode(extensions.gen_random_bytes(32),'hex');
 insert into punch_station.tickets values(punch_station.hash(t),d,e,case when p_supervisor then 'SUPERVISOR' when p_badge is null then 'EMPLOYEE_ID_PIN' else 'BADGE' end,now()+interval '60 seconds',false);
 if p_supervisor then return jsonb_build_object('ticket',t,'supervisor',true,'message','Supervisor access active — camera test and reconnect only.');end if;
 ctx:=punch_station.context(e);
 return jsonb_build_object('ticket',t,'name',(select coalesce(first_name,'Employee') from public.hris_users where id=e),'state',ctx->>'state','requiresClock',ctx->'requiresClock','workDate',ctx->>'workDate','revision',ctx->'revision');end $$;

-- A request is neither an invitation nor consent. It expires with this pilot.
create table moa_trial.registration_requests (
 employee uuid primary key references public.hris_users(id) on delete cascade,
 singleton boolean not null default true references moa_trial.window(singleton) on delete cascade,
 requested_at timestamptz not null default clock_timestamp()
);
alter table moa_trial.registration_requests enable row level security;
revoke all on table moa_trial.registration_requests from public,anon,authenticated;

-- Only flag people already visible to scoped HR. Preserve the existing pilot
-- lock, identity check, capacity, pause and invitation controls.
create or replace function moa_trial.manage(p_action text,p_subject uuid,p_confirmed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare response jsonb; held boolean; people jsonb;
begin
  response:=moa_trial.manage_before_daily(p_action,p_subject,p_confirmed);
  held:=exists(select 1 from moa_trial.window where paused);
  if held and p_action='invite' then raise exception 'Pilot paused. No invitation issued.'; end if;
  if p_action='invite' then delete from moa_trial.registration_requests where employee=p_subject; end if;
  if response ? 'people' then
    select jsonb_agg(person || jsonb_build_object('requested',r.employee is not null)
                     order by r.requested_at nulls last,idx)
    into people from jsonb_array_elements(response->'people') with ordinality p(person,idx)
    left join moa_trial.registration_requests r on r.employee=(person->>'id')::uuid;
    response:=jsonb_set(response,'{people}',coalesce(people,'[]'::jsonb));
  end if;
  return response||jsonb_build_object('paused',held,'asOf',clock_timestamp());
end $$;

-- No target ID, invitation secret, face data, clock event or payroll write.
create function moa_trial.my_setup(p_action text,p_pin text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=public.current_hris_user_id(); u public.hris_users; c punch_station.credentials;
 w moa_trial.window; m moa_trial.members; stamp timestamptz; pending boolean; face text;
begin
 if p_action is null or p_action not in ('status','request','cancel','pin') then raise exception 'Unknown action';end if;
 if p_action in ('request','cancel') then
   perform 1 from punch_station.moa_pilot where singleton for update;
 end if;
 select * into u from public.hris_users where id=actor and lower(trim(status))='active'
   and not coalesce(is_duplicate,false) and (end_date is null or end_date>=(now() at time zone 'Asia/Manila')::date);
 if not found then raise exception 'Active employee profile required' using errcode='42501';end if;
 if p_action='pin' then
   if coalesce(p_pin,'')!~'^[0-9]{6}$' then raise exception 'Enter exactly six digits';end if;
   -- Setting a first PIN never grants access. HR controls activation and resets.
   if exists(select 1 from punch_station.credentials where employee_id=actor and pin_hash is not null)
     then raise exception 'Ask HR to reset your PIN';end if;
   insert into punch_station.credentials as target(employee_id,pin_hash,active)
   values(actor,extensions.crypt(p_pin,extensions.gen_salt('bf',10)),false)
   on conflict(employee_id) do update set pin_hash=excluded.pin_hash where target.pin_hash is null;
   if not found then raise exception 'Ask HR to reset your PIN';end if;
   insert into public.attendance_device_audit(device_id,actor,detail)
   select d.id,actor,jsonb_build_object('action','Personal PIN created','employee',actor)
     from public.attendance_devices d where d.business_unit_id=u.business_unit_id and d.active;
 end if;
 select * into c from punch_station.credentials where employee_id=actor;
 stamp:=clock_timestamp();
 select win.* into w from moa_trial.window win join punch_station.moa_pilot d
   on d.singleton=win.singleton and d.device_hash=win.device_hash
   where d.valid_until>stamp and win.until_at>stamp;
 select * into m from moa_trial.members where employee=actor and (activated is not null or invite_until>stamp);
 if p_action='cancel' then delete from moa_trial.registration_requests where employee=actor; end if;
 pending:=exists(select 1 from moa_trial.registration_requests where employee=actor);
 face:=case
   when w.singleton is null then 'closed'
   when not moa_trial.eligible(u) then 'outside'
   when w.paused then 'paused'
   when m.activated is not null then 'enrolled'
   when m.id is not null then case when m.invite_hash is null then 'scanning' else 'invited' end
   when pending then 'requested'
   when (select count(*) from moa_trial.members)>=10 then 'full'
   else 'open' end;
 if p_action='request' then
   if face not in ('open','requested') then raise exception 'Registration unavailable. Refresh your profile.'; end if;
   insert into moa_trial.registration_requests(employee) values(actor) on conflict do nothing;
   pending:=true;face:='requested';
 end if;
 return jsonb_build_object('face',face,'pending',pending,'hasPin',c.pin_hash is not null,
   'enabled',coalesce(c.active,false),'until',case when face='invited' then m.invite_until when face='enrolled' then w.until_at end);
end $$;

create function public.my_punch_station(p_action text default 'status',p_pin text default null)
returns jsonb language sql security invoker set search_path=''
begin atomic select moa_trial.my_setup(p_action,p_pin);end;
revoke all on function moa_trial.my_setup(text,text),public.my_punch_station(text,text) from public,anon,authenticated;
grant execute on function moa_trial.my_setup(text,text),public.my_punch_station(text,text) to authenticated;
notify pgrst,'reload schema';
