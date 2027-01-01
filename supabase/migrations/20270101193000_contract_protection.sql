-- Prospective only. No legacy data changes or delivery permissions.
create table private.contract_batches(batch uuid primary key references private.doc_batches);
create table private.contract_terms(
 copy_id uuid primary key references private.doc_copies,
 person uuid not null, entity uuid not null, category text not null,
 position text not null, basic numeric(14,2) not null check(basic>0),
 basis text not null check(basis in ('monthly','daily','hourly')),
 effective date not null check(isfinite(effective)), annexes text not null,
 fingerprint text not null, reviewer uuid not null, recorded timestamptz not null default clock_timestamp()
);
create index contract_versions on private.contract_terms(person,entity,recorded);
create table private.contract_mandates(
 request uuid not null references private.doc_sign_requests, person uuid not null,
 authority uuid not null references private.employer_authorities, primary key(request,person)
);
create function private.contract_fixed() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Protected contract history is append-only'; end $$;
revoke all on function private.contract_fixed() from public,anon,authenticated,service_role;
do $$ declare n text; begin
 foreach n in array array['contract_batches','contract_terms','contract_mandates'] loop
 execute format('alter table private.%I enable row level security',n);
 execute format('revoke all on private.%I from public,anon,authenticated,service_role',n);
 execute format('create trigger contract_fixed before update or delete on private.%I for each row execute function private.contract_fixed()',n);
 end loop;
end $$;

create function private.mark_contract() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then
  if new.document_type in ('employment_contract','renewal','salary_addendum','promotion_addendum') then
   insert into private.contract_batches values(new.id);
  end if;
 elsif (new.document_type,new.entity,new.owner_id,new.reviewer,new.id) is distinct from
       (old.document_type,old.entity,old.owner_id,old.reviewer,old.id) then
  raise exception 'Create a new batch to change the employer, type or reviewers';
 end if;
 return new;
end $$;
create trigger contract_category after insert or update on private.doc_batches for each row execute function private.mark_contract();

