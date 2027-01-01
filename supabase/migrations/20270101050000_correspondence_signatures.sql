-- Separate from existing envelopes. No issuance, messages, backfill, or schedules.
create table private.doc_sign_requests (
 id uuid primary key default gen_random_uuid(), copy_id uuid not null references private.doc_copies,
 mode text not null check(mode in ('receipt','agreement')), fingerprint text not null, roster_rev bigint not null,
 state text not null default 'Draft' check(state in ('Draft','Reviewed','Signing','Question','Declined','Complete','Cancelled')),
 created timestamptz not null default now(), approved timestamptz, activated timestamptz, completed timestamptz,
 final_pdf bytea
);
create unique index doc_sign_one on private.doc_sign_requests(copy_id) where state<>'Cancelled';
create table private.doc_sign_steps (
 request uuid not null references private.doc_sign_requests, position int not null check(position between 1 and 3),
 person uuid not null, identity_id uuid not null, signer text not null, statement text not null,
 viewed timestamptz, signed timestamptz, typed text, ink jsonb,
 primary key(request,position), unique(request,person), unique(request,identity_id)
);
create index doc_sign_person on private.doc_sign_steps(person,request);
create table private.doc_sign_notes (
 seq bigint generated always as identity primary key, request uuid not null references private.doc_sign_requests,
 actor uuid not null, kind text not null, body text not null check(length(body) between 1 and 1200), recorded timestamptz not null default now()
);
create index doc_sign_conversation on private.doc_sign_notes(request,seq);
-- Only a separate privileged authorization can unlock one reviewed request.
create table private.doc_sign_permits (
 request uuid primary key references private.doc_sign_requests, expires timestamptz not null, used timestamptz
);
create table private.doc_sign_codes (
 person uuid primary key, request uuid not null references private.doc_sign_requests, salt uuid not null,
 digest bytea, address text not null, issued timestamptz not null, remaining int not null,
 window_start timestamptz not null, sends int not null
);
do $$
declare t text;
begin
 foreach t in array array['doc_sign_requests','doc_sign_steps','doc_sign_permits','doc_sign_notes','doc_sign_codes'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;

create function private.signing_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare cid uuid;
begin
 if tg_table_name='doc_batches' then
  if exists(select from private.doc_sign_requests r join private.doc_copies c on c.id=r.copy_id
    where c.batch=new.id and r.state in ('Draft','Reviewed','Signing','Question')) then
   raise exception 'Finish or cancel pending signature requests before archiving.'; end if;
  return new;
 end if;
 if tg_table_name='doc_copies' then cid:=new.id; else cid:=new.copy_id; end if;
 if exists(select from private.doc_sign_requests where copy_id=cid and state<>'Cancelled') then
  raise exception 'An electronic signature record exists. Check it before proceeding.'; end if;
 return new;
end $$;
revoke all on function private.signing_guard() from public,anon,authenticated,service_role;
create trigger doc_sign_before_paper before insert on private.doc_service for each row execute function private.signing_guard();
create trigger doc_sign_preserve before update of retired on private.doc_copies for each row when(new.retired is distinct from old.retired) execute function private.signing_guard();
create trigger doc_sign_archive before update of archived on private.doc_batches for each row when(new.archived) execute function private.signing_guard();

create function private.signing_email(uid uuid,identity_id uuid) returns text language sql stable security definer set search_path='' as $$
 select lower(trim(h.email)) from public.hris_users h join auth.users a on a.id=h.auth_user_id
 where h.id=uid and a.id=identity_id and a.email_confirmed_at is not null and lower(trim(a.email))=lower(trim(h.email))
 and h.email ~ '^[^[:space:]<>,;@]+@[^[:space:]<>,;@]+[.][^[:space:]<>,;@]+$'
 and h.status='Active' and not coalesce(h.is_duplicate,false) and coalesce(h.registration_status,'Approved')='Approved'
$$;
revoke all on function private.signing_email(uuid,uuid) from public,anon,authenticated,service_role;

-- All actions recheck the employee account, reviewed copy and current signer under a row lock.
create function public.doc_signing(action text,args jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_hris_user_id(); staff boolean; manager boolean;
 b private.doc_batches; c private.doc_copies; r private.doc_sign_requests; s private.doc_sign_steps; pin private.doc_sign_codes;
 cid uuid:=(args->>'copy')::uuid; rid uuid:=(args->>'request')::uuid; signer_id uuid; idx int:=0;
 msg text:=trim(args->>'message'); intent text:=args->>'mode'; can_act boolean; member boolean; current_copy boolean;
 stamp timestamptz:=clock_timestamp(); mark jsonb:=args->'ink'; line jsonb; total int:=0; point jsonb;
begin
 if me is null or not exists(select from public.hris_users where id=me and auth_user_id=auth.uid() and status='Active'
  and not coalesce(is_duplicate,false) and coalesce(registration_status,'Approved')='Approved') then raise insufficient_privilege;end if;
 staff:=public.file_review_access() is true and exists(select from private.doc_staff where id=me and auth_user_id=auth.uid());
 if action='access' then return to_jsonb(staff);end if;
 if action='inbox' then
  return (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'title',d.title,'employer',p.employer_name,'state',a.state,
   'mode',a.mode,'signed',t.signed,'position',t.position) order by a.activated desc),'[]')
   from private.doc_sign_steps t join private.doc_sign_requests a on a.id=t.request
   join private.doc_copies p on p.id=a.copy_id join private.doc_batches d on d.id=p.batch
   where t.person=me and t.identity_id=auth.uid() and (t.position=1 or staff) and a.activated is not null
   and not exists(select from private.doc_sign_steps prior where prior.request=a.id and prior.position<t.position and prior.signed is null));
 end if;
 if action='overview' and staff then
  return (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'batch',d.id,'title',d.title,'employer',p.employer_name,
   'name',p.employee_name,'mode',a.mode,'state',a.state) order by (a.state='Question') desc,a.created desc),'[]')
   from private.doc_sign_requests a join private.doc_copies p on p.id=a.copy_id join private.doc_batches d on d.id=p.batch
   where me in (d.owner_id,d.reviewer) and a.state<>'Cancelled');
 end if;
 if action='summary' and staff then
  return (select coalesce(jsonb_agg(jsonb_build_object('copy',a.copy_id,'id',a.id,'state',a.state,'mode',a.mode)),'[]')
   from private.doc_sign_requests a join private.doc_copies p on p.id=a.copy_id join private.doc_batches d on d.id=p.batch
   where d.id=(args->>'batch')::uuid and me in (d.owner_id,d.reviewer) and a.state<>'Cancelled');
 end if;
 if rid is not null then select copy_id into cid from private.doc_sign_requests where id=rid;end if;
 select * into b from private.doc_batches where id=(select batch from private.doc_copies where id=cid) for update;
 if not found then raise insufficient_privilege;end if;
 manager:=staff and me in (b.owner_id,b.reviewer);
 select * into c from private.doc_copies where id=cid and retired is null;
 if not found then raise insufficient_privilege;end if;
 select * into r from private.doc_sign_requests where copy_id=cid and state<>'Cancelled' for update;
 if rid is not null and r.id is distinct from rid then raise insufficient_privilege;end if;
 current_copy:=not b.archived and (r.id is null or r.roster_rev=c.reviewed_rev) and exists(select from private.doc_checks where id=cid and status='Reviewed' and rev=c.reviewed_rev)
   and not exists(select from private.doc_service where copy_id=cid) and not exists(select from private.doc_releases where copy_id=cid);
 if action='prepare' and manager and me=b.owner_id and current_copy and r.id is null then
  if intent is null or intent not in ('receipt','agreement') or jsonb_typeof(args->'counters') is distinct from 'array'
    or jsonb_array_length(args->'counters')>2 or (intent='agreement' and jsonb_array_length(args->'counters')=0)
    or c.reviewed_rev is distinct from (args->>'rev')::bigint then raise exception 'Check the mode, review and countersigners.';end if;
  insert into private.doc_sign_requests(copy_id,mode,roster_rev,fingerprint)
   values(cid,intent,c.reviewed_rev,encode(sha256(coalesce(c.pdf,convert_to(c.body,'UTF8'))),'hex')) returning * into r;
  for signer_id in select unnest(array[c.person]||array(select value::uuid from jsonb_array_elements_text(args->'counters'))) loop
   idx:=idx+1;
   if idx>1 and not exists(select from private.doc_staff where id=signer_id) then raise insufficient_privilege;end if;
   insert into private.doc_sign_steps(request,position,person,identity_id,signer,statement)
    select r.id,idx,h.id,h.auth_user_id,trim(h.full_name),
    case when idx>1 and intent='receipt' then 'I countersign this record of receipt only.'
         when idx>1 then 'I am authorized to countersign this agreement for the named employer and accept its terms on its behalf.'
         when intent='receipt' then 'I confirm receipt only. This does not mean agreement, resignation, waiver, quitclaim or confirmation of payment.'
         else 'I have reviewed this agreement and voluntarily agree to its terms.' end
    from public.hris_users h where h.id=signer_id and private.signing_email(h.id,h.auth_user_id) is not null;
   if not found then raise exception 'Each signer needs a verified email matching their active HRIS account.';end if;
  end loop;
  return to_jsonb(r.id);
 end if;
 if r.id is null or rid is null then raise insufficient_privilege;end if;
 select * into s from private.doc_sign_steps where request=rid and signed is null order by position limit 1;
 member:=r.activated is not null and exists(select from private.doc_sign_steps t where t.request=rid and t.person=me
  and t.identity_id=auth.uid() and (t.position=1 or staff) and (t.signed is not null or t.position=s.position));
 if not manager and not member then raise insufficient_privilege;end if;
 can_act:=member and r.state='Signing' and s.person=me and s.identity_id=auth.uid() and current_copy;
 if action='read' then
  if can_act then update private.doc_sign_steps set viewed=coalesce(viewed,stamp) where request=rid and person=me;end if;
  return jsonb_build_object('id',rid,'mode',r.mode,'state',r.state,'employer',c.employer_name,'title',b.title,
   'person',c.employee_name,'pdf',encode(c.pdf,'base64'),'body',c.body,'fingerprint',r.fingerprint,'valid',current_copy,
   'canAnswer',manager and r.state='Question' and me<>s.person and current_copy,
   'signedByMe',exists(select from private.doc_sign_steps where request=rid and person=me and signed is not null),
   'owner',manager and me=b.owner_id,'reviewer',manager and me=b.reviewer,'canAct',can_act,'signer',s.signer,'statement',s.statement,
   'allowed',manager and me=b.owner_id and current_copy and r.state='Reviewed' and exists(select from private.doc_sign_permits where request=rid and expires>stamp and used is null),
   'steps',(select jsonb_agg(jsonb_build_object('name',signer,'position',position,'signed',signed,'statement',statement) order by position) from private.doc_sign_steps where request=rid),
   'notes',(select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'message',body,'at',recorded) order by seq),'[]') from private.doc_sign_notes where request=rid));
 elsif action='packet' and r.state='Complete' then
  if r.final_pdf is not null then return jsonb_build_object('final',encode(r.final_pdf,'base64'));end if;
  return jsonb_build_object('id',rid,'employer',c.employer_name,'title',b.title,'mode',r.mode,'fingerprint',r.fingerprint,
   'body',c.body,'pdf',encode(c.pdf,'base64'),'steps',(select jsonb_agg(jsonb_build_object('name',typed,'position',position,
   'statement',statement,'signed',signed,'ink',ink) order by position) from private.doc_sign_steps where request=rid));
 elsif action='cancel' and manager and me=b.owner_id and r.activated is null then
  update private.doc_sign_requests set state='Cancelled' where id=rid;return 'true';
 end if;
 if not current_copy then raise exception 'This review is no longer current. Contact HR.';end if;
 if action='review' and manager and me=b.reviewer and r.state='Draft' and args->>'checked'='yes' then
  update private.doc_sign_requests set state='Reviewed',approved=stamp where id=rid;return 'true';
 elsif action='activate' and manager and me=b.owner_id and r.state='Reviewed' and args->>'confirm'='ISSUE ONE' then
  if exists(select from private.doc_sign_steps t where t.request=rid and (private.signing_email(t.person,t.identity_id) is null or
    t.position>1 and not exists(select from private.doc_staff d where d.id=t.person))) then raise insufficient_privilege;end if;
  update private.doc_sign_permits set used=stamp where request=rid and used is null and expires>clock_timestamp();
  if not found then raise exception 'Employee access is locked.';end if;
  update private.doc_sign_requests set state='Signing',activated=stamp where id=rid;return 'true';
 elsif action='answer' and manager and r.state='Question' and me<>s.person and nullif(msg,'') is not null then
  insert into private.doc_sign_notes(request,actor,kind,body) values(rid,me,action,msg);
  update private.doc_sign_requests set state='Signing' where id=rid;return 'true';
 end if;
 if not can_act or s.viewed is null then raise insufficient_privilege;end if;
 if action in ('question','decline') and nullif(msg,'') is not null then
  insert into private.doc_sign_notes(request,actor,kind,body) values(rid,me,action,msg);
  update private.doc_sign_requests set state=case when action='question' then 'Question' else 'Declined' end where id=rid;
  update private.doc_sign_codes set remaining=0,digest=null where person=me and request=rid;
  return 'true';
 elsif action='challenge' and private.signing_email(me,auth.uid()) is not null then
  return to_jsonb(me);
 elsif action='sign' and args->>'statement'=s.statement and args->>'consent'='yes'
  and trim(args->>'typed')=s.signer and args->>'fingerprint'=r.fingerprint then
  if mark is not null then
   if jsonb_typeof(mark)<>'array' or jsonb_array_length(mark) not between 1 and 60 then raise insufficient_privilege;end if;
   for line in select value from jsonb_array_elements(mark) loop
    if jsonb_typeof(line)<>'array' or jsonb_array_length(line)<2 then raise insufficient_privilege;end if;
    total:=total+jsonb_array_length(line);if total>2500 then raise insufficient_privilege;end if;
    for point in select value from jsonb_array_elements(line) loop
     if point::text !~ '^\[[0-9]{1,3}, [0-9]{1,3}\]$' or (point->>0)::int>480 or (point->>1)::int>140 then raise insufficient_privilege;end if;
    end loop;
   end loop;
  end if;
  select * into pin from private.doc_sign_codes where person=me and request=rid and issued>clock_timestamp()-interval '10 minutes'
    and remaining>0 and address=private.signing_email(me,auth.uid()) for update;
  if not found then return 'false';end if;
  if pin.digest is null or pin.digest is distinct from sha256(convert_to(pin.salt::text||(args->>'code'),'UTF8')) then
   update private.doc_sign_codes set remaining=remaining-1 where person=me;return 'false';
  end if;
  update private.doc_sign_codes set digest=null,remaining=0 where person=me;
  update private.doc_sign_steps set signed=clock_timestamp(),typed=s.signer,ink=mark where request=rid and person=me;
  if not exists(select from private.doc_sign_steps where request=rid and signed is null) then
   update private.doc_sign_requests set state='Complete',completed=clock_timestamp() where id=rid;
  end if;
  return 'true';
 end if;
 raise insufficient_privilege;
