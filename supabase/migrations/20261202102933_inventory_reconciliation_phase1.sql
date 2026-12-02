-- Inventory reconciliation phase 1. Manual Finance validation and Regine's
-- charge approval only: never creates debts, deductions, recoveries or payroll.
create schema inventory_recon;
revoke all on schema inventory_recon from public, anon, authenticated;

create table inventory_recon.routing (
 unit uuid primary key references public.business_units(id),
 finance_id uuid references public.hris_users(id), bod_id uuid references public.hris_users(id)
);
create table inventory_recon.upload_grants (
 unit uuid references public.business_units(id), user_id uuid references public.hris_users(id),
 granted_by uuid not null references public.hris_users(id), created_at timestamptz not null default now(),
 primary key(unit,user_id)
);
create table inventory_recon.reports (
 id uuid primary key, unit uuid not null references public.business_units(id),
 reference text not null unique, location text not null, entity text not null,
 period_start date not null, period_end date not null, count_date date not null, due_date date not null,
 owner_id uuid not null references public.hris_users(id), created_by uuid not null references public.hris_users(id),
 prepared_by uuid references public.hris_users(id), submitted_by uuid references public.hris_users(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 version integer not null default 1, submission integer not null default 0,
 status text not null default 'Draft' check(status in ('Draft','Submitted','Operations reviewed','Finance verified','Returned')),
 charge_status text not null default 'Not proposed' check(charge_status in ('Not proposed','Proposed','Awaiting Regine','Approved','Rejected')),
 items jsonb not null default '[]', charges jsonb not null default '[]', explanation text not null default '',
 reported numeric(16,2) not null default 0, corrections numeric(16,2) not null default 0,
 confirmed numeric(16,2) not null default 0, overages numeric(16,2) not null default 0,
 proposed numeric(16,2) not null default 0, company_absorbed numeric(16,2) not null default 0,
 finance_id uuid references public.hris_users(id), finance_at timestamptz, finance_reference text,
 bod_id uuid references public.hris_users(id), bod_at timestamptz, returned_reason text,
 check(period_end>=period_start), check(count_date>=period_start),
 check(reported>=0 and corrections>=0 and confirmed=reported-corrections and overages>=0),
 check(proposed>=0 and company_absorbed>=0 and proposed+company_absorbed<=confirmed)
);
create unique index inventory_recon_period_location on inventory_recon.reports(unit,lower(btrim(location)),period_start,period_end);
create index inventory_recon_reports_scope on inventory_recon.reports(unit,period_end desc);
create index inventory_recon_report_owner on inventory_recon.reports(owner_id);
create table inventory_recon.evidence (
 id uuid primary key default gen_random_uuid(), report_id uuid not null references inventory_recon.reports(id),
 revision integer not null, kind text not null check(kind in ('report','support')),
 name text not null, path text not null unique, sha256 text not null, mime text not null, bytes integer not null,
 state text not null default 'pending' check(state in ('pending','ready','cancelled')),
 uploaded_by uuid not null references public.hris_users(id), created_at timestamptz not null default now()
);
create unique index inventory_recon_evidence_hash on inventory_recon.evidence(report_id,revision,sha256) where state<>'cancelled';
create table inventory_recon.events (
 id bigint generated always as identity primary key, report_id uuid references inventory_recon.reports(id),
 actor uuid not null references public.hris_users(id), action text not null, reason text not null,
 request_id uuid not null unique, request_payload jsonb not null, result jsonb,
 snapshot jsonb, created_at timestamptz not null default now()
);
create index inventory_recon_events_report on inventory_recon.events(report_id,id);

-- Resolve known active identities without changing global HRIS roles.
insert into inventory_recon.routing(unit,finance_id,bod_id)
select b.id,
 (select h.id from public.hris_users h where h.employee_id='TNG-067' and lower(h.status)='active'
 and h.auth_user_id is not null and private.workflow_user_has_role(h.id,'Finance Staff')
 and (select count(*) from public.hris_users x where x.employee_id='TNG-067' and lower(x.status)='active'
 and x.auth_user_id is not null and private.workflow_user_has_role(x.id,'Finance Staff'))=1),
 (select h.id from public.hris_users h where lower(btrim(h.full_name))='regine que' and lower(h.status)='active'
 and h.auth_user_id is not null and private.workflow_user_has_role(h.id,'Board of Director')
 and (select count(*) from public.hris_users x where lower(btrim(x.full_name))='regine que' and lower(x.status)='active'
 and x.auth_user_id is not null and private.workflow_user_has_role(x.id,'Board of Director'))=1)
from public.business_units b;

create function inventory_recon.actor() returns uuid language plpgsql stable security definer set search_path='' as $$
declare a uuid:=public.current_hris_user_id(); begin
 if auth.uid() is null or not exists(select 1 from public.hris_users h where h.id=a and lower(h.status)='active' and h.auth_user_id=auth.uid())
 then raise exception 'Active HRIS sign-in required' using errcode='42501';end if;
 return a;
end $$;
create function inventory_recon.capability(u uuid,k text) returns boolean language plpgsql stable security definer set search_path='' as $$
declare a uuid:=inventory_recon.actor(); manager boolean; finance boolean; bod boolean; oversight boolean;begin
 manager:=operations_private.role_unit(a,u,array['Business Unit Manager','GeneralManager','Operations Director']);
 oversight:=operations_private.role_unit(a,u,array['Admin','Board of Director']);
 finance:=exists(select 1 from inventory_recon.routing where unit=u and finance_id=a) and private.workflow_user_has_role(a,'Finance Staff');
 bod:=exists(select 1 from inventory_recon.routing where unit=u and bod_id=a) and private.workflow_user_has_role(a,'Board of Director');
 return case k when 'finance' then finance when 'bod' then bod when 'manage' then oversight
 when 'review' then manager or oversight when 'view' then manager or oversight or finance or bod
 when 'upload' then manager or oversight or exists(select 1 from inventory_recon.upload_grants g where g.unit=u and g.user_id=a and operations_private.member(a,u))
 else false end;
end $$;
create function inventory_recon.read_report(p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from inventory_recon.reports r where r.id=p_id and
 (inventory_recon.capability(r.unit,'view') or (r.owner_id=inventory_recon.actor() and inventory_recon.capability(r.unit,'upload'))))
$$;
create function inventory_recon.edit_report(p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from inventory_recon.reports r where r.id=p_id and inventory_recon.capability(r.unit,'upload') and
 (r.owner_id=inventory_recon.actor() or inventory_recon.capability(r.unit,'review')))
$$;
create function inventory_recon.money(v text) returns numeric language plpgsql immutable set search_path='' as $$
begin
 if coalesce(v,'')!~'^[0-9]{1,12}(\.[0-9]{1,2})?$' then raise exception 'Enter non-negative amounts with at most two decimal places';end if;
 return v::numeric;
end $$;
create function inventory_recon.validate_lines(p_items jsonb,p_charges jsonb,u uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare x jsonb; out_items jsonb:='[]';out_charges jsonb:='[]';book numeric;counted numeric;cost numeric;
 shortage numeric;overage numeric;correction numeric;total numeric:=0;corrections numeric:=0;overages numeric:=0;proposed numeric:=0;amt numeric;
 codes text[]:='{}';allocations text[]:='{}';item_code text;allocation_key text;item_loss numeric;item_allocated numeric;begin
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>500 or jsonb_typeof(p_charges) is distinct from 'array' or jsonb_array_length(p_charges)>100
 then raise exception 'Use at most 500 inventory lines and 100 employee proposals';end if;
 for x in select value from jsonb_array_elements(p_items) loop
  if length(btrim(coalesce(x->>'code','')))=0 or length(btrim(coalesce(x->>'name','')))=0 or length(btrim(coalesce(x->>'uom','')))=0
   or length(btrim(x->>'code'))>100 or lower(btrim(x->>'code'))=any(codes) then raise exception 'Each item needs a unique code (up to 100 characters), name and unit';end if;
  if coalesce(x->>'book','')!~'^[0-9]{1,9}(\.[0-9]{1,3})?$' or coalesce(x->>'counted','')!~'^[0-9]{1,9}(\.[0-9]{1,3})?$'
   then raise exception 'Quantities must be non-negative with at most three decimals';end if;
  book:=(x->>'book')::numeric;counted:=(x->>'counted')::numeric;cost:=inventory_recon.money(x->>'cost');
  shortage:=round(greatest(book-counted,0)*cost,2);overage:=round(greatest(counted-book,0)*cost,2);correction:=inventory_recon.money(coalesce(nullif(x->>'correction',''),'0'));
  if correction>shortage or (correction>0 and length(btrim(coalesce(x->>'reason','')))<5) then raise exception 'Corrections need a reason and cannot exceed the item shortage';end if;
  codes:=array_append(codes,lower(btrim(x->>'code')));total:=total+shortage;corrections:=corrections+correction;overages:=overages+overage;
  out_items:=out_items||jsonb_build_array(jsonb_build_object('code',left(btrim(x->>'code'),100),'name',left(btrim(x->>'name'),200),'uom',left(btrim(x->>'uom'),30),
   'category',left(coalesce(x->>'category',''),100),'book',book::text,'counted',counted::text,'cost',cost::text,'correction',correction::text,'reason',left(coalesce(x->>'reason',''),2000),
   'shortage',shortage,'overage',overage,'confirmed',shortage-correction));
 end loop;
 for x in select value from jsonb_array_elements(p_charges) loop
  amt:=inventory_recon.money(x->>'amount');
  if amt<=0 or length(btrim(coalesce(x->>'basis','')))<10
   or not exists(select 1 from public.hris_users h where h.id=(x->>'employee_id')::uuid and lower(h.status)='active' and h.business_unit_id=u)
   then raise exception 'Each proposal needs an active unit employee, positive amount and responsibility basis';end if;
  if jsonb_typeof(x->'item_codes') is distinct from 'array' or jsonb_array_length(x->'item_codes')<>1
   or exists(select 1 from jsonb_array_elements_text(x->'item_codes') c where not lower(btrim(c))=any(codes))
   then raise exception 'Link each proposal to one affected item; add separate rows for other items';end if;
  item_code:=lower(btrim(x->'item_codes'->>0));allocation_key:=(x->>'employee_id')||':'||item_code;
  if allocation_key=any(allocations) then raise exception 'Use one proposal per employee and item';end if;
  select (i->>'confirmed')::numeric into item_loss from jsonb_array_elements(out_items) i where lower(i->>'code')=item_code;
  select coalesce(sum((c->>'amount')::numeric),0) into item_allocated from jsonb_array_elements(out_charges) c where lower(btrim(c->'item_codes'->>0))=item_code;
  if item_allocated+amt>item_loss then raise exception 'Proposed charges exceed the loss for item %',item_code;end if;
  allocations:=array_append(allocations,allocation_key);proposed:=proposed+amt;
  out_charges:=out_charges||jsonb_build_array(jsonb_build_object('employee_id',x->>'employee_id','employee_name',(select full_name from public.hris_users where id=(x->>'employee_id')::uuid),
   'amount',amt,'basis',left(btrim(x->>'basis'),3000),'item_codes',x->'item_codes'));
 end loop;
 if proposed>total-corrections then raise exception 'Proposed charges cannot exceed the confirmed loss';end if;
 return jsonb_build_object('items',out_items,'charges',out_charges,'reported',total,'corrections',corrections,'confirmed',total-corrections,'overages',overages,'proposed',proposed);
end $$;

create function inventory_recon.detail(p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r inventory_recon.reports;begin
 if not inventory_recon.read_report(p_id) then raise exception 'Report unavailable' using errcode='42501';end if;
 select * into strict r from inventory_recon.reports where id=p_id;
 return to_jsonb(r)||jsonb_build_object('can_edit',inventory_recon.edit_report(r.id),'can_review',inventory_recon.capability(r.unit,'review'),
 'can_finance',inventory_recon.capability(r.unit,'finance'),'can_bod',inventory_recon.capability(r.unit,'bod'),
 'evidence',coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at) from inventory_recon.evidence e where e.report_id=r.id and e.state='ready'),'[]'),
 'history',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'action',e.action,'reason',e.reason,'at',e.created_at,'actor',h.full_name,'snapshot',e.snapshot) order by e.id desc)
 from inventory_recon.events e join public.hris_users h on h.id=e.actor where e.report_id=r.id),'[]'));
