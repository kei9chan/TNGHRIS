-- Append-only physical attempts. Scans are internal evidence, never inbox attachments.
create table private.doc_service(
 id uuid primary key default gen_random_uuid(), seq bigint generated always as identity unique,
 copy_id uuid not null references private.doc_copies, actor uuid not null, recorded timestamptz not null default now(),
 outcome text not null check(outcome in ('signed','unsigned','refused','absent')),
 occurred timestamptz not null, received timestamptz,
 place text not null check(length(place) between 1 and 200),
 representative text not null check(length(representative) between 1 and 150),
 witness1 text check(length(witness1)<=150),witness2 text check(length(witness2)<=150),
 notes text check(length(notes)<=1200), scan bytea
);
create index doc_attempts on private.doc_service(copy_id,seq desc);
-- No UI or client grants for these permits. Empty on deployment.
create table private.doc_permits(
 attempt uuid primary key references private.doc_service, expires timestamptz not null
);
create table private.doc_releases(
 copy_id uuid primary key references private.doc_copies, attempt uuid unique not null references private.doc_service,
 actor uuid not null, released timestamptz not null default now(), job uuid unique,
 opened timestamptz, acknowledged timestamptz, receipt text
);
-- One administrator-only sample, independent of all employee copies and service history.
create table private.doc_test_targets(
 job uuid primary key, viewer uuid not null, entity uuid not null references private.employer_entities,
 expires timestamptz not null
);
do $$
declare t text;
begin
 foreach t in array array['doc_service','doc_permits','doc_releases','doc_test_targets'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('revoke all on table private.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;

create function private.doc_frozen() returns trigger language plpgsql set search_path='' security definer as $$
begin
 if exists(select 1 from private.doc_service where copy_id=old.id) then
  raise exception 'A service record is on file. Keep this copy for the audit trail.';
 end if;
 return new;
end $$;
revoke all on function private.doc_frozen() from public,anon,authenticated,service_role;
create trigger doc_preserve before update of retired on private.doc_copies for each row
 when (new.retired is distinct from old.retired) execute function private.doc_frozen();

create function public.doc_handover(action text,args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=public.current_hris_user_id(); b private.doc_batches; c private.doc_checks;
 s private.doc_service; r private.doc_releases; channel bigint; status_text text; allowed boolean;
 raw bytea; moment timestamptz; receipt_time timestamptz; outcome_in text:=args->>'outcome';
 w1 text:=nullif(trim(args->>'witness1'),''); w2 text:=nullif(trim(args->>'witness2'),'');
 note text:=nullif(trim(args->>'notes'),''); job_id uuid;
begin
 if public.file_review_access() is not true or not exists(select 1 from private.doc_staff where id=me and auth_user_id=auth.uid()) then
  raise insufficient_privilege;
 end if;
 select * into b from private.doc_batches where id=(args->>'batch')::uuid and me in (owner_id,reviewer) for update;
 if not found or b.archived then raise insufficient_privilege; end if;
 if action='summary' then
  return (select coalesce(jsonb_agg(jsonb_build_object('copy',d.id,'outcome',a.outcome,'released',l.released,
   'delivery',case when l.copy_id is null then 'Held' when l.job is null then 'Unlinked' else coalesce(j.state,'Check history') end,
   'opened',l.opened,'acknowledged',l.acknowledged)),'[]')
   from private.doc_checks d
   left join lateral (select outcome from private.doc_service where copy_id=d.id order by seq desc limit 1) a on true
   left join private.doc_releases l on l.copy_id=d.id left join telegram_private.jobs j on j.id=l.job
   where d.batch=b.id and a.outcome is not null);
 end if;
 select * into c from private.doc_checks where id=(args->>'copy')::uuid and batch=b.id;
 if not found then raise insufficient_privilege; end if;
 select * into s from private.doc_service where copy_id=c.id order by seq desc limit 1;
 select * into r from private.doc_releases where copy_id=c.id;
 if action='evidence' then
  select scan into raw from private.doc_service where copy_id=c.id and id=(args->>'attempt')::uuid;
  if raw is null then raise insufficient_privilege; end if;
  return to_jsonb(encode(raw,'base64'));
 end if;
 select a.chat_id into channel from telegram_private.accounts a where a.user_id=c.person and a.chat_id>0
  and not exists(select 1 from telegram_private.accounts x where x.chat_id=a.chat_id and x.user_id<>c.person);
 allowed:=b.owner_id=me and c.status='Reviewed' and r.copy_id is null and s.outcome in ('signed','unsigned')
  and exists(select from private.doc_permits g where g.attempt=s.id and g.expires>clock_timestamp());
 if action='read' then
  select state into status_text from telegram_private.jobs where id=r.job;
  return jsonb_build_object('item',to_jsonb(c),'linked',channel is not null,'allowed',allowed is true,
    'released',r.released,'opened',r.opened,'acknowledged',r.acknowledged,'delivery',case when r.copy_id is null then 'Held'
    when r.job is null then 'Unlinked' else coalesce(status_text,'Check history') end,
    'history',(select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'outcome',h.outcome,'occurred',h.occurred,'received',h.received,
     'place',h.place,'representative',h.representative,'witness1',h.witness1,'witness2',h.witness2,'notes',h.notes,
     'scan',h.scan is not null,'recorded',h.recorded,'actor',u.full_name) order by h.seq desc),'[]')
     from private.doc_service h left join public.hris_users u on u.id=h.actor where h.copy_id=c.id));
 end if;
 if me<>b.owner_id or c.status<>'Reviewed' or r.copy_id is not null or
  s.id is distinct from (args->>'previous')::uuid or c.rev is distinct from (args->>'rev')::bigint then
  raise exception 'Refresh the record. Only the preparer can act on a current reviewed copy.';
 end if;
 if action='record' then
  moment:=(args->>'occurred')::timestamptz; receipt_time:=(args->>'received')::timestamptz;
  if moment is null or moment>clock_timestamp() or nullif(trim(args->>'place'),'') is null
   or nullif(trim(args->>'representative'),'') is null or outcome_in is null or outcome_in not in ('signed','unsigned','refused','absent')
   or (outcome_in in ('signed','unsigned'))<>(receipt_time is not null) or receipt_time>clock_timestamp() or receipt_time<moment
   or (outcome_in<>'signed' and note is null) or (s.id is not null and note is null)
   or (outcome_in in ('refused','unsigned') and w1 is null)
   or (w2 is not null and (w1 is null or lower(w1)=lower(w2))) then raise exception 'Check service details, times, witnesses and notes'; end if;
  if args->>'scan' is not null then
   if length(args->>'scan')>6990508 then raise exception 'Scan exceeds 5 MB'; end if;
   raw:=decode(args->>'scan','base64');
   if octet_length(raw) not between 40 and 5242880 or substring(raw from 1 for 5)<>convert_to('%PDF-','UTF8')
    or position(convert_to('%%EOF','UTF8') in substring(raw from greatest(octet_length(raw)-1024,1)))=0 then
    raise exception 'Attach a complete PDF scan'; end if;
  end if;
  if outcome_in='signed' and raw is null then raise exception 'Attach the signed receipt'; end if;
  insert into private.doc_service(copy_id,actor,outcome,occurred,received,place,representative,witness1,witness2,notes,scan)
   values(c.id,me,outcome_in,moment,receipt_time,trim(args->>'place'),trim(args->>'representative'),w1,w2,note,raw);
  return 'true';
 elsif action='release' then
  if allowed is not true or args->>'confirm' is distinct from 'RELEASE ONE' then raise exception 'Employee delivery is locked'; end if;
  delete from private.doc_permits where attempt=s.id and expires>clock_timestamp();
  if not found then raise exception 'Employee delivery is locked'; end if;
  if channel is not null then
   insert into telegram_private.jobs(user_id,chat_id,kind,category,entity_id,event_key,path,payload)
    values(c.person,channel,'notification','document_copy',c.id,'doc-copy:'||c.id,'/my-documents?copy='||c.id,
      jsonb_build_object('employer',c.employer)) returning id into job_id;
  end if;
  insert into private.doc_releases(copy_id,attempt,actor,job) values(c.id,s.id,me,job_id);
  return 'true';
 end if;
 raise insufficient_privilege;
