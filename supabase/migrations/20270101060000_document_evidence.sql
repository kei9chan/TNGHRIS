-- Private, copy-specific evidence. Never enqueue or schedule a message.
create table private.doc_events(
 copy_id uuid not null references private.doc_copies, seq integer not null,
 payload text not null, digest text not null, primary key(copy_id,seq)
);
create table private.doc_exit_permits(
 copy_id uuid not null references private.doc_copies, checklist_id uuid not null, token_hash text not null,
 expires timestamptz not null, revoked timestamptz,
 primary key(copy_id,checklist_id,token_hash)
);
-- Single-use preview, provisioned only outside the app, with no signing or employee request reference.
create table private.doc_code_samples(
 id uuid primary key default gen_random_uuid(), viewer uuid not null, identity_id uuid not null,
 address text not null, expires timestamptz not null, issued timestamptz, salt uuid, digest bytea,
 remaining integer not null default 0, verified timestamptz, provider_id text, delivery text
);
do $$
declare t text;
begin
 foreach t in array array['doc_events','doc_exit_permits','doc_code_samples'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;

create function private.doc_immutable() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Evidence entries are append-only';end $$;
create trigger doc_immutable before update or delete on private.doc_events for each row execute function private.doc_immutable();
create trigger doc_no_clear before truncate on private.doc_events for each statement execute function private.doc_immutable();

-- Canonical snapshot. Files are stored once and bound by content hashes. Exclude transient review keys, OTPs and portal tokens.
create function private.doc_snapshot(cid uuid) returns jsonb language sql security definer set search_path='' set timezone='UTC' as $$
 select jsonb_build_object(
 'copy', (to_jsonb(c)-array['pdf','body','preview_key','preview_rev'])||jsonb_build_object('source_sha256',encode(sha256(coalesce(c.pdf,convert_to(c.body,'UTF8'))),'hex'),'format',case when c.pdf is null then 'txt' else 'pdf' end),
 'batch', to_jsonb(b),
 'service',coalesce((select jsonb_agg((to_jsonb(s)-'scan')||jsonb_build_object('scan_sha256',encode(sha256(s.scan),'hex')) order by seq)
   from private.doc_service s where s.copy_id=cid),'[]'),
 'release',(select to_jsonb(l) from private.doc_releases l where copy_id=cid),
 'requests',coalesce((select jsonb_agg((to_jsonb(r)-'final_pdf')||jsonb_build_object('final_sha256',encode(sha256(r.final_pdf),'hex'),
  'steps',(select jsonb_agg((to_jsonb(t)-array['identity_id','ink'])||jsonb_build_object('ink_sha256',encode(sha256(convert_to(t.ink::text,'UTF8')),'hex')) order by position)
   from private.doc_sign_steps t where t.request=r.id),
  'notes',(select jsonb_agg(to_jsonb(n) order by seq) from private.doc_sign_notes n where n.request=r.id)) order by r.created,r.id)
  from private.doc_sign_requests r where r.copy_id=cid),'[]'))
 from private.doc_copies c join private.doc_batches b on b.id=c.batch where c.id=cid
$$;

-- Keep each immutable source anchored even if a later, unrelated event updates the current snapshot.
create function private.doc_sources(doc jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('original',doc->'copy'->>'source_sha256',
  'recipient',doc->'copy'->>'person','employer',doc->'copy'->>'employer_name',
  'title',doc->'batch'->>'title') ||
  coalesce((select jsonb_object_agg('service-'||(s->>'id'),encode(sha256(convert_to(s::text,'UTF8')),'hex')) from jsonb_array_elements(doc->'service') s),'{}') ||
  coalesce((select jsonb_object_agg('final-'||(r->>'id'),r->>'final_sha256') from jsonb_array_elements(doc->'requests') r where r->>'final_sha256' is not null),'{}') ||
  coalesce((select jsonb_object_agg('signature-'||(v->>'request')||'-'||(v->>'position'),encode(sha256(convert_to(v::text,'UTF8')),'hex'))
    from jsonb_array_elements(doc->'requests') r cross join lateral jsonb_array_elements(nullif(r->'steps','null'::jsonb)) v where v->>'signed' is not null),'{}')
$$;
revoke all on function private.doc_sources(jsonb) from public,anon,authenticated,service_role;
create function private.doc_log(cid uuid,kind text,who uuid,detail jsonb default '{}') returns void language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare prior private.doc_events; event_text text; n int; snap jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(cid::text,1543));
 select * into prior from private.doc_events where copy_id=cid order by seq desc limit 1;
 n:=coalesce(prior.seq,0)+1;
 snap:=private.doc_snapshot(cid);
 event_text:=jsonb_build_object('copy',cid,'seq',n,'previous',coalesce(prior.digest,'origin'),'at',clock_timestamp(),
 'event',kind,'actor',who,'detail',detail,'sources',private.doc_sources(snap),'state',encode(sha256(convert_to(snap::text,'UTF8')),'hex'))::text;
 insert into private.doc_events values(cid,n,event_text,encode(sha256(convert_to(event_text,'UTF8')),'hex'));
end $$;

create function private.doc_integrity(cid uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare link text:='origin'; n int:=0; ev private.doc_events; meta jsonb; snap jsonb:=private.doc_snapshot(cid); sources jsonb:=private.doc_sources(snap);
begin
 for ev in select * from private.doc_events where copy_id=cid order by seq loop
  n:=n+1;meta:=ev.payload::jsonb;
  if (sources @> (meta->'sources')) is not true or ev.seq<>n or meta->>'seq' is distinct from n::text or meta->>'copy' is distinct from cid::text
   or meta->>'previous' is distinct from link or encode(sha256(convert_to(ev.payload,'UTF8')),'hex')<>ev.digest then return false;end if;
  link:=ev.digest;
 end loop;
 return n>0 and meta->>'state'=encode(sha256(convert_to(snap::text,'UTF8')),'hex');
exception when invalid_text_representation then return false;
end $$;

create function private.doc_capture() returns trigger language plpgsql security definer set search_path='' as $$
declare cid uuid; actor uuid; label text; info jsonb:='{}';
begin
 if auth.uid() is not null then actor:=public.current_hris_user_id(); end if;
 if tg_table_name='doc_batches' then
  for cid in select id from private.doc_copies where batch=new.id order by id loop
   perform private.doc_log(cid,'Batch archived',actor);
  end loop;return new;
 elsif tg_table_name='doc_copies' then
  cid:=new.id;
  if tg_op='INSERT' then label:='Copy prepared';
  elsif new.retired is distinct from old.retired then label:='Copy retired';
  elsif new.reviewed_at is distinct from old.reviewed_at then label:='Independent review recorded';
  else return new;end if;
 elsif tg_table_name='doc_service' then
  cid:=new.copy_id;label:='Service recorded';info:=jsonb_build_object('attempt',new.id,'outcome',new.outcome);
 elsif tg_table_name='doc_releases' then
  cid:=new.copy_id;
  if tg_op='INSERT' then label:='Private copy released';
  elsif new.acknowledged is distinct from old.acknowledged then label:='Receipt confirmed';
  elsif new.opened is distinct from old.opened then label:='Private copy opened';
  else return new;end if;
 elsif tg_table_name='doc_sign_requests' then
  cid:=new.copy_id;label:=case when new.final_pdf is not null then 'Final PDF archived' else 'Signature request · '||new.state end;
  info:=jsonb_build_object('request',new.id,'mode',new.mode);
 elsif tg_table_name in ('doc_sign_steps','doc_sign_notes') then
  select copy_id into cid from private.doc_sign_requests where id=new.request;
  if tg_table_name='doc_sign_notes' then label:='Signing · '||new.kind;info:=jsonb_build_object('entry',new.seq);
  else
   if tg_op='INSERT' then label:='Signer assigned';
   elsif new.signed is distinct from old.signed then label:='Signed with email verification';
   elsif new.viewed is distinct from old.viewed then label:='Signing copy viewed';
   else return new;end if;
   info:=jsonb_build_object('step',new.position,'signer',new.person);
  end if;
 elsif tg_table_name='jobs' then
  select copy_id into cid from private.doc_releases where job=new.id;
  if cid is null then return new;end if;
  label:='Telegram · '||new.state;info:=jsonb_build_object('attempt',new.attempts);
 end if;
 perform private.doc_log(cid,label,actor,info);
 return new;
end $$;
revoke all on function private.doc_log(uuid,text,uuid,jsonb),private.doc_snapshot(uuid),private.doc_integrity(uuid),private.doc_capture(),private.doc_immutable() from public,anon,authenticated,service_role;
create trigger evidence_batch after update of archived on private.doc_batches for each row when(new.archived is distinct from old.archived) execute function private.doc_capture();
create trigger evidence_copy after insert or update of reviewed_at,retired on private.doc_copies for each row execute function private.doc_capture();
create trigger evidence_service after insert on private.doc_service for each row execute function private.doc_capture();
create trigger evidence_release after insert or update on private.doc_releases for each row execute function private.doc_capture();
create trigger evidence_request after insert or update on private.doc_sign_requests for each row execute function private.doc_capture();
create trigger evidence_steps after insert or update on private.doc_sign_steps for each row execute function private.doc_capture();
create trigger evidence_notes after insert on private.doc_sign_notes for each row execute function private.doc_capture();
create trigger evidence_delivery after update of state on telegram_private.jobs for each row
 when(new.category='document_copy' and new.state is distinct from old.state) execute function private.doc_capture();
-- Existing records, if any, get a clearly dated baseline, never invented prior events.
select private.doc_log(id,'Existing copy at audit start',null) from private.doc_copies;

create view private.doc_case_index as
 select c.id,c.person,c.employee_no as number,c.employee_name as name,c.employer_name as employer,b.title,
 b.owner_id,b.reviewer,b.archived,c.created,c.retired,ss.outcome,l.released,l.opened,l.acknowledged,
 r.state,r.mode,r.activated,r.final_pdf is not null as final_ready,step.signer,step.position,
 case when c.retired is not null then 'Retired' when r.state is not null then r.state
 when l.acknowledged is not null then 'Receipt confirmed' when l.released is not null then 'Released'
 when ss.outcome is not null then 'Paper · '||ss.outcome when c.reviewed_at is not null then 'Reviewed' else 'Draft' end status,
 case when b.archived or c.retired is not null then null
 when r.state='Signing' and r.activated is not null and step.person is not null and private.signing_email(step.person,step.identity_id) is not null
 and exists(select from private.doc_checks dc where dc.id=c.id and dc.status='Reviewed' and dc.rev=r.roster_rev)
 then case when step.position=1 then 'Signature requested' else 'Countersignature requested' end
 when ss.outcome='unsigned' and l.released is not null and l.acknowledged is null then 'Receipt requested' end reminder
 from private.doc_copies c join private.doc_batches b on b.id=c.batch
 left join lateral(select outcome from private.doc_service where copy_id=c.id order by seq desc limit 1) ss on true
 left join private.doc_releases l on l.copy_id=c.id
 left join private.doc_sign_requests r on r.copy_id=c.id and r.state<>'Cancelled'
 left join lateral(select * from private.doc_sign_steps where request=r.id and signed is null order by position limit 1) step on true;
revoke all on private.doc_case_index from public,anon,authenticated,service_role;

create function public.document_evidence(action text,args jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_hris_user_id(); cid uuid:=(args->>'copy')::uuid; subject_id uuid:=(args->>'person')::uuid;
 item private.doc_case_index; valid boolean; result jsonb; data bytea;
begin
 if me is null or public.file_review_access() is not true or not exists(select from private.doc_staff where id=me and auth_user_id=auth.uid()) then raise insufficient_privilege;end if;
 if action in ('index','file') then
  if action='file' and (subject_id is null or subject_id=me or not exists(select from private.file_review_roster where emp=subject_id)) then raise insufficient_privilege;end if;
  return (select coalesce(jsonb_agg((to_jsonb(i)-array['owner_id','reviewer']) order by created desc),'[]') from private.doc_case_index i
   where me in (owner_id,reviewer) and person<>me and (action='index' or (person=subject_id and retired is null and
    (outcome is not null or released is not null or state in ('Complete','Declined')))));
 end if;
 perform pg_advisory_xact_lock(hashtextextended(cid::text,1543));
 select * into item from private.doc_case_index where id=cid and me in(owner_id,reviewer) and person<>me;
 if not found then raise insufficient_privilege;end if;
 valid:=private.doc_integrity(cid) is true;
 if action='part' and valid then
  if args->>'key'='original' then select coalesce(pdf,convert_to(body,'UTF8')) into data from private.doc_copies where id=cid;
  elsif args->>'key'='signed' then select final_pdf into data from private.doc_sign_requests where copy_id=cid and state='Complete';
  elsif args->>'key'='scan' then select scan into data from private.doc_service where copy_id=cid and id=(args->>'attempt')::uuid;
  end if;
  if data is null then raise insufficient_privilege;end if;
  return to_jsonb(encode(data,'base64'));
 end if;
 if action='export' then
  if item.state='Complete' and not item.final_ready then raise exception 'Generate the signed PDF first.';end if;
  if not valid then raise exception 'Evidence verification failed. Export blocked.';end if;
  perform private.doc_log(cid,'Evidence export requested',me);
 elsif action<>'history' then raise insufficient_privilege;end if;
 select jsonb_build_object('valid',valid,'snapshot',private.doc_snapshot(cid)::text,'events',
  coalesce((select jsonb_agg(jsonb_build_object('payload',e.payload,'digest',e.digest,'actor',h.full_name) order by e.seq)
   from private.doc_events e left join public.hris_users h on h.id=(e.payload::jsonb->>'actor')::uuid where e.copy_id=cid),'[]'),
  'exitAccess',exists(select from private.doc_exit_permits x join offboarding_access.grants g
   on g.checklist_id=x.checklist_id and g.token_hash=x.token_hash where x.copy_id=cid and g.employee_id=item.person and x.revoked is null
    and x.expires>now() and g.revoked_at is null and g.expires_at>now())) into result;
 return result;
end $$;
revoke all on function public.document_evidence(text,jsonb) from public,anon,service_role;
grant execute on function public.document_evidence(text,jsonb) to authenticated;


-- Revalidate the existing per-checklist token for every read. A new portal token never inherits past access.
create function public.document_exit(p_token text,p_copy uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare g offboarding_access.grants; result jsonb; uid uuid;
begin
 perform public.offboarding_portal(p_token,null,null);
 select * into g from offboarding_access.grants where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')
  and revoked_at is null and expires_at>clock_timestamp() for update;
 if not found then raise insufficient_privilege;end if;
 uid:=g.employee_id;
 if not exists(select from public.hris_users where id=uid and lower(status)='inactive') then raise insufficient_privilege;end if;
 if p_copy is null then
  return (select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'title',i.title,'employer',i.employer,
     'expires',least(g.expires_at,p.expires),'signed',i.final_ready) order by i.created desc),'[]')
   from private.doc_exit_permits p join private.doc_case_index i on i.id=p.copy_id
   where p.checklist_id=g.checklist_id and p.token_hash=g.token_hash and i.person=uid and i.retired is null
    and p.revoked is null and p.expires>clock_timestamp() and (i.released is not null or i.final_ready));
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_copy::text,1543));
 if not exists(select from private.doc_exit_permits where copy_id=p_copy and checklist_id=g.checklist_id and token_hash=g.token_hash
   and revoked is null and expires>clock_timestamp() for update) then raise insufficient_privilege;end if;
 select jsonb_build_object('pdf',encode(coalesce(r.final_pdf,c.pdf),'base64'),'body',case when r.final_pdf is null then c.body end)
 into result from private.doc_copies c left join private.doc_releases l on l.copy_id=c.id
 left join private.doc_sign_requests r on r.copy_id=c.id and r.state='Complete'
 where c.person=uid and c.id=p_copy and c.retired is null and (l.released is not null or r.final_pdf is not null);
 if result is null or private.doc_integrity(p_copy) is not true or g.expires_at<=clock_timestamp() then raise insufficient_privilege;end if;
 perform private.doc_log(p_copy,'Offboarding download requested',uid);
 return result;
