-- Reuse the leased Operations email outbox and provider idempotency keys.
-- A null unit_id is re-authorized as an active Board of Director at claim time.
create function public.guest_pulse_queue_weekly_email() returns void
language plpgsql security definer set search_path='' as $$
declare local_now timestamp:=now() at time zone 'Asia/Manila';
 finish date:=date_trunc('week',local_now)::date; report text;
begin
 if local_now < finish + time '08:00' then return; end if;
 with reviews as materialized (
  select r.*,t.form from guest_pulse.reviews r join guest_pulse.tables t using(token)
  where r.created_at >= (finish-7)::timestamp at time zone 'Asia/Manila'
    and r.created_at < finish::timestamp at time zone 'Asia/Manila'
 ), counts as (
  select f.id,b.name,f.title,count(r.id) n,count(r.id) filter(where r.manager) followups
  from guest_pulse.forms f join public.business_units b on b.id=f.unit
  left join reviews r on r.form=f.id
  group by f.id,b.name
  having count(r.id)>0 or (f.active and f.active_since <= (finish-7)::timestamp at time zone 'Asia/Manila')
 ), answers as materialized (
  select r.form,a from reviews r cross join lateral jsonb_array_elements(r.answers) a
 ), ratings as (
  select form,a->>'label' label,round(avg((a->>'value')::numeric),2) score,count(*) n
  from answers where a->>'type'='rating' and a->>'value' in('1','2','3','4','5') group by form,a->>'label'
 ), choices as (
  select form,a->>'label' label,a->>'value' value,count(*) n from answers
  where a->>'type'='choice' and nullif(a->>'value','') is not null group by form,a->>'label',a->>'value'
 ), tags as (
  select form,a->>'label' label,t.value,count(*) n from answers
  cross join lateral jsonb_array_elements_text(case when jsonb_typeof(a->'tags')='array' then a->'tags' else '[]'::jsonb end) t
  group by form,a->>'label',t.value
 )
 select string_agg(c.name||' · '||c.title||E'\n'||c.n||' responses · '||c.followups||' manager requests'||
  case when c.n=0 then E'\nNo feedback received. Check QR placement and whether guests are being invited.' else
   coalesce((select E'\nRatings (out of 5):\n'||string_agg(label||': '||score||' ('||n||' ratings)',E'\n' order by label) from ratings where form=c.id),'')||
   coalesce((select E'\nGuest choices:\n'||string_agg(label||' — '||value||': '||n,E'\n' order by label,value) from choices where form=c.id),'')||
   coalesce((select E'\nSelected feedback themes:\n'||string_agg(label||' — '||value||': '||n,E'\n' order by n desc,label,value) from tags where form=c.id),'') end,
  E'\n\n' order by c.name,c.title) into report from counts c;
 if report is null then return; end if;
 insert into operations_private.checklist_mail(event_key,recipient,subject,message)
 select 'guest-pulse-week:'||finish,h.id,'Guest Pulse · Weekly feedback report · '||(finish-7)||' to '||(finish-1),
  'Reporting period: '||(finish-7)||' to '||(finish-1)||E' (Philippine time)\nBased on feedback submitted during the reporting week.\n\n'||report||
  E'\n\nManager requests count requests made during visits; it does not indicate whether follow-up is still outstanding. Guest comments and contact details remain in HRIS.'
 from public.hris_users h where lower(h.status::text)='active' and h.email like '%@%'
  and operations_private.role_unit(h.id,null,array['Board of Director'])
 on conflict(event_key,recipient) do nothing;
end $$;
revoke all on function public.guest_pulse_queue_weekly_email() from public,anon,authenticated;
grant execute on function public.guest_pulse_queue_weekly_email() to service_role;

alter function guest_pulse.weekly() rename to weekly_notifications;
create function guest_pulse.weekly() returns void language plpgsql security definer set search_path='' as $$
begin
 perform guest_pulse.weekly_notifications();
 perform public.guest_pulse_queue_weekly_email();
end $$;
revoke all on function guest_pulse.weekly(),guest_pulse.weekly_notifications() from public,anon,authenticated;


-- BODs may request a deduplicated catch-up through the authenticated HRIS UI.
create function public.guest_pulse_email_access() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.hris_users h where h.id=public.current_hris_user_id()
  and lower(h.status::text)='active' and operations_private.role_unit(h.id,null,array['Board of Director']))
$$;
revoke all on function public.guest_pulse_email_access() from public,anon;
grant execute on function public.guest_pulse_email_access() to authenticated;

-- Allow an email to reopen the exact Monday–Sunday reporting period.
create or replace function public.guest_pulse_workspace(period text) returns jsonb
language sql stable security definer set search_path='' as $$
with bounds as (
 select case when period ~ '^Week of [0-9]{4}-[0-9]{2}-[0-9]{2}$' then substring(period from 9)::date::timestamp
  when period='Last week' then date_trunc('week',now() at time zone 'Asia/Manila')-interval '7 days'
  else date_trunc(case period when 'Today' then 'day' when 'This month' then 'month' else 'week' end,now() at time zone 'Asia/Manila') end as lo
)
select jsonb_build_object('canEmail',public.guest_pulse_email_access(),'units',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'edit',guest_pulse.allowed(id,true)) order by name) from public.business_units where guest_pulse.allowed(id,false)),'[]'),
'forms',coalesce((select jsonb_agg(to_jsonb(f) || jsonb_build_object('tables',coalesce((select jsonb_agg(to_jsonb(t) order by length(label),label) from guest_pulse.tables t where t.form=f.id),'[]'))) from guest_pulse.forms f where guest_pulse.allowed(unit,false)),'[]'),
'reviews',coalesce((select jsonb_agg(to_jsonb(r)||jsonb_build_object('form',f.id) order by r.created_at desc) from guest_pulse.reviews r join guest_pulse.tables t using(token) join guest_pulse.forms f on f.id=t.form cross join bounds
 where guest_pulse.allowed(unit,false) and r.created_at >= (lo at time zone 'Asia/Manila')
 and (not (period='Last week' or period like 'Week of %') or r.created_at < ((lo+interval '7 days') at time zone 'Asia/Manila'))),'[]'))
$$;

-- Restricted catch-up sender: never drains unrelated email jobs.
create function public.guest_pulse_claim_weekly_email() returns jsonb
language plpgsql security definer set search_path='' as $$
declare delivery operations_private.checklist_mail; address text;
begin
 select q.* into delivery from operations_private.checklist_mail q join public.hris_users h on h.id=q.recipient
 where q.event_key like 'guest-pulse-week:%' and q.sent_at is null and q.retry_at<=now()
  and lower(h.status::text)='active' and h.email like '%@%'
  and operations_private.role_unit(h.id,null,array['Board of Director'])
 order by q.retry_at,q.id limit 1 for update of q skip locked;
 if not found then return null; end if;
 select email into address from public.hris_users where id=delivery.recipient;
 update operations_private.checklist_mail set lease=gen_random_uuid(),retry_at=now()+interval '15 minutes'
 where id=delivery.id returning * into delivery;
 return jsonb_build_object('id',delivery.id,'token',delivery.lease,'email',address,'subject',delivery.subject,'message',delivery.message,'unit',delivery.unit_id);
end $$;
revoke all on function public.guest_pulse_claim_weekly_email() from public,anon,authenticated;
grant execute on function public.guest_pulse_claim_weekly_email() to service_role;