end $$;
revoke all on function public.doc_signing(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.doc_signing(text,jsonb) to authenticated;

-- Server-only challenge issuance. The caller cannot supply the address, choose the code or obtain its hash.
create function public.doc_issue_code(p_request uuid,p_person uuid,p_code text) returns text
language plpgsql security definer set search_path='' as $$
declare dest text; nonce uuid:=gen_random_uuid(); stamp timestamptz:=clock_timestamp();
begin
 if p_code is null or p_code !~ '^[0-9]{6}$' then raise insufficient_privilege;end if;
 select private.signing_email(t.person,t.identity_id) into dest from private.doc_sign_requests r
 join private.doc_sign_steps t on t.request=r.id join private.doc_checks c on c.id=r.copy_id
 join private.doc_batches b on b.id=c.batch
 where r.id=p_request and r.state='Signing' and not b.archived and c.status='Reviewed' and r.roster_rev=c.rev
 and t.person=p_person and t.signed is null and t.viewed is not null
 and (t.position=1 or exists(select from private.doc_staff where id=t.person))
 and not exists(select from private.doc_sign_steps u where u.request=r.id and u.position<t.position and u.signed is null)
 for update of r;
 if dest is null then raise insufficient_privilege;end if;
 insert into private.doc_sign_codes as prev values(p_person,p_request,nonce,sha256(convert_to(nonce::text||p_code,'UTF8')),dest,stamp,5,stamp,1)
 on conflict(person) do update set request=p_request,salt=nonce,digest=excluded.digest,address=dest,issued=stamp,remaining=5,
 window_start=case when prev.window_start<=stamp-interval '1 hour' then stamp else prev.window_start end,
 sends=case when prev.window_start<=stamp-interval '1 hour' then 1 else prev.sends+1 end
 where prev.issued<=stamp-interval '90 seconds' and (prev.sends<5 or prev.window_start<=stamp-interval '1 hour');
 if not found then raise exception 'Please wait before requesting another code.';end if;
 return dest;
end $$;
create function public.doc_save_final(p_request uuid,p_pdf text) returns boolean
language plpgsql security definer set search_path='' as $$
declare raw bytea:=decode(p_pdf,'base64');
begin
 if raw is null or octet_length(raw) not between 100 and 12582912 or substring(raw from 1 for 5)<>convert_to('%PDF-','UTF8') then raise insufficient_privilege;end if;
 update private.doc_sign_requests set final_pdf=raw where id=p_request and state='Complete' and final_pdf is null;
 return exists(select from private.doc_sign_requests where id=p_request and state='Complete' and final_pdf is not null);
end $$;
revoke all on function public.doc_issue_code(uuid,uuid,text),public.doc_save_final(uuid,text) from public,anon,authenticated;
grant execute on function public.doc_issue_code(uuid,uuid,text),public.doc_save_final(uuid,text) to service_role;
