-- A routing preference confers no signing rights. No production identities in source.
create table private.contract_presidents(
 entity uuid primary key references private.employer_entities(id),
 person uuid not null references public.hris_users(id),
 evidence text not null check(length(trim(evidence))>=8),
 recorded timestamptz not null default clock_timestamp()
);
alter table private.contract_presidents enable row level security;
revoke all on private.contract_presidents from public,anon,authenticated,service_role;

create function public.contract_choices(p_copy uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare t private.contract_terms; me uuid:=public.current_hris_user_id();
 today date:=(now() at time zone 'Asia/Manila')::date;
begin
 select v.* into t from private.contract_terms v
 join private.doc_copies c on c.id=v.copy_id
 join private.doc_batches b on b.id=c.batch and b.entity=v.entity
 join private.doc_staff s on s.id=b.owner_id and s.auth_user_id=auth.uid()
 join private.doc_checks k on k.id=c.id and k.status='Reviewed'
 where c.id=p_copy and not b.archived and b.owner_id=me;
 if not found then raise insufficient_privilege; end if;
 return (with candidates as (
 select h.id,h.full_name as name,p.person is not null as preferred,
   (s.id is not null and h.id<>t.person and private.signing_email(h.id,h.auth_user_id) is not null
    and exists(select from private.employer_authorities a where a.person=h.id and a.entity=t.entity
     and today between a.starts and a.ends
     and lower(trim(a.mandate)) in ('employment contracts and addenda',replace(t.category,'_',' '))
     and not exists(select from private.employer_revocations r where r.authority=a.id))) as eligible
 from public.hris_users h left join private.contract_presidents p on p.person=h.id and p.entity=t.entity
 left join private.doc_staff s on s.id=h.id where s.id is not null or p.person is not null
 ) select coalesce(jsonb_agg(to_jsonb(x) order by preferred desc,name),'[]'::jsonb)
 from candidates x where preferred or eligible);
end $$;
revoke all on function public.contract_choices(uuid) from public,anon,service_role;
grant execute on function public.contract_choices(uuid) to authenticated;