end $$;
create function inventory_recon.access() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform inventory_recon.actor();
 return jsonb_build_object('units',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,
 'upload',inventory_recon.capability(b.id,'upload'),'review',inventory_recon.capability(b.id,'review'),'finance',inventory_recon.capability(b.id,'finance'),
 'bod',inventory_recon.capability(b.id,'bod'),'manage',inventory_recon.capability(b.id,'manage'),
 'finance_name',f.full_name,'bod_name',d.full_name,
 'routing_ready',f.id is not null and d.id is not null and lower(f.status)='active' and lower(d.status)='active' and private.workflow_user_has_role(f.id,'Finance Staff') and private.workflow_user_has_role(d.id,'Board of Director')) order by b.name)
 from public.business_units b left join inventory_recon.routing rt on rt.unit=b.id left join public.hris_users f on f.id=rt.finance_id left join public.hris_users d on d.id=rt.bod_id
 where inventory_recon.capability(b.id,'view') or inventory_recon.capability(b.id,'upload')),'[]'));
end $$;
create function inventory_recon.inbox() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;begin
 perform inventory_recon.actor();
 with pending as (
 select r.id,r.unit,r.location,r.period_start,r.period_end,r.status,r.charge_status,r.proposed,r.confirmed,r.updated_at,b.name as unit_name
 from inventory_recon.reports r join public.business_units b on b.id=r.unit
 where (r.status='Submitted' and inventory_recon.capability(r.unit,'review'))
 or (r.status='Operations reviewed' and inventory_recon.capability(r.unit,'finance') and inventory_recon.actor() not in(r.created_by,r.prepared_by,r.submitted_by))
 or (r.status='Finance verified' and r.charge_status='Awaiting Regine' and inventory_recon.capability(r.unit,'bod') and inventory_recon.actor() not in(r.created_by,r.prepared_by,r.submitted_by,r.finance_id)))
 select jsonb_build_object('reports',coalesce((select jsonb_agg(to_jsonb(q) order by q.updated_at) from (select * from pending order by updated_at limit 100) q),'[]'),'total',(select count(*) from pending)) into result;
 return result;
