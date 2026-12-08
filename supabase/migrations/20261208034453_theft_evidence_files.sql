-- File bytes live in private storage. Only the server can upload, using an existing claim.
create table theft.files (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references theft.reports(id),
  fingerprint text not null,
  mime text not null,
  bytes integer not null check (bytes between 1 and 500000000),
  hashes text[] not null,
  state text not null default 'pending' check (state in ('pending','ready','discarded')),
  created_at timestamptz not null default now(),
  touched timestamptz not null default now()
);
alter table theft.files enable row level security;
create unique index theft_file_retry on theft.files(report_id,fingerprint) where state <> 'discarded';
revoke all on theft.files from public,anon,authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('theft-evidence','theft-evidence',false,3000000,array['application/octet-stream']);
-- Existing permissive storage policies in other modules must never expose these files.
create policy theft_evidence_server_only on storage.objects as restrictive for all to anon,authenticated
using(bucket_id <> 'theft-evidence') with check(bucket_id <> 'theft-evidence');

create function public.theft_file_access(p_digest text,p_action text,p_id uuid default null,
  p_mime text default null,p_bytes integer default null,p_hashes text[] default null,p_part integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r theft.reports; f theft.files; fp text; missing integer[]; total bigint;
begin
  select * into r from theft.reports where claim_digest=p_digest for update;
  if r.id is null then raise exception 'Claim unavailable' using errcode='P0404'; end if;
  if p_action='list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',id,'mime',mime,'bytes',bytes,'state',state) order by touched,id)
      from theft.files where report_id=r.id and state<>'discarded'),'[]');
  end if;
  if p_action='reserve' then
    if p_bytes is null or p_bytes not between 1 and 500000000 or p_mime is null or
       p_mime not in ('image/jpeg','video/mp4','video/quicktime','video/webm','application/pdf') or
       cardinality(p_hashes) is distinct from ((p_bytes-1)/3000000+1) or
       exists(select 1 from unnest(p_hashes) h where h is null or h !~ '^[a-f0-9]{64}$') then
      raise exception 'Invalid attachment' using errcode='22023'; end if;
    fp:=encode(sha256(convert_to(concat_ws('|',p_mime,p_bytes,array_to_string(p_hashes,',')),'UTF8')),'hex');
    select * into f from theft.files where report_id=r.id and fingerprint=fp and state<>'discarded';
    if f.id is null then
      if r.review_state='confirmed' then raise exception 'Claim closed' using errcode='P0409'; end if;
      if (select count(*) from theft.files where report_id=r.id and created_at>now()-interval '10 minutes')>=200
        then raise exception 'Too many new files' using errcode='P0429'; end if;
      select coalesce(sum(bytes),0) into total from theft.files where report_id=r.id and state<>'discarded';
      if total+p_bytes>500000000 then raise exception '500 MB total exceeded' using errcode='P0413'; end if;
      insert into theft.files(report_id,fingerprint,mime,bytes,hashes) values(r.id,fp,p_mime,p_bytes,p_hashes) returning * into f;
    end if;
  else
    select * into f from theft.files where id=p_id and report_id=r.id and state<>'discarded';
    if f.id is null then raise exception 'File unavailable' using errcode='P0404'; end if;
  end if;
  if p_action='discard' and f.state='pending' then
    update theft.files set state='discarded',touched=now() where id=f.id; return '{}';
  end if;
  if p_action not in ('reserve','part','finish') then raise exception 'Invalid action' using errcode='22023'; end if;
  if f.state='ready' then return jsonb_build_object('id',f.id,'ready',true,'missing','[]'::jsonb); end if;
  if p_action='part' then
    if p_part is null or p_part<0 or p_part>=cardinality(f.hashes) then raise exception 'Invalid part' using errcode='22023'; end if;
    update theft.files set touched=now() where id=f.id;
    return jsonb_build_object('hash',f.hashes[p_part+1],'size',least(3000000,f.bytes-3000000*p_part),'mime',f.mime);
  end if;
  select array(select n from generate_series(0,cardinality(f.hashes)-1) n
    where not exists(select 1 from storage.objects o where o.bucket_id='theft-evidence'
      and o.name=f.id::text||'/'||n and (o.metadata->>'size')::bigint=least(3000000,f.bytes-3000000*n)) order by n) into missing;
  if p_action='finish' then
    if cardinality(missing)>0 then raise exception 'Upload incomplete' using errcode='P0422'; end if;
    update theft.files set state='ready',touched=now() where id=f.id;
    update theft.reports set revision=revision+1,last_activity_at=now(),
      review_state=case when review_state in ('needs_info','unconfirmed') then 'under_review' else review_state end where id=r.id;
  else update theft.files set touched=now() where id=f.id; end if;
  return jsonb_build_object('id',f.id,'ready',p_action='finish','missing',to_jsonb(missing));
end $$;
revoke all on function public.theft_file_access(text,text,uuid,text,integer,text[],integer) from public,anon,authenticated;
grant execute on function public.theft_file_access(text,text,uuid,text,integer,text[],integer) to service_role;

create function public.theft_board_files(p_report uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from theft.reports where id=p_report and theft.is_bod(operations_private.actor(),unit_id))
    then raise exception 'Report unavailable' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',id,'mime',mime,'bytes',bytes) order by touched,id)
    from theft.files where report_id=p_report and state='ready'),'[]');
end $$;
revoke all on function public.theft_board_files(uuid) from public,anon;
grant execute on function public.theft_board_files(uuid) to authenticated;

create function public.theft_file_cleanup(p_done uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_done is not null then delete from theft.files where id=p_done and state='discarded' and touched<now()-interval '1 hour';return '{}';end if;
  update theft.files set state='discarded',touched=now() where state='pending' and touched<now()-interval '7 days';
  return coalesce((select jsonb_agg(to_jsonb(f)) from (select id,cardinality(hashes) as parts from theft.files
    where state='discarded' and touched<now()-interval '1 hour' order by touched limit 10) f),'[]');
end $$;
revoke all on function public.theft_file_cleanup(uuid) from public,anon,authenticated;
grant execute on function public.theft_file_cleanup(uuid) to service_role;
