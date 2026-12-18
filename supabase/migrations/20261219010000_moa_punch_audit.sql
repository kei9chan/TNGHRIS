-- The badge/PIN event and the optional 1:1 photo audit are independent.
-- No match output is returned to the public station or used to accept a punch.
set local lock_timeout='5s';
create function punch_station.moa_unit() returns uuid language sql immutable set search_path=''
as $$ select 'defed16d-7e65-4570-b9f2-183955d143aa'::uuid $$;
create function punch_station.manager() returns boolean language sql stable set search_path=''
as $$ select coalesce(public.has_active_role('Admin') or public.has_active_role('HR Manager'),false) $$;

-- Keep existing scoped checks on credential changes and device pairing.
alter function public.punch_station_pair(uuid) set schema punch_station;
alter function public.punch_station_credential(uuid,text,text,text,boolean,text) set schema punch_station;
revoke all on function punch_station.punch_station_pair(uuid),
 punch_station.punch_station_credential(uuid,text,text,text,boolean,text) from public,anon,authenticated;
create function punch_station.manage_pair(p_device uuid) returns text language plpgsql security definer set search_path='' as $$
begin
 if not punch_station.manager() then raise exception 'Admin or HR Head required' using errcode='42501';end if;
 return punch_station.punch_station_pair(p_device);
end $$;
create function punch_station.manage_access(p_employee uuid,p_badge text,p_pin text,p_supervisor_pin text,p_active boolean,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not punch_station.manager() then raise exception 'Admin or HR Head required' using errcode='42501';end if;
 perform punch_station.punch_station_credential(p_employee,p_badge,p_pin,p_supervisor_pin,p_active,p_reason);
end $$;
create function public.punch_station_pair(p_device uuid) returns text language sql security invoker set search_path=''
begin atomic select punch_station.manage_pair(p_device);end;
create function public.punch_station_credential(p_employee uuid,p_badge text,p_pin text,p_supervisor_pin text,p_active boolean,p_reason text)
returns void language sql security invoker set search_path=''
begin atomic select punch_station.manage_access(p_employee,p_badge,p_pin,p_supervisor_pin,p_active,p_reason);end;

create or replace function public.punch_station_status(p_device_token text) returns jsonb language plpgsql security definer set search_path='' as $$
declare d uuid:=punch_station.device(p_device_token);begin
 if d is null then return jsonb_build_object('error','This Punch Station needs supervisor setup before it can be used.');end if;
 return (select jsonb_build_object('deviceId',d,'name',a.name,'expiresAt',p.expires_at,'serverTime',clock_timestamp(),
  'moaMatching',a.business_unit_id=punch_station.moa_unit())
 from public.attendance_devices a join punch_station.devices p on p.device_id=a.id where a.id=d);
end $$;

do $$begin
 perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'moa_punch_reference_v1','MOA profile comparison only');
end $$;
create function punch_station.audit_key() returns text language sql stable set search_path='' as $$
 select decrypted_secret from vault.decrypted_secrets where name='moa_punch_reference_v1'
$$;
create table punch_station.moa_reference(
 employee_id uuid primary key references public.hris_users(id), photo_id uuid not null references public.employee_profile_photos(id),
 object_id uuid not null, encrypted bytea not null, approved_by uuid not null, approved_at timestamptz not null default clock_timestamp()
);
create table punch_station.moa_reference_log(
 id bigint generated always as identity primary key, employee_id uuid not null,photo_id uuid not null,
 actor uuid not null,action text not null,logged_at timestamptz not null default clock_timestamp()
);
create table punch_station.moa_checks(
 capture_id uuid primary key references punch_station.captures(id) on delete cascade,
 photo_id uuid, approved_at timestamptz, job_hash text, expires_at timestamptz,
 outcome text not null check(outcome in ('waiting','similar','uncertain','different','none','multiple','unclear','unavailable','no_reference','unknown','changed')),
 reviewed_by uuid,reviewed_at timestamptz,decision text check(decision in ('cleared','follow_up')),note text
);
alter table punch_station.moa_reference enable row level security;
alter table punch_station.moa_reference_log enable row level security;
alter table punch_station.moa_checks enable row level security;
create index moa_unresolved on punch_station.moa_checks(capture_id) where decision is null and outcome<>'similar';
create index if not exists employee_profile_photo_latest on public.employee_profile_photos(employee_id,created_at desc,id desc);