end $$;
create function inventory_recon.workspace(p_unit uuid,p_from date,p_to date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a uuid:=inventory_recon.actor();begin
 if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then raise exception 'Choose a report period of up to one year';end if;
 return jsonb_build_object('actor',a,'units',inventory_recon.access()->'units',
 'reports',coalesce((select jsonb_agg(to_jsonb(r)-'items'-'charges' order by r.updated_at desc) from
 (select r.* from inventory_recon.reports r where (p_unit is null or r.unit=p_unit) and r.period_end>=p_from and r.period_start<=p_to and inventory_recon.read_report(r.id) order by r.updated_at desc limit 200) r),'[]'),
 'matching_count',(select count(*) from inventory_recon.reports r where (p_unit is null or r.unit=p_unit) and r.period_end>=p_from and r.period_start<=p_to and inventory_recon.read_report(r.id)),
 'people',case when p_unit is not null and (inventory_recon.capability(p_unit,'review') or inventory_recon.capability(p_unit,'upload')) then
 coalesce((select jsonb_agg(jsonb_build_object('id',h.id,'name',h.full_name,'code',h.employee_id) order by h.full_name) from public.hris_users h where h.business_unit_id=p_unit and lower(h.status)='active'),'[]') else '[]'::jsonb end,
 'grants',case when p_unit is not null and inventory_recon.capability(p_unit,'manage') then coalesce((select jsonb_agg(to_jsonb(g)||jsonb_build_object('name',h.full_name)) from inventory_recon.upload_grants g join public.hris_users h on h.id=g.user_id where g.unit=p_unit),'[]') else '[]'::jsonb end);
end $$;

create function inventory_recon.mutate(p_action text,p_id uuid,p_version integer,p_request uuid,p_payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=inventory_recon.actor();r inventory_recon.reports;prev inventory_recon.events;v jsonb;u uuid;result jsonb;reason text:=btrim(coalesce(p_payload->>'reason',''));
 e inventory_recon.evidence;route inventory_recon.routing;request_payload jsonb:=jsonb_build_object('target_id',p_id,'version',p_version,'payload',p_payload);snapshot jsonb;
begin
 if p_request is null or p_id is null or jsonb_typeof(p_payload) is distinct from 'object' or length(p_payload::text)>1000000 then raise exception 'Invalid request';end if;
 perform pg_advisory_xact_lock(hashtextextended('inventory-request:'||p_request,0));
 select * into prev from inventory_recon.events where request_id=p_request;
 if found then
  if prev.actor<>a or prev.action<>p_action or prev.report_id is distinct from (case when p_action='delegate' then null else p_id end) or prev.request_payload is distinct from request_payload
  then raise exception 'Request ID was reused with different data';end if;
  if prev.report_id is not null and not inventory_recon.read_report(prev.report_id) then raise exception 'Report unavailable' using errcode='42501';end if;
  return prev.result;
 end if;
 if p_action='delegate' then
  u:=p_id;
  if not inventory_recon.capability(u,'manage') then raise exception 'Scoped BOD or administrator access required' using errcode='42501';end if;
  if not exists(select 1 from public.hris_users h where h.id=(p_payload->>'user_id')::uuid and h.business_unit_id=u and lower(h.status)='active') then raise exception 'Choose an active unit employee';end if;
  if length(reason)<5 then raise exception 'Enter the access change reason';end if;
  if (p_payload->>'enabled')::boolean then insert into inventory_recon.upload_grants(unit,user_id,granted_by) values(u,(p_payload->>'user_id')::uuid,a) on conflict(unit,user_id) do nothing;
  else delete from inventory_recon.upload_grants where unit=u and user_id=(p_payload->>'user_id')::uuid;end if;
  result:=jsonb_build_object('ok',true);
  insert into inventory_recon.events(actor,action,reason,request_id,request_payload,result) values(a,p_action,reason,p_request,request_payload,result);return result;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('inventory-report:'||p_id,0));
 select * into r from inventory_recon.reports where id=p_id for update;
 if p_action='save' and r.id is null then
  u:=(p_payload->>'unit')::uuid;
  if p_version is distinct from 0 or not inventory_recon.capability(u,'upload') then raise exception 'Report upload access required' using errcode='42501';end if;
 elsif r.id is null or not inventory_recon.read_report(p_id) then raise exception 'Report unavailable' using errcode='42501';
 elsif r.version is distinct from p_version then raise exception 'Report changed. Refresh before continuing' using errcode='40001';
 else u:=r.unit;end if;
 select * into route from inventory_recon.routing where unit=u;
 if p_action='save' then
  if r.id is not null and (not inventory_recon.edit_report(r.id) or r.status not in ('Draft','Returned')) then raise exception 'Only editable drafts may be changed';end if;
  if length(btrim(coalesce(p_payload->>'location','')))<2 or length(btrim(coalesce(p_payload->>'entity','')))<2
   or coalesce(p_payload->>'period_start','')='' or coalesce(p_payload->>'period_end','')='' or coalesce(p_payload->>'count_date','')='' or coalesce(p_payload->>'due_date','')=''
   then raise exception 'Complete entity, location and all report dates';end if;
  if (p_payload->>'period_end')::date<(p_payload->>'period_start')::date or (p_payload->>'period_end')::date-(p_payload->>'period_start')::date>366
   or (p_payload->>'count_date')::date<(p_payload->>'period_start')::date then raise exception 'Check the inventory period and count date';end if;
  v:=inventory_recon.validate_lines(coalesce(p_payload->'items','[]'),coalesce(p_payload->'charges','[]'),u);
  if inventory_recon.money(coalesce(p_payload->>'company_absorbed','0'))+(v->>'proposed')::numeric>(v->>'confirmed')::numeric then raise exception 'Allocations exceed confirmed loss';end if;
  if r.id is null then
   insert into inventory_recon.reports(id,unit,reference,location,entity,period_start,period_end,count_date,due_date,owner_id,created_by)
   values(p_id,u,'IR-'||upper(replace(p_id::text,'-','')),btrim(p_payload->>'location'),btrim(p_payload->>'entity'),(p_payload->>'period_start')::date,(p_payload->>'period_end')::date,(p_payload->>'count_date')::date,(p_payload->>'due_date')::date,a,a);
  end if;
  update inventory_recon.reports set location=btrim(p_payload->>'location'),entity=btrim(p_payload->>'entity'),period_start=(p_payload->>'period_start')::date,period_end=(p_payload->>'period_end')::date,count_date=(p_payload->>'count_date')::date,due_date=(p_payload->>'due_date')::date,
   items=v->'items',charges=v->'charges',reported=(v->>'reported')::numeric,corrections=(v->>'corrections')::numeric,confirmed=(v->>'confirmed')::numeric,overages=(v->>'overages')::numeric,proposed=(v->>'proposed')::numeric,
   company_absorbed=inventory_recon.money(coalesce(p_payload->>'company_absorbed','0')),explanation=left(coalesce(p_payload->>'explanation',''),10000),status='Draft',charge_status=case when (v->>'proposed')::numeric>0 then 'Proposed' else 'Not proposed' end,
   finance_id=null,finance_at=null,finance_reference=null,bod_id=null,bod_at=null,returned_reason=null,prepared_by=a,submitted_by=null where id=p_id;
 elsif p_action='reserve_file' then
  if not inventory_recon.edit_report(p_id) or r.status not in ('Draft','Returned') then raise exception 'Upload to an editable draft first';end if;
  if coalesce(p_payload->>'mime','') not in ('application/pdf','image/png','image/jpeg','text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
   or coalesce((p_payload->>'bytes')::integer,0) not between 1 and 10485760 or coalesce(p_payload->>'sha256','')!~'^[a-f0-9]{64}$' or coalesce(p_payload->>'kind','') not in ('report','support') or coalesce(p_payload->>'name','')='' then raise exception 'Use a PDF, XLSX, CSV, PNG or JPEG up to 10 MB';end if;
  select * into e from inventory_recon.evidence where report_id=p_id and revision=r.submission+1 and sha256=p_payload->>'sha256' and state<>'cancelled';
  if e.id is not null then
   if e.state='ready' then raise exception 'This file is already attached to this revision';end if;
   if e.uploaded_by<>a or e.kind<>p_payload->>'kind' or e.mime<>p_payload->>'mime' or e.bytes<>(p_payload->>'bytes')::integer then raise exception 'An existing upload of this file needs to be completed by its uploader';end if;
  else
  insert into inventory_recon.evidence(report_id,revision,kind,name,path,sha256,mime,bytes,uploaded_by)
  values(p_id,r.submission+1,p_payload->>'kind',left(p_payload->>'name',200),p_id||'/'||gen_random_uuid()||'/'||regexp_replace(left(p_payload->>'name',200),'[^a-zA-Z0-9._-]','_','g'),p_payload->>'sha256',p_payload->>'mime',(p_payload->>'bytes')::integer,a) returning * into e;
  end if;
  result:=jsonb_build_object('id',e.id,'path',e.path);
 elsif p_action in ('finish_file','cancel_file') then
  if not inventory_recon.edit_report(p_id) or r.status not in ('Draft','Returned') then raise exception 'Report is no longer editable';end if;
  select * into strict e from inventory_recon.evidence where id=(p_payload->>'evidence_id')::uuid and report_id=p_id and uploaded_by=a and revision=r.submission+1 and (state='pending' or (p_action='finish_file' and state='ready'));
  if p_action='finish_file' and not exists(select 1 from storage.objects where bucket_id='inventory-recon-private' and name=e.path and (metadata->>'size')::bigint=e.bytes)
   then raise exception 'Upload is missing or its file size differs';end if;
  update inventory_recon.evidence set state=case p_action when 'finish_file' then 'ready' else 'cancelled' end where id=e.id;
 elsif p_action='submit' then
  if not inventory_recon.edit_report(p_id) or r.status not in ('Draft','Returned') then raise exception 'Only editable drafts can be submitted';end if;
  if jsonb_array_length(r.items)=0 or length(btrim(r.explanation))<10 then raise exception 'Add inventory lines and the reconciliation explanation';end if;
  if r.count_date>(now() at time zone 'Asia/Manila')::date or r.period_end>(now() at time zone 'Asia/Manila')::date then raise exception 'Submit only a completed inventory period and actual count';end if;
  if not exists(select 1 from inventory_recon.evidence where report_id=p_id and state='ready' and kind='report' and revision=r.submission+1) then raise exception 'Upload the report for this revision before submission';end if;
  update inventory_recon.reports set status='Submitted',submission=submission+1,submitted_by=a where id=p_id;
 elsif p_action='operations_review' then
  if not inventory_recon.capability(u,'review') or r.status<>'Submitted' or length(reason)<10 then raise exception 'A manager review and explanation are required';end if;
  update inventory_recon.reports set status='Operations reviewed' where id=p_id;
 elsif p_action='finance_verify' then
  if not inventory_recon.capability(u,'finance') or r.status<>'Operations reviewed' or a=r.created_by or a=r.prepared_by or a=r.submitted_by then raise exception 'Independent assigned Finance verification is required' using errcode='42501';end if;
  if length(reason)<10 or length(btrim(coalesce(p_payload->>'reference','')))<3 or coalesce((p_payload->>'checked')::boolean,false) is not true then raise exception 'Confirm the count, valuation and evidence; record the Finance verification reference';end if;
  update inventory_recon.reports set status='Finance verified',finance_id=a,finance_at=now(),finance_reference=btrim(p_payload->>'reference'),charge_status=case when proposed>0 then 'Awaiting Regine' else 'Not proposed' end where id=p_id;
 elsif p_action in ('approve_charges','reject_charges') then
  if not inventory_recon.capability(u,'bod') or r.status<>'Finance verified' or r.charge_status<>'Awaiting Regine' or a=r.created_by or a=r.prepared_by or a=r.submitted_by or a=r.finance_id then raise exception 'Independent assigned BOD approval by Regine is required' using errcode='42501';end if;
  if length(reason)<10 then raise exception 'Record the BOD decision reason';end if;
  update inventory_recon.reports set charge_status=case p_action when 'approve_charges' then 'Approved' else 'Rejected' end,bod_id=a,bod_at=now() where id=p_id;
 elsif p_action='return' then
  if not ((inventory_recon.capability(u,'review') and r.status='Submitted') or (inventory_recon.capability(u,'finance') and r.status in ('Submitted','Operations reviewed'))) or length(reason)<10 then raise exception 'An assigned reviewer and correction reason are required';end if;
  update inventory_recon.reports set status='Returned',returned_reason=reason,finance_id=null,finance_at=null,finance_reference=null,bod_id=null,bod_at=null where id=p_id;
 elsif p_action='revise' then
  if not inventory_recon.edit_report(p_id) or r.status<>'Finance verified' or length(reason)<10 then raise exception 'An authorized revision reason is required';end if;
  update inventory_recon.reports set status='Draft',charge_status=case when proposed>0 then 'Proposed' else 'Not proposed' end,finance_id=null,finance_at=null,finance_reference=null,bod_id=null,bod_at=null where id=p_id;
 elsif p_action='export' then
  if not inventory_recon.capability(u,'view') then raise exception 'Report export access required' using errcode='42501';end if;
 else raise exception 'Unknown inventory action';end if;
 if p_action not in ('reserve_file','finish_file','cancel_file','export') then
  update inventory_recon.reports set version=case when r.id is null then 1 else version+1 end,updated_at=now() where id=p_id;
 end if;
 select to_jsonb(x) into snapshot from inventory_recon.reports x where id=p_id;
 result:=coalesce(result,jsonb_build_object('id',p_id,'version',snapshot->'version'));
 insert into inventory_recon.events(report_id,actor,action,reason,request_id,request_payload,result,snapshot)
 values(p_id,a,p_action,coalesce(nullif(reason,''),p_action),p_request,request_payload,result,case when p_action in ('submit','finance_verify','approve_charges','reject_charges','revise') then snapshot else null end);
 return result;
end $$;

create function inventory_recon.file_allowed(p_path text,p_write boolean) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from inventory_recon.evidence e join inventory_recon.reports r on r.id=e.report_id where e.path=p_path and
 case when p_write then e.state='pending' and e.uploaded_by=inventory_recon.actor() and r.status in ('Draft','Returned') and inventory_recon.edit_report(r.id)
 else e.state='ready' and inventory_recon.read_report(r.id) end)
$$;
create function inventory_recon.immutable() returns trigger language plpgsql set search_path='' as $$begin raise exception 'Inventory audit entries are immutable';end $$;
create trigger inventory_recon_events_immutable before update or delete on inventory_recon.events for each row execute function inventory_recon.immutable();
alter table inventory_recon.routing enable row level security;
alter table inventory_recon.upload_grants enable row level security;
alter table inventory_recon.reports enable row level security;
alter table inventory_recon.evidence enable row level security;
alter table inventory_recon.events enable row level security;
revoke all on all tables in schema inventory_recon from public,anon,authenticated;
revoke all on all sequences in schema inventory_recon from public,anon,authenticated;
revoke all on all functions in schema inventory_recon from public,anon,authenticated;
grant usage on schema inventory_recon to authenticated;
grant execute on function inventory_recon.access(),inventory_recon.inbox(),inventory_recon.workspace(uuid,date,date),inventory_recon.detail(uuid),inventory_recon.mutate(text,uuid,integer,uuid,jsonb),inventory_recon.file_allowed(text,boolean) to authenticated;

-- Thin invoker endpoints; privileged implementation remains in a non-API schema.
create function public.inventory_recon_access() returns jsonb language sql security invoker set search_path='' as $$select inventory_recon.access()$$;
create function public.inventory_recon_inbox() returns jsonb language sql security invoker set search_path='' as $$select inventory_recon.inbox()$$;
create function public.inventory_recon_workspace(p_unit uuid,p_from date,p_to date) returns jsonb language sql security invoker set search_path='' as $$select inventory_recon.workspace(p_unit,p_from,p_to)$$;
create function public.inventory_recon_detail(p_id uuid) returns jsonb language sql security invoker set search_path='' as $$select inventory_recon.detail(p_id)$$;
create function public.inventory_recon_action(p_action text,p_id uuid,p_version integer,p_request uuid,p_payload jsonb) returns jsonb language sql security invoker set search_path='' as $$select inventory_recon.mutate(p_action,p_id,p_version,p_request,p_payload)$$;
revoke all on function public.inventory_recon_access(),public.inventory_recon_inbox(),public.inventory_recon_workspace(uuid,date,date),public.inventory_recon_detail(uuid),public.inventory_recon_action(text,uuid,integer,uuid,jsonb) from public,anon;
grant execute on function public.inventory_recon_access(),public.inventory_recon_inbox(),public.inventory_recon_workspace(uuid,date,date),public.inventory_recon_detail(uuid),public.inventory_recon_action(text,uuid,integer,uuid,jsonb) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('inventory-recon-private','inventory-recon-private',false,10485760,array['application/pdf','image/png','image/jpeg','text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
create policy inventory_recon_file_insert on storage.objects for insert to authenticated with check(bucket_id='inventory-recon-private' and inventory_recon.file_allowed(name,true));
create policy inventory_recon_file_read on storage.objects for select to authenticated using(bucket_id='inventory-recon-private' and inventory_recon.file_allowed(name,false));
-- Protect this bucket even if an unrelated permissive storage policy is added later.
create policy inventory_recon_bucket_boundary on storage.objects as restrictive for all to authenticated
 using(bucket_id<>'inventory-recon-private' or inventory_recon.file_allowed(name,false))
 with check(bucket_id<>'inventory-recon-private' or inventory_recon.file_allowed(name,true));
create policy inventory_recon_no_update on storage.objects as restrictive for update to authenticated
 using(bucket_id<>'inventory-recon-private') with check(bucket_id<>'inventory-recon-private');
create policy inventory_recon_no_delete on storage.objects as restrictive for delete to authenticated using(bucket_id<>'inventory-recon-private');
create policy inventory_recon_no_anon on storage.objects as restrictive for all to anon using(bucket_id<>'inventory-recon-private') with check(bucket_id<>'inventory-recon-private');
notify pgrst,'reload schema';
