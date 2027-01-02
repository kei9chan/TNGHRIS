-- A deployment without a provisioned owner denies access to everyone.
create table private.assignment_owner(
 singleton boolean primary key default true check(singleton),
 person uuid not null, identity_id uuid not null
);
create table private.assignment_baseline(
 person uuid primary key, priority boolean not null, support boolean not null,
 exception boolean not null, signals text[] not null, evidence text
);
create table private.assignment_notes(
 revision bigint generated always as identity primary key, person uuid not null,
 actor uuid not null, reviewed_at timestamptz not null default clock_timestamp(),
 draft jsonb not null, source text not null
);
create index assignment_latest on private.assignment_notes(person,revision desc);
alter table private.assignment_owner enable row level security;
alter table private.assignment_baseline enable row level security;
alter table private.assignment_notes enable row level security;
revoke all on private.assignment_owner,private.assignment_baseline,private.assignment_notes from public,anon,authenticated,service_role;

create function public.assignment_review(operation text default 'access', payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor_id uuid; today date:=(now() at time zone 'Asia/Manila')::date;
 roster jsonb; item jsonb; person_id uuid; draft jsonb; rev bigint; companies jsonb;
begin
 select a.person into actor_id from private.assignment_owner a
 join private.doc_staff s on s.id=a.person and s.auth_user_id=a.identity_id
 where a.identity_id=auth.uid() and a.person=public.current_hris_user_id();
 if operation='access' then return to_jsonb(actor_id is not null);end if;
 if actor_id is null then raise insufficient_privilege;end if;
 if operation='save' then
  person_id:=(payload->>'id')::uuid;
  perform pg_advisory_xact_lock(hashtextextended(person_id::text,571));
 elsif operation is distinct from 'list' then raise invalid_parameter_value;end if;
 select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'officers',
   array(select h.full_name||' / '||a.mandate from private.employer_authorities a
   join public.hris_users h on h.id=a.person and h.status='Active'
   where a.entity=e.id and today between a.starts and a.ends
   and not exists(select from private.employer_revocations x where x.authority=a.id) order by 1)) order by e.name)
 into companies from private.employer_entities e;

 with people as materialized (
 select r.id,r.name,r.unit,r.department,h.position,r.state,r.rev,
 r.employer confirmed,r.mapped mapped,coalesce(r.employer,r.mapped) home,
 m.name manager,m.unit manager_unit,m.mapped manager_entity,
 coalesce(b.support,false) support,coalesce(b.priority,false) priority,b.exception original,b.signals,b.evidence,
 (select a.classification from employee_lifecycle.assignments a where a.employee=r.id and a.effective<=today order by a.effective desc limit 1) classification
 from private.employer_roster r join public.hris_users h on h.id=r.id
 left join private.employer_roster m on m.id::text=h.reports_to::text
 left join private.assignment_baseline b on b.person=r.id
 where r.status='Active' and (person_id is null or r.id=person_id)
 ), facts as (
 select p.*,
 array(select distinct e.name from public.payroll_pay_packages k
  join public.payroll_access_scopes s on s.id=k.scope_id join private.employer_units u on u.unit_id=s.business_unit_id
  join private.employer_entities e on e.id=u.entity where k.employee_id=p.id and k.status='approved'
  and k.approval_state='approved' and k.effective_from<=today order by 1) payroll,
 exists(select from public.payroll_pay_packages k where k.employee_id=p.id and k.status='rejected') rejected,
 array(select distinct c.name from public.org_chart_assignments o join public.business_units c on c.id=o.business_unit_id
  where o.user_id=p.id and o.is_approved and o.effective_from<=today and (o.effective_until is null or o.effective_until>=today) order by 1) units,
 array(select distinct z.edge||' / '||coalesce(e.name,'unmapped unit') from (
   select 'Org assignment' edge,o.business_unit_id bu from public.org_chart_assignments o where o.user_id=p.id and o.is_approved and o.effective_from<=today and (o.effective_until is null or o.effective_until>=today)
   union all select 'Org supervisor',h.business_unit_id from public.org_chart_assignments o join public.hris_users h on h.id=o.reports_to_user_id where o.user_id=p.id and o.is_approved and o.effective_from<=today and (o.effective_until is null or o.effective_until>=today)
   union all select 'Shift',s.business_unit_id from public.shift_assignments s where s.employee_id=p.id and s.date between today-89 and today
   union all select 'NTE issuer',h.business_unit_id from public.ntes n join public.hris_users h on h.id=n.issued_by_user_id where n.recipient_employee_id=p.id and n.created_at>=today-365
   union all select 'Profile supervisor',h.business_unit_id from public.hris_users h join public.hris_users w on h.id::text=w.reports_to::text where w.id=p.id
   union all select 'Direct report',h.business_unit_id from public.hris_users h where h.reports_to::text=p.id::text and h.status='Active'
  ) z left join private.employer_units u on u.unit_id=z.bu left join private.employer_entities e on e.id=u.entity
  where p.home is not null and u.entity is distinct from p.home order by 1) links,
 (select count(*) from public.shift_assignments s where s.employee_id=p.id and s.date between today-89 and today) shifts
 from people p
 )
 select coalesce(jsonb_agg(to_jsonb(f)||jsonb_build_object('source',md5(to_jsonb(f)::text),
  'revision',coalesce(n.revision,0),'draft',n.draft,'stale',n.source is distinct from md5(to_jsonb(f)::text) and n.revision is not null)
  order by f.priority desc,f.original desc nulls last,f.support desc,f.name),'[]') into roster
 from facts f left join lateral(select * from private.assignment_notes x where x.person=f.id order by x.revision desc limit 1)n on true;
 if operation='list' then return jsonb_build_object('people',roster,'companies',companies,'today',today);end if;
 item:=roster->0;draft:=payload->'draft';
 if person_id is null or item is null or payload->>'source' is distinct from item->>'source'
  or payload->>'revision' is distinct from item->>'revision' then raise exception 'Refresh the review before saving.';end if;
 if jsonb_typeof(draft) is distinct from 'object' or length(draft::text)>6000
  or coalesce(draft->>'kind','') not in ('investigate','duties','move','support','project','transfer')
  or draft-array['kind','host','start','end','scope','evidence','control','fee']<>'{}'::jsonb
  or exists(select from jsonb_each(draft) x where jsonb_typeof(x.value)<>'string')
  or (nullif(draft->>'host','') is not null and not exists(select from private.employer_entities where id::text=draft->>'host'))
  or (nullif(draft->>'start','')::date > nullif(draft->>'end','')::date) then
  raise exception 'Check the review fields and dates.';end if;
 insert into private.assignment_notes(person,actor,draft,source) values(person_id,actor_id,draft,item->>'source') returning revision into rev;
 return to_jsonb(rev);
end $$;
revoke all on function public.assignment_review(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.assignment_review(text,jsonb) to authenticated;