create view punch_station.moa_people as
 select h.id,h.full_name,h.employee_id as code,p.id photo_id,p.storage_path,o.id object_id,
   r.approved_at,(k.badge_hash is not null and k.active) badge,(k.pin_hash is not null and k.active) pin
 from public.hris_users h
 left join lateral (select f.* from public.employee_profile_photos f where f.employee_id=h.id
                    order by f.created_at desc,f.id desc limit 1) p on true
 left join storage.objects o on o.name=p.storage_path and o.bucket_id='employee-profile-photos'
 left join punch_station.moa_reference r on r.employee_id=h.id and r.photo_id=p.id and r.object_id=o.id
 left join punch_station.credentials k on k.employee_id=h.id
 where h.business_unit_id=punch_station.moa_unit() and lower(trim(h.status))='active' and not coalesce(h.is_duplicate,false)
 and lower(trim(coalesce(h.employment_status,''))) not in ('resigned','terminated','separated','inactive','retired','end of contract','awol')
 and (h.end_date is null or h.end_date>=(now() at time zone 'Asia/Manila')::date);

-- A replacement never inherits approval. Remove obsolete encrypted data.
create function punch_station.clear_reference() returns trigger language plpgsql security definer set search_path='' as $$
declare e uuid;
begin
 if tg_table_name='hris_users' then e:=new.id;else e:=new.employee_id;end if;
 delete from punch_station.moa_reference r where r.employee_id=e and not exists
   (select from punch_station.moa_people p where p.id=e and p.approved_at=r.approved_at);
 return new;
end $$;
create trigger moa_retire_sample after insert on public.employee_profile_photos for each row execute function punch_station.clear_reference();
create trigger moa_retire_inactive after update of status,employment_status,is_duplicate,end_date,business_unit_id on public.hris_users
 for each row when (old.business_unit_id='defed16d-7e65-4570-b9f2-183955d143aa') execute function punch_station.clear_reference();

create function punch_station.valid_descriptor(v real[]) returns boolean language sql immutable set search_path='' as $$
 select coalesce(array_ndims(v)=1 and array_lower(v,1)=1 and array_length(v,1)=128 and not exists
   (select from unnest(v) x where x is null or not (x between -2 and 2)) and
   (select sum(x::float8*x) from unnest(v) x) between 0.25 and 9,false)
$$;