end $$;
revoke all on function public.document_exit(text,uuid) from public,service_role;
grant execute on function public.document_exit(text,uuid) to anon,authenticated;

-- An isolated, explicitly provisioned self-test. No email address or user supplied by the browser.
create function public.document_sample(action text,args jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_hris_user_id(); sample private.doc_code_samples;
begin
 if not exists(select from private.doc_staff where id=me and auth_user_id=auth.uid()) or public.file_review_access() is not true then raise insufficient_privilege; end if;
 select * into sample from private.doc_code_samples where viewer=me and identity_id=auth.uid()
 and address=private.signing_email(me,auth.uid()) and expires>clock_timestamp()
 and (action='read' or id=(args->>'id')::uuid) order by expires desc limit 1 for update;
 if not found then
  if action='read' then return 'null'; end if;
  raise insufficient_privilege;
 end if;
 if action='read' then
  return jsonb_build_object('id',sample.id,'email',sample.address,'issued',sample.issued,'delivery',sample.delivery,
    'until',least(sample.expires,sample.issued+interval '10 minutes'),'verified',sample.verified,'remaining',sample.remaining);
 elsif action='authorize' and sample.issued is null then
  return to_jsonb(me);
 elsif action='verify' and sample.issued>clock_timestamp()-interval '10 minutes' and sample.remaining>0 and sample.verified is null then
  if sample.digest is not null and args->>'code' ~ '^[0-9]{6}$' and sample.digest=sha256(convert_to(sample.salt::text||(args->>'code'),'UTF8')) then
   update private.doc_code_samples set remaining=0,digest=null,verified=clock_timestamp() where id=sample.id;return 'true';
  end if;
  update private.doc_code_samples set remaining=remaining-1 where id=sample.id;
  return 'false';
 end if;
 raise insufficient_privilege;
end $$;
revoke all on function public.document_sample(text,jsonb) from public,anon,service_role;
grant execute on function public.document_sample(text,jsonb) to authenticated;

create function public.document_sample_issue(p_request uuid,p_person uuid,p_code text) returns text
language plpgsql security definer set search_path='' as $$
declare nonce uuid:=gen_random_uuid(); dest text;
begin
 if p_code is null or p_code !~ '^[0-9]{6}$' then raise insufficient_privilege;end if;
 update private.doc_code_samples a set issued=clock_timestamp(),salt=nonce,digest=sha256(convert_to(nonce::text||p_code,'UTF8')),
  remaining=5, delivery='Processing' where a.id=p_request and a.viewer=p_person and a.issued is null and a.expires>clock_timestamp()
  and a.address=private.signing_email(p_person,a.identity_id)
  and exists(select from private.doc_staff d where d.id=p_person and d.auth_user_id=a.identity_id) returning a.address into dest;
 if dest is null then raise insufficient_privilege;end if;
 return dest;
end $$;
create function public.document_sample_delivery(p_request uuid,p_provider text,p_status text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if p_status not in ('Accepted','Failed','Delivered','Bounced','Delayed','Suppressed') then raise insufficient_privilege;end if;
 update private.doc_code_samples set delivery=p_status,provider_id=p_provider,
  remaining=case when p_status in ('Failed','Bounced','Suppressed') then 0 else remaining end
 where id=p_request and issued is not null and (provider_id is null or provider_id=p_provider);
end $$;
revoke all on function public.document_sample_issue(uuid,uuid,text),public.document_sample_delivery(uuid,text,text) from public,anon,authenticated;
grant execute on function public.document_sample_issue(uuid,uuid,text),public.document_sample_delivery(uuid,text,text) to service_role;