end $$;
revoke all on function public.doc_handover(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.doc_handover(text,jsonb) to authenticated;

create function public.my_private_documents(action text,args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_hris_user_id(); cid uuid:=(args->>'copy')::uuid; result jsonb; label text;
 receipt_text constant text:='I confirm receipt of this document only. This does not indicate agreement, resignation, waiver, quitclaim or confirmation of payment.';
begin
 if me is null or not exists(select 1 from public.hris_users where id=me and auth_user_id=auth.uid()
  and status='Active' and not coalesce(is_duplicate,false) and coalesce(registration_status,'Approved')='Approved') then
  raise insufficient_privilege; end if;
 if action='sample' then
  select e.name into label from private.doc_test_targets t join private.employer_entities e on e.id=t.entity
   join private.doc_staff d on d.id=t.viewer and d.auth_user_id=auth.uid()
   where t.job=(args->>'sample')::uuid and t.viewer=me and t.expires>now();
  if not found then raise insufficient_privilege; end if;
  return jsonb_build_object('employer',label,'sample',true);
 elsif action='list' then
  return (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'employer',c.employer_name,'title',b.title,
   'released',r.released,'opened',r.opened) order by r.released desc),'[]')
   from private.doc_releases r join private.doc_copies c on c.id=r.copy_id join private.doc_batches b on b.id=c.batch
   where c.person=me);
 elsif action='open' then
  update private.doc_releases r set opened=coalesce(r.opened,now())
   from private.doc_copies c, private.doc_batches b, private.doc_service s
   where r.copy_id=cid and c.id=cid and b.id=c.batch and c.person=me and s.id=r.attempt
   returning jsonb_build_object('id',cid,'title',b.title,'employer',c.employer_name,'released',r.released,
   'outcome',s.outcome,'acknowledged',r.acknowledged,'statement',receipt_text,'pdf',encode(c.pdf,'base64'),'body',c.body) into result;
 elsif action='acknowledge' and args->>'statement'=receipt_text then
  update private.doc_releases r set acknowledged=coalesce(acknowledged,now()),receipt=receipt_text
   from private.doc_copies c,private.doc_service s where r.copy_id=cid and c.id=cid and c.person=me and s.id=r.attempt
   and s.outcome='unsigned' and r.opened is not null returning to_jsonb(r.acknowledged) into result;
 end if;
 if result is null then raise insufficient_privilege; end if;
 return result;