-- This wrapper is used only after the on-screen comparison notice. Legacy queues
-- retain their original submission path and show up as unchecked in HR.
create function punch_station.submit_moa(p_device_token text,p_id uuid,p_ticket text,p_action text,
 p_photo text,p_captured_at timestamptz,p_offline_badge text,p_photo_check text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare response jsonb;c punch_station.captures;d uuid:=punch_station.device(p_device_token);
 person punch_station.moa_people;job text;result text;seen boolean;
begin
 if d is null then return jsonb_build_object('error','Device authorization expired. Contact HR.');end if;
 perform pg_advisory_xact_lock(hashtextextended('punch-submit:'||d::text,0));
 seen:=exists(select from punch_station.captures where id=p_id);
 response:=punch_station.submit_checked(p_device_token,p_id,p_ticket,p_action,p_photo,p_captured_at,p_offline_badge,p_photo_check);
 if response->>'id' is distinct from p_id::text or not exists(select from public.attendance_devices
     where id=d and business_unit_id=punch_station.moa_unit()) then return response;end if;
 begin
   select * into strict c from punch_station.captures where device_id=d and id=p_id;
   if seen then
     -- Reissue only for a lost response to this exact, still outstanding capture.
     if length(p_photo)<=270000 and c.photo=decode(p_photo,'base64') then
       job:=encode(extensions.gen_random_bytes(24),'hex');
       update punch_station.moa_checks set job_hash=punch_station.hash(job) where capture_id=p_id
         and outcome='waiting' and decision is null and expires_at>clock_timestamp();
       if found then return response||jsonb_build_object('auditJob',job);end if;
     end if;
     return response;
   end if;
   select * into person from punch_station.moa_people where id=c.employee_id;
   result:=case when c.employee_id is null then 'unknown'
     when c.photo_check in ('none','multiple') then c.photo_check
     when person.approved_at is null then 'no_reference'
     else 'waiting' end;
   if result='waiting' then job:=encode(extensions.gen_random_bytes(24),'hex');end if;
   insert into punch_station.moa_checks(capture_id,photo_id,approved_at,outcome,job_hash,expires_at)
   values(c.id,person.photo_id,person.approved_at,result,case when job is not null then punch_station.hash(job) end,
     case when job is not null then clock_timestamp()+interval '3 minutes' end);
   if job is not null then return response||jsonb_build_object('auditJob',job);end if;
 exception when others then
   -- A missing row is itself an HR exception. Never undo an accepted event.
   return response;
 end;
 return response;
end $$;
create function public.punch_station_submit_moa(p_device_token text,p_id uuid,p_ticket text,p_action text,
 p_photo text,p_captured_at timestamptz,p_offline_badge text,p_photo_check text) returns jsonb
language sql security invoker set search_path='' begin atomic
 select punch_station.submit_moa(p_device_token,p_id,p_ticket,p_action,p_photo,p_captured_at,p_offline_badge,p_photo_check);
end;

-- No search, reference download, public score or public result. Consume the job
-- once. Measure Euclidean distance against the same approved photo version only.
create function punch_station.finish_moa(p_device_token text,p_id uuid,p_job text,p_issue text,p_vector real[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare a punch_station.moa_checks;e uuid;ref real[];gap float8;result text:='unavailable';
begin
 select m.* into a from punch_station.moa_checks m join punch_station.captures c on c.id=m.capture_id
 join public.attendance_devices d on d.id=c.device_id
 where m.capture_id=p_id and c.device_id=punch_station.device(p_device_token) and d.business_unit_id=punch_station.moa_unit()
 and m.job_hash=punch_station.hash(p_job) and m.expires_at>clock_timestamp() and m.outcome='waiting' and decision is null for update of m;
 if not found then return '{}'::jsonb;end if;
 select employee_id into e from punch_station.captures where id=p_id;
 if p_issue in ('none','multiple','unclear','unavailable') then result:=p_issue;
 elsif p_issue is null and punch_station.valid_descriptor(p_vector) then
   select extensions.pgp_sym_decrypt(r.encrypted,punch_station.audit_key())::real[] into ref
   from punch_station.moa_reference r join punch_station.moa_people p on p.id=r.employee_id
   where p.id=e and p.photo_id=a.photo_id and p.approved_at=a.approved_at and r.approved_at=a.approved_at;
   if ref is null then result:='changed';
   else
     select sqrt(sum((ref[i]::float8-p_vector[i])^2)) into gap from generate_series(1,128) i;
     -- Advisory bands only. Never convert these into a liveness or identity claim.
     result:=case when gap<0.47 then 'similar' when gap<0.60 then 'uncertain' else 'different' end;
   end if;
 end if;
 update punch_station.moa_checks set outcome=result,job_hash=null,expires_at=null where capture_id=p_id;
 return '{}'::jsonb;
end $$;
create function public.punch_station_finish_moa(p_device_token text,p_id uuid,p_job text,p_issue text,p_vector real[])
returns jsonb language sql security invoker set search_path='' begin atomic
 select punch_station.finish_moa(p_device_token,p_id,p_job,p_issue,p_vector);
end;

create view punch_station.moa_results as
 select c.id,c.captured_at,c.received_at,c.employee_id,h.full_name,c.action,c.method,c.status,
   case when a.outcome='waiting' and a.expires_at<=now() then 'unavailable'
   else coalesce(a.outcome,'unavailable') end outcome, f.storage_path,a.approved_at,
   a.decision,a.note,a.reviewed_at,reviewer.full_name reviewer
 from punch_station.captures c join public.attendance_devices d on d.id=c.device_id
 left join punch_station.moa_checks a on a.capture_id=c.id
 left join public.hris_users h on h.id=c.employee_id
 left join public.hris_users reviewer on reviewer.id=a.reviewed_by
 left join public.employee_profile_photos f on f.id=a.photo_id and f.employee_id=c.employee_id
 where d.business_unit_id=punch_station.moa_unit() and (c.employee_id is null or public.can_access_hris_user(c.employee_id));

revoke all on punch_station.moa_reference,punch_station.moa_reference_log,punch_station.moa_checks,
 punch_station.moa_people,punch_station.moa_results from public,anon,authenticated;

create function punch_station.moa_review(p_action text,p_id uuid,p_photo uuid,p_vector real[],p_note text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=public.current_hris_user_id(); person punch_station.moa_people;summary jsonb; is_manager boolean:=punch_station.manager();
begin
 if actor is null or private.attendance_bu_admin(punch_station.moa_unit()) is not true or
   not (is_manager or coalesce(public.has_active_role('HR Staff'),false)) then
   if p_action in ('counts','list') then return '{"access":false}'::jsonb;end if;
   raise exception 'MOA HR access required' using errcode='42501';
 end if;
 if p_action in ('approve','revoke') then
   if actor=p_id or public.can_access_hris_user(p_id) is not true then raise exception 'Another authorized HR reviewer is required' using errcode='42501';end if;
   perform pg_advisory_xact_lock(hashtextextended('moa-photo:'||p_id::text,0));
   perform 1 from public.hris_users where id=p_id for update;
   select * into person from punch_station.moa_people where id=p_id;
   if person.object_id is null or person.photo_id is distinct from p_photo then raise exception 'Photo changed or missing. Refresh and verify the current photo.';end if;
   if p_action='approve' then
     if person.approved_at is not null or not punch_station.valid_descriptor(p_vector) then raise exception 'Refresh or upload a clear photo with one face.';end if;
     insert into punch_station.moa_reference(employee_id,photo_id,object_id,encrypted,approved_by)
     values(p_id,p_photo,person.object_id,extensions.pgp_sym_encrypt(p_vector::text,punch_station.audit_key(),'cipher-algo=aes256'),actor)
     on conflict(employee_id) do update set photo_id=excluded.photo_id,object_id=excluded.object_id,encrypted=excluded.encrypted,
       approved_by=excluded.approved_by,approved_at=excluded.approved_at;
   else
     delete from punch_station.moa_reference where employee_id=p_id and photo_id=p_photo;
     if not found then raise exception 'Approval has already changed. Refresh.';end if;
   end if;
   insert into punch_station.moa_reference_log(employee_id,photo_id,actor,action) values(p_id,p_photo,actor,p_action);
   return '{}'::jsonb;
 elsif p_action in ('cleared','follow_up') then
   if length(trim(coalesce(p_note,''))) not between 3 and 500 then raise exception 'Enter a short review note.';end if;
   perform 1 from punch_station.moa_results where id=p_id and decision is null and outcome not in ('waiting','similar')
    and employee_id is distinct from actor;
   if not found then raise exception 'Not available for your review. Refresh or ask another HR reviewer.';end if;
   insert into punch_station.moa_checks(capture_id,outcome) values(p_id,'unavailable') on conflict do nothing;
   update punch_station.moa_checks set decision=p_action,reviewed_by=actor,reviewed_at=clock_timestamp(),
    note=trim(p_note),outcome=case when outcome='waiting' then 'unavailable' else outcome end,job_hash=null,expires_at=null
   where capture_id=p_id and decision is null and outcome<>'similar' and (outcome<>'waiting' or expires_at<=now());
   if not found then raise exception 'Already reviewed. Refresh.';end if;
   return '{}'::jsonb;
 elsif p_action is null or p_action not in ('list','counts') then raise exception 'Unsupported review action';end if;

 select jsonb_build_object('access',true,'manager',is_manager,'missing',count(*) filter(where object_id is null),
  'pending',count(*) filter(where object_id is not null and approved_at is null),
  'approved',count(*) filter(where approved_at is not null),
  'flags',(select count(*) from punch_station.moa_results where decision is null and outcome not in ('waiting','similar')))
 into summary from punch_station.moa_people where public.can_access_hris_user(id);
 if p_action='counts' then return summary;end if;
 return summary||jsonb_build_object('people',coalesce((select jsonb_agg(to_jsonb(t)) from (
   select id,full_name,code,badge,pin,photo_id,case when object_id is not null then storage_path end storage_path,approved_at,id=actor self
   from punch_station.moa_people where public.can_access_hris_user(id) order by full_name,id) t),'[]'),
  'checks',coalesce((select jsonb_agg(to_jsonb(t)) from (
   select r.*,employee_id=actor self from punch_station.moa_results r
   where decision is null and outcome not in ('waiting','similar')
   order by received_at,id limit 100) t),'[]'),
  'history',coalesce((select jsonb_agg(to_jsonb(t)) from (
   select * from punch_station.moa_results where decision is not null or outcome in ('waiting','similar')
   order by coalesce(reviewed_at,received_at) desc,id limit 50) t),'[]'));
end $$;
create function public.punch_moa_review(p_action text,p_id uuid default null,p_photo uuid default null,p_vector real[] default null,p_note text default null)
returns jsonb language sql security invoker set search_path='' begin atomic
 select punch_station.moa_review(p_action,p_id,p_photo,p_vector,p_note);
end;

revoke all on function punch_station.moa_unit(),punch_station.manager(),punch_station.audit_key(),
 punch_station.clear_reference(),punch_station.valid_descriptor(real[]) from public,anon,authenticated;
do $$declare f regprocedure;begin
 foreach f in array array[
 'punch_station.manage_pair(uuid)'::regprocedure,'public.punch_station_pair(uuid)'::regprocedure,
 'punch_station.manage_access(uuid,text,text,text,boolean,text)'::regprocedure,
 'public.punch_station_credential(uuid,text,text,text,boolean,text)'::regprocedure,
 'punch_station.moa_review(text,uuid,uuid,real[],text)'::regprocedure,
 'public.punch_moa_review(text,uuid,uuid,real[],text)'::regprocedure] loop
   execute format('revoke all on function %s from public,anon,authenticated',f);
   execute format('grant execute on function %s to authenticated',f);
 end loop;
 foreach f in array array[
 'punch_station.submit_moa(text,uuid,text,text,text,timestamptz,text,text)'::regprocedure,
 'public.punch_station_submit_moa(text,uuid,text,text,text,timestamptz,text,text)'::regprocedure,
 'punch_station.finish_moa(text,uuid,text,text,real[])'::regprocedure,
 'public.punch_station_finish_moa(text,uuid,text,text,real[])'::regprocedure] loop
   execute format('revoke all on function %s from public,anon,authenticated',f);
   execute format('grant execute on function %s to anon',f);
 end loop;
end $$;
notify pgrst,'reload schema';