-- Keep the original authorization checks and preview-token transaction.
alter function public.document_center(text,jsonb) rename to document_center_before_contracts;
alter function public.document_center_before_contracts(text,jsonb) set schema private;
revoke all on function private.document_center_before_contracts(text,jsonb) from public,anon,authenticated,service_role;
create function public.document_center(action text,args jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; c private.doc_copies; b private.doc_batches; t jsonb:=args->'terms'; saved jsonb;
begin
 result:=private.document_center_before_contracts(action,args);
 if action='detail' then
  return result||jsonb_build_object('protectedContract',exists(select from private.contract_batches where batch=(args->>'batch')::uuid));
 end if;
 if action not in ('preview','review') then return result; end if;
 select * into strict c from private.doc_copies where id=(args->>'copy')::uuid;
 if not exists(select from private.contract_batches where batch=c.batch) then return result; end if;
 select * into strict b from private.doc_batches where id=c.batch;
 if action='preview' then
  select jsonb_build_object('position',position,'basic',basic::text,'basis',basis,'effective',effective,
   'annexes',annexes,'fingerprint',fingerprint,'recorded',recorded) into saved
   from private.contract_terms where copy_id=c.id;
  return result||jsonb_build_object('protectedContract',true,'snapshot',saved,
    'versions',(select coalesce(jsonb_agg(jsonb_build_object('type',v.category,'date',v.effective,
      'signed',r.completed,'hash',v.fingerprint) order by r.completed desc),'[]')
     from private.contract_terms v join private.doc_sign_requests r on r.copy_id=v.copy_id
     join private.doc_copies x on x.id=v.copy_id join private.doc_batches y on y.id=x.batch
     where v.person=c.person and v.entity=b.entity and r.state='Complete'
       and public.current_hris_user_id() in (y.owner_id,y.reviewer)));
 end if;
 if t->'verified' is distinct from 'true'::jsonb or
   coalesce(length(trim(t->>'position')),0) not between 2 and 160 or
   coalesce(t->>'basic','') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$' or
   (t->>'basic')::numeric<=0 or coalesce(t->>'basis','') not in ('monthly','daily','hourly') or
   coalesce(t->>'effective','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or
   coalesce(length(trim(t->>'annexes')),0) not between 2 and 600 then
  raise exception 'Check position, PHP basic pay, pay period, effective date and included annexes.';
 end if;
 if exists(select from private.contract_terms where copy_id=c.id) then
  raise exception 'Previously locked. Retire the draft and prepare a new copy.';
 end if;
 insert into private.contract_terms(copy_id,person,entity,category,position,basic,basis,effective,annexes,fingerprint,reviewer)
 values(c.id,c.person,b.entity,b.document_type,trim(t->>'position'),(t->>'basic')::numeric,t->>'basis',
 (t->>'effective')::date,trim(t->>'annexes'),encode(sha256(coalesce(c.pdf,convert_to(c.body,'UTF8'))),'hex'),c.reviewed_by);
 return result;
end $$;
revoke all on function public.document_center(text,jsonb) from public,anon,service_role;
grant execute on function public.document_center(text,jsonb) to authenticated;

create function private.contract_copy_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from private.contract_batches where batch=old.batch) then
  if tg_op='DELETE' or (new.id,new.batch,new.person,new.employee_no,new.employee_name,new.employer_name,
      new.roster_rev,new.pdf,new.body,new.template,new.created) is distinct from
      (old.id,old.batch,old.person,old.employee_no,old.employee_name,old.employer_name,
      old.roster_rev,old.pdf,old.body,old.template,old.created)
     or (old.reviewed_at is not null and (old.reviewed_at,old.reviewed_by,old.reviewed_rev)
       is distinct from (new.reviewed_at,new.reviewed_by,new.reviewed_rev))
     or exists(select from private.doc_sign_requests where copy_id=old.id and state='Complete') then
   raise exception 'Protected copy. Create a new version instead.';
  end if;
 end if;
 if tg_op='DELETE' then return old; end if; return new;
end $$;
create trigger contract_copy_guard before update or delete on private.doc_copies for each row execute function private.contract_copy_guard();

create function private.contract_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare cid uuid; rid uuid; t private.contract_terms; aid uuid; day_ph date:=(clock_timestamp() at time zone 'Asia/Manila')::date;
begin
 if tg_table_name='doc_sign_steps' then
  rid:=case when tg_op='INSERT' then new.request else old.request end;
  select copy_id into cid from private.doc_sign_requests where id=rid;
 else
  cid:=case when tg_op='INSERT' then new.copy_id else old.copy_id end;
 end if;
 if not exists(select from private.doc_copies c join private.contract_batches b on b.batch=c.batch where c.id=cid) then
  if tg_op='DELETE' then return old; end if; return new;
 end if;
 if tg_op='DELETE' then raise exception 'Contract history is protected'; end if;
 if tg_table_name='doc_service' then raise exception 'Use controlled electronic signing for protected contracts'; end if;
 select * into strict t from private.contract_terms where copy_id=cid;
 if tg_table_name='doc_sign_requests' then
  rid:=new.id;
  if new.fingerprint is distinct from t.fingerprint or new.mode<>'agreement' or not new.otp_required then
   raise exception 'Contract fingerprint or policy mismatch'; end if;
  if tg_op='UPDATE' then
   if (old.id,old.copy_id,old.created,old.roster_rev) is distinct from (new.id,new.copy_id,new.created,new.roster_rev)
     or (old.activated is not null and new.activated is distinct from old.activated)
     or (old.approved is not null and new.approved is distinct from old.approved) then raise exception 'Locked request'; end if;
   if old.state='Complete' then
    if old.final_pdf is not null or new.final_pdf is null or (to_jsonb(old)-'final_pdf') is distinct from (to_jsonb(new)-'final_pdf') then
     raise exception 'Signed contract is locked'; end if;
    return new;
   end if;
   if new.state in ('Cancelled','Question','Declined') then return new; end if;
   if new.state='Complete' then
    if exists(select from private.doc_sign_steps where request=rid and signed is null) then raise exception 'Incomplete signatures'; end if;
    new.completed:=clock_timestamp();
   end if;
  end if;
 elsif tg_op='INSERT' then
  if new.signed is not null then raise exception 'Pre-signed step'; end if;
  if new.position>1 then
   select a.id into aid from private.employer_authorities a
    where a.entity=t.entity and a.person=new.person and day_ph between a.starts and a.ends
     and lower(trim(a.mandate)) in ('employment contracts and addenda',replace(t.category,'_',' '))
     and not exists(select from private.employer_revocations v where v.authority=a.id)
    order by a.ends desc,a.id limit 1;
   if aid is null then raise exception 'No current signing mandate for this employer and contract type.'; end if;
   insert into private.contract_mandates values(rid,new.person,aid);
  end if;
 else
  if old.signed is not null or (old.request,old.position,old.person,old.identity_id,old.signer,old.statement)
    is distinct from (new.request,new.position,new.person,new.identity_id,new.signer,new.statement) then
   raise exception 'Signed step or identity is locked'; end if;
  if new.signed is null then return new; end if;
  new.signed:=clock_timestamp();
 end if;
 if not exists(select from private.doc_checks where id=cid and status='Reviewed' and state='Confirmed') then
  raise exception 'Refresh employer confirmation'; end if;
 if exists(select from private.contract_mandates m join private.employer_authorities a on a.id=m.authority
   where m.request=rid and (day_ph not between a.starts and a.ends or a.entity<>t.entity or a.person<>m.person
   or not exists(select from private.doc_staff where id=m.person)
   or exists(select from private.employer_revocations v where v.authority=m.authority))) then
  raise exception 'Signing authority expired or revoked. Stop and review.'; end if;
 if tg_table_name='doc_sign_requests' and tg_op='UPDATE' then
  if not exists(select from private.contract_mandates where request=rid) then raise exception 'Employer signature required'; end if;
 end if;
 return new;
end $$;
create trigger contract_request before insert or update or delete on private.doc_sign_requests for each row execute function private.contract_guard();
create trigger contract_step before insert or update or delete on private.doc_sign_steps for each row execute function private.contract_guard();
create trigger contract_service before insert on private.doc_service for each row execute function private.contract_guard();
revoke all on function private.contract_guard(),private.mark_contract(),private.contract_copy_guard() from public,anon,authenticated,service_role;