end $$;
revoke all on function public.my_private_documents(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.my_private_documents(text,jsonb) to authenticated;

-- Recheck binding when the existing private worker claims a message. No general dispatch or new schedule.
alter function telegram_private.deliverable(telegram_private.jobs) rename to deliverable_before_document_copies;
create function telegram_private.deliverable(j telegram_private.jobs) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if j.category='document_preview' then
  return j.kind='test' and j.attempts=0 and j.chat_id>0 and j.path='/my-documents?sample='||j.id and exists(
   select 1 from private.doc_test_targets t join private.doc_staff d on d.id=t.viewer
    join private.employer_entities e on e.id=t.entity join telegram_private.accounts a on a.user_id=t.viewer
    where t.viewer=j.user_id and t.job=j.id and t.expires>now() and a.chat_id=j.chat_id
    and j.payload=jsonb_build_object('employer',e.name,'selfTest',true));
 elsif j.category='document_copy' then
  return j.kind='notification' and j.chat_id>0 and j.path='/my-documents?copy='||j.entity_id and exists(
   select 1 from private.doc_releases r join private.doc_copies c on c.id=r.copy_id
    join telegram_private.accounts a on a.user_id=c.person
    where r.job=j.id and r.copy_id=j.entity_id and c.person=j.user_id and a.chat_id=j.chat_id
    and j.payload=jsonb_build_object('employer',c.employer_name));
 end if;
 return telegram_private.deliverable_before_document_copies(j);
end $$;
revoke all on function telegram_private.deliverable(telegram_private.jobs) from public,anon,authenticated,service_role;
