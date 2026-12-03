-- Kay-only test uploads. Normal approvals and immutable audit are preserved.
set local lock_timeout='5s';
create table inventory_recon.test_owners (user_id uuid primary key references public.hris_users(id));
alter table inventory_recon.test_owners enable row level security;
revoke all on inventory_recon.test_owners from public,anon,authenticated;
insert into inventory_recon.test_owners(user_id)
select id from public.hris_users where lower(btrim(email))='kay@thenextperience.com'
and lower(btrim(full_name))='kay lacap' and lower(status)='active' and auth_user_id is not null
and private.workflow_user_has_role(id,'Board of Director');
do $$begin if (select count(*) from inventory_recon.test_owners)<>1 then raise exception 'Expected one verified Kay account';end if;end$$;
create function inventory_recon.test_owner() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from inventory_recon.test_owners where user_id=inventory_recon.actor())
$$;
revoke all on function inventory_recon.test_owner() from public,anon;
grant execute on function inventory_recon.test_owner() to authenticated;
alter table inventory_recon.reports add column is_test boolean not null default false,
 add column deleted_at timestamptz,add column deleted_by uuid references public.hris_users(id);
drop index inventory_recon.inventory_recon_period_location;
create unique index inventory_recon_period_location on inventory_recon.reports(unit,lower(btrim(location)),period_start,period_end) where deleted_at is null and not is_test;

CREATE OR REPLACE FUNCTION inventory_recon.capability(u uuid, k text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a uuid:=inventory_recon.actor(); manager boolean; finance boolean; bod boolean; oversight boolean;hr boolean;kay boolean;begin
 manager:=operations_private.role_unit(a,u,array['Business Unit Manager','GeneralManager','Operations Director']);
 oversight:=operations_private.role_unit(a,u,array['Admin','Board of Director']);
 finance:=exists(select 1 from inventory_recon.routing where unit=u and finance_id=a) and private.workflow_user_has_role(a,'Finance Staff');
 bod:=exists(select 1 from inventory_recon.routing where unit=u and bod_id=a) and private.workflow_user_has_role(a,'Board of Director');
 hr:=exists(select 1 from inventory_recon.routing where unit=u and hr_id=a) and private.workflow_user_has_role(a,'HR Manager');
 kay:=exists(select 1 from inventory_recon.routing where unit=u and kay_id=a) and private.workflow_user_has_role(a,'Board of Director');
 return case k when 'finance' then finance when 'hr' then hr when 'kay' then kay when 'regine' then bod when 'bod' then bod or kay when 'manage' then oversight
 when 'case_manage' then hr or kay or bod or operations_private.role_unit(a,u,array['Admin']) when 'case_view' then hr or kay or bod or finance or operations_private.role_unit(a,u,array['Admin']) when 'review' then manager or oversight when 'view' then manager or oversight or finance or bod or hr or kay
 when 'upload' then inventory_recon.test_owner() or manager or oversight or exists(select 1 from inventory_recon.upload_grants g where g.unit=u and g.user_id=a)
 else false end;
end $function$;

CREATE OR REPLACE FUNCTION inventory_recon.read_report(p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from inventory_recon.reports r where r.id=p_id and r.deleted_at is null and
 (inventory_recon.capability(r.unit,'view') or (r.owner_id=inventory_recon.actor() and inventory_recon.capability(r.unit,'upload'))))
$function$;

CREATE OR REPLACE FUNCTION inventory_recon.edit_report(p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from inventory_recon.reports r where r.id=p_id and r.deleted_at is null and inventory_recon.capability(r.unit,'upload') and
 (r.owner_id=inventory_recon.actor() or inventory_recon.capability(r.unit,'review')))
$function$;

CREATE OR REPLACE FUNCTION inventory_recon.workspace(p_unit uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a uuid:=inventory_recon.actor();begin
 if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then raise exception 'Choose a report period of up to one year';end if;
 return jsonb_build_object('actor',a,'can_test_upload',inventory_recon.test_owner(),'units',inventory_recon.access()->'units',
 'reports',coalesce((select jsonb_agg(to_jsonb(r)-'items'-'charges' order by r.updated_at desc) from
 (select r.* from inventory_recon.reports r where (p_unit is null or r.unit=p_unit) and r.period_end>=p_from and r.period_start<=p_to and inventory_recon.read_report(r.id) order by r.updated_at desc limit 200) r),'[]'),
 'matching_count',(select count(*) from inventory_recon.reports r where (p_unit is null or r.unit=p_unit) and r.period_end>=p_from and r.period_start<=p_to and inventory_recon.read_report(r.id)),
 'people',case when p_unit is not null and (inventory_recon.capability(p_unit,'review') or inventory_recon.capability(p_unit,'upload')) then
 coalesce((select jsonb_agg(jsonb_build_object('id',h.id,'name',h.full_name,'code',h.employee_id) order by h.full_name) from public.hris_users h where h.business_unit_id=p_unit and lower(h.status)='active'),'[]') else '[]'::jsonb end,
 'grants',case when p_unit is not null and inventory_recon.capability(p_unit,'manage') then coalesce((select jsonb_agg(to_jsonb(g)||jsonb_build_object('name',h.full_name)) from inventory_recon.upload_grants g join public.hris_users h on h.id=g.user_id where g.unit=p_unit),'[]') else '[]'::jsonb end);
end $function$;

CREATE OR REPLACE FUNCTION inventory_recon.detail(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r inventory_recon.reports;begin
 if not inventory_recon.read_report(p_id) then raise exception 'Report unavailable' using errcode='42501';end if;
 select * into strict r from inventory_recon.reports where id=p_id;
 return to_jsonb(r)||jsonb_build_object('can_delete_test',inventory_recon.test_owner() and r.is_test and r.created_by=inventory_recon.actor() and not exists(select 1 from inventory_recon.charge_cases where report_id=r.id),'can_edit',inventory_recon.edit_report(r.id),'can_review',inventory_recon.capability(r.unit,'review'),
 'can_hr',inventory_recon.capability(r.unit,'hr'),'can_kay',inventory_recon.capability(r.unit,'kay'),'can_regine',inventory_recon.capability(r.unit,'regine'),'can_case_manage',inventory_recon.capability(r.unit,'case_manage'),'can_finance',inventory_recon.capability(r.unit,'finance'),'can_bod',inventory_recon.capability(r.unit,'bod'),
 'evidence',coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at) from inventory_recon.evidence e where e.report_id=r.id and e.state='ready'),'[]'),
 'history',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'action',e.action,'reason',e.reason,'at',e.created_at,'actor',h.full_name,'snapshot',e.snapshot) order by e.id desc)
 from inventory_recon.events e join public.hris_users h on h.id=e.actor where e.report_id=r.id),'[]'));
end $function$;

CREATE OR REPLACE FUNCTION inventory_recon.mutate(p_action text, p_id uuid, p_version integer, p_request uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a uuid:=inventory_recon.actor();r inventory_recon.reports;prev inventory_recon.events;v jsonb;u uuid;result jsonb;reason text:=btrim(coalesce(p_payload->>'reason',''));
 e inventory_recon.evidence;route inventory_recon.routing;request_payload jsonb:=jsonb_build_object('target_id',p_id,'version',p_version,'payload',p_payload);snapshot jsonb;
begin
 if p_request is null or p_id is null or jsonb_typeof(p_payload) is distinct from 'object' or length(p_payload::text)>1000000 then raise exception 'Invalid request';end if;
 perform pg_advisory_xact_lock(hashtextextended('inventory-request:'||p_request,0));
 select * into prev from inventory_recon.events where request_id=p_request;
 if found then
  if prev.actor<>a or prev.action<>p_action or prev.report_id is distinct from (case when p_action='delegate' then null else p_id end) or prev.request_payload is distinct from request_payload
  then raise exception 'Request ID was reused with different data';end if;
  if prev.action<>'delete_test' and prev.report_id is not null and not inventory_recon.read_report(prev.report_id) then raise exception 'Report unavailable' using errcode='42501';end if;
  return prev.result;
 end if;
 if p_action='delegate' then
  u:=p_id;
  if not inventory_recon.capability(u,'manage') then raise exception 'Scoped BOD or administrator access required' using errcode='42501';end if;
  if (p_payload->>'enabled')::boolean and (not private.business_unit_operating(u) or not exists(select 1 from public.hris_users h where h.id=(p_payload->>'user_id')::uuid and lower(h.status)='active')) then raise exception 'Choose an active employee and an operating business unit';end if;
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
  if not private.business_unit_operating(u) then raise exception 'This business unit is inactive'; end if;
  if p_version is distinct from 0 or not inventory_recon.capability(u,'upload') then raise exception 'Report upload access required' using errcode='42501';end if;
 elsif r.id is null or not inventory_recon.read_report(p_id) then raise exception 'Report unavailable' using errcode='42501';
 elsif r.version is distinct from p_version then raise exception 'Report changed. Refresh before continuing' using errcode='40001';
 else u:=r.unit;end if;
 select * into route from inventory_recon.routing where unit=u;
 if p_action='delete_test' then
  if not inventory_recon.test_owner() or not r.is_test or r.created_by<>a then raise exception 'Only Kay can delete her own test uploads' using errcode='42501';end if;
  if length(reason)<5 then raise exception 'Enter the test deletion reason';end if;
  if exists(select 1 from inventory_recon.charge_cases where report_id=p_id) then raise exception 'A linked recovery case prevents deletion';end if;
  update inventory_recon.reports set deleted_at=now(),deleted_by=a where id=p_id;
 elsif p_action='save' then
  if r.id is null and coalesce((p_payload->>'is_test')::boolean,false) and not inventory_recon.test_owner() then raise exception 'Test uploads are restricted to Kay' using errcode='42501';end if;
  if r.id is not null and p_payload ? 'is_test' and (p_payload->>'is_test')::boolean is distinct from r.is_test then raise exception 'Test status cannot be changed after creation';end if;
  if r.id is not null and (not inventory_recon.edit_report(r.id) or r.status not in ('Draft','Returned')) then raise exception 'Only editable drafts may be changed';end if;
  if length(btrim(coalesce(p_payload->>'location','')))<2 or length(btrim(coalesce(p_payload->>'entity','')))<2
   or coalesce(p_payload->>'period_start','')='' or coalesce(p_payload->>'period_end','')='' or coalesce(p_payload->>'count_date','')='' or coalesce(p_payload->>'due_date','')=''
   then raise exception 'Complete entity, location and all report dates';end if;
  if (p_payload->>'period_end')::date<(p_payload->>'period_start')::date or (p_payload->>'period_end')::date-(p_payload->>'period_start')::date>366
   or (p_payload->>'count_date')::date<(p_payload->>'period_start')::date then raise exception 'Check the inventory period and count date';end if;
  v:=inventory_recon.validate_lines(coalesce(p_payload->'items','[]'),coalesce(p_payload->'charges','[]'),u);
  if inventory_recon.money(coalesce(p_payload->>'company_absorbed','0'))+(v->>'proposed')::numeric>(v->>'confirmed')::numeric then raise exception 'Allocations exceed confirmed loss';end if;
  if r.id is null then
   insert into inventory_recon.reports(id,unit,reference,location,entity,period_start,period_end,count_date,due_date,owner_id,created_by,is_test)
   values(p_id,u,'IR-'||upper(replace(p_id::text,'-','')),btrim(p_payload->>'location'),btrim(p_payload->>'entity'),(p_payload->>'period_start')::date,(p_payload->>'period_end')::date,(p_payload->>'count_date')::date,(p_payload->>'due_date')::date,a,a,coalesce((p_payload->>'is_test')::boolean,false));
  end if;
  update inventory_recon.reports set location=case when is_test and btrim(p_payload->>'location') not like '[TEST] %' then '[TEST] '||btrim(p_payload->>'location') else btrim(p_payload->>'location') end,entity=btrim(p_payload->>'entity'),period_start=(p_payload->>'period_start')::date,period_end=(p_payload->>'period_end')::date,count_date=(p_payload->>'count_date')::date,due_date=(p_payload->>'due_date')::date,
   items=v->'items',charges=v->'charges',reported=(v->>'reported')::numeric,corrections=(v->>'corrections')::numeric,confirmed=(v->>'confirmed')::numeric,overages=(v->>'overages')::numeric,proposed=(v->>'proposed')::numeric,
   company_absorbed=inventory_recon.money(coalesce(p_payload->>'company_absorbed','0')),explanation=left(coalesce(p_payload->>'explanation',''),10000),status='Draft',charge_status=case when (v->>'proposed')::numeric>0 then 'Proposed' else 'Not proposed' end,
   finance_id=null,finance_at=null,finance_reference=null,bod_id=null,bod_at=null,hr_id=null,hr_at=null,kay_id=null,kay_at=null,returned_reason=null,prepared_by=a,submitted_by=null where id=p_id;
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
  update inventory_recon.reports set status='Finance verified',finance_id=a,finance_at=now(),finance_reference=btrim(p_payload->>'reference'),charge_status=case when proposed>0 or exists(select 1 from inventory_recon.charge_cases where report_id=p_id) then 'Awaiting HR' else 'Not proposed' end where id=p_id;
 elsif p_action in ('hr_approve_charges','hr_reject_charges','approve_charges','reject_charges') then
  if r.status<>'Finance verified' or a=r.created_by or a=r.prepared_by or a=r.submitted_by or a=r.finance_id
   or exists(select 1 from jsonb_array_elements(r.charges) x where x->>'employee_id'=a::text)
   then raise exception 'An independent charge approver is required' using errcode='42501';end if;
  if length(reason)<10 then raise exception 'Record the charge approval decision reason';end if;
  if p_action in('hr_approve_charges','hr_reject_charges') then
   if not inventory_recon.capability(u,'hr') or r.charge_status<>'Awaiting HR' then raise exception 'HR Head Jed must approve first' using errcode='42501';end if;
   update inventory_recon.reports set hr_id=a,hr_at=now(),charge_status=case when p_action='hr_approve_charges' then 'Awaiting final approvals' else 'Rejected' end where id=p_id;
  else
   if r.charge_status<>'Awaiting final approvals' or r.hr_at is null or not inventory_recon.capability(u,'bod') then raise exception 'Jed approval and an assigned final BOD approver are required' using errcode='42501';end if;
   if inventory_recon.capability(u,'kay') then
    if r.kay_at is not null then raise exception 'Kay already decided this revision';end if;
    update inventory_recon.reports set kay_id=a,kay_at=now() where id=p_id;
   else
    if r.bod_at is not null then raise exception 'Regine already decided this revision';end if;
    update inventory_recon.reports set bod_id=a,bod_at=now() where id=p_id;
   end if;
   update inventory_recon.reports set charge_status=case when p_action='reject_charges' then 'Rejected' when kay_at is not null and bod_at is not null then 'Approved' else 'Awaiting final approvals' end where id=p_id;
  end if;
 elsif p_action='return' then
  if not ((inventory_recon.capability(u,'review') and r.status='Submitted') or (inventory_recon.capability(u,'finance') and r.status in ('Submitted','Operations reviewed'))) or length(reason)<10 then raise exception 'An assigned reviewer and correction reason are required';end if;
  update inventory_recon.reports set status='Returned',returned_reason=reason,finance_id=null,finance_at=null,finance_reference=null,bod_id=null,bod_at=null,hr_id=null,hr_at=null,kay_id=null,kay_at=null where id=p_id;
 elsif p_action='revise' then
  if not inventory_recon.edit_report(p_id) or r.status<>'Finance verified' or length(reason)<10 then raise exception 'An authorized revision reason is required';end if;
  update inventory_recon.reports set status='Draft',charge_status=case when proposed>0 then 'Proposed' else 'Not proposed' end,finance_id=null,finance_at=null,finance_reference=null,bod_id=null,bod_at=null,hr_id=null,hr_at=null,kay_id=null,kay_at=null where id=p_id;
 elsif p_action='export' then
  if not inventory_recon.capability(u,'view') then raise exception 'Report export access required' using errcode='42501';end if;
 else raise exception 'Unknown inventory action';end if;
 if p_action not in ('reserve_file','finish_file','cancel_file','export') then
  update inventory_recon.reports set version=case when r.id is null then 1 else version+1 end,updated_at=now() where id=p_id;
 end if;
 select to_jsonb(x) into snapshot from inventory_recon.reports x where id=p_id;
 result:=coalesce(result,jsonb_build_object('id',p_id,'version',snapshot->'version'));
 insert into inventory_recon.events(report_id,actor,action,reason,request_id,request_payload,result,snapshot)
 values(p_id,a,p_action,coalesce(nullif(reason,''),p_action),p_request,request_payload,result,case when p_action in ('delete_test','submit','finance_verify','hr_approve_charges','hr_reject_charges','approve_charges','reject_charges','revise') then snapshot else null end);
 return result;
end $function$;

CREATE OR REPLACE FUNCTION inventory_recon.monthly_targets(p_month date, p_unit uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  month_start date := date_trunc('month',p_month)::date;
  month_end date := (month_start + interval '1 month - 1 day')::date;
begin
  perform inventory_recon.actor();
  return (with units as materialized (
    select b.id,b.name,coalesce(s.cadence,'Unscheduled') cadence, inventory_recon.capability(b.id,'manage') as manage
    from public.business_units b left join lateral (
      select cadence from inventory_recon.schedules where unit=b.id and effective_month<=month_start
      order by effective_month desc limit 1
    ) s on true
    where (p_unit is null or b.id=p_unit) and inventory_recon.capability(b.id,'view')
  ), deadlines as (
    select u.*,month_start + d as due from units u
    cross join generate_series(0,month_end-month_start) d
    where private.business_unit_operating(u.id,month_start+d) and case u.cadence when 'Weekly' then extract(isodow from month_start+d)=7
      when 'Twice monthly' then d=14 or month_start+d=month_end
      when 'Monthly' then month_start+d=month_end else false end
  ), windows as (
    select *,case when cadence='Weekly' then due-6
      when cadence='Twice monthly' and due=month_end then month_start+15 else month_start end as starts
    from deadlines
  ), slots as (
    select w.*,exists(select 1 from inventory_recon.reports r where not r.is_test and r.deleted_at is null and r.unit=w.id
      and r.count_date between w.starts and w.due and r.status in ('Submitted','Operations reviewed','Finance verified')) as completed,
      exists(select 1 from inventory_recon.reports r where not r.is_test and r.deleted_at is null and r.unit=w.id
      and r.count_date between w.starts and w.due and r.status='Finance verified') as verified
    from windows w
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'name',u.name,'cadence',u.cadence,'manage',u.manage,
    'slots',coalesce((select jsonb_agg(jsonb_build_object('start',s.starts,'due',s.due,'completed',s.completed,'verified',s.verified)
      order by s.due) from slots s where s.id=u.id),'[]'::jsonb)) order by u.name),'[]'::jsonb) from units u where private.business_unit_operating(u.id,month_end) or exists(select 1 from slots s where s.id=u.id));
end $function$;

CREATE OR REPLACE FUNCTION inventory_recon.inbox()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a uuid:=inventory_recon.actor();v jsonb;w jsonb;begin
 select coalesce(jsonb_agg(to_jsonb(q) order by q.updated_at),'[]') into v from (
 select r.id,r.unit,b.name unit_name,r.location,r.period_start,r.period_end,r.status,r.charge_status,r.proposed,r.confirmed,r.updated_at
 from inventory_recon.reports r join public.business_units b on b.id=r.unit where r.deleted_at is null and (
 (r.status='Submitted' and inventory_recon.capability(r.unit,'review')) or (r.status='Operations reviewed' and inventory_recon.capability(r.unit,'finance'))
 or (r.charge_status='Awaiting HR' and inventory_recon.capability(r.unit,'hr'))
 or (r.charge_status='Awaiting final approvals' and ((r.kay_at is null and inventory_recon.capability(r.unit,'kay')) or (r.bod_at is null and inventory_recon.capability(r.unit,'regine'))))
 ) ) q;
 select coalesce(jsonb_agg(to_jsonb(q)),'[]') into w from (
 select c.id,c.unit,c.employee_name,d.record_number,c.authority_status,d.current_balance balance,
 case when c.authority_status='Awaiting HR' then 'Review signed authority · HR' when c.authority_status='Awaiting Finance' then 'Verify signed authority · Finance' else 'Recovery / accounting / adjustment review' end task
 from inventory_recon.charge_cases c join public.payroll_debts d on d.id=c.debt_id where c.employee_id<>a and inventory_recon.case_read(c.id) and (
 (c.authority_status='Awaiting HR' and inventory_recon.capability(c.unit,'hr')) or (c.authority_status='Awaiting Finance' and inventory_recon.capability(c.unit,'finance'))
 or (inventory_recon.capability(c.unit,'finance') and (exists(select 1 from inventory_recon.recovery_claims x where x.case_id=c.id and x.status='Submitted') or (inventory_recon.case_current(c.id) and not exists(select 1 from inventory_recon.accounting_postings p where p.case_id=c.id and p.event_id is null and p.report_revision=c.report_revision)) or exists(select 1 from inventory_recon.charge_events e where e.case_id=c.id and not exists(select 1 from inventory_recon.accounting_postings p where p.event_id=e.id))))
 or exists(select 1 from inventory_recon.adjustments x where x.case_id=c.id and ((x.status='Awaiting HR' and inventory_recon.capability(c.unit,'hr')) or (x.status='Awaiting Finance' and inventory_recon.capability(c.unit,'finance')) or (x.status='Awaiting final approvals' and ((x.kay_by is null and inventory_recon.capability(c.unit,'kay')) or (x.regine_by is null and inventory_recon.capability(c.unit,'regine')))))))
 ) q;
 return jsonb_build_object('reports',v,'charges',w,'total',jsonb_array_length(v)+jsonb_array_length(w));
end $function$;

-- A test approval must never create a real employee obligation.
create function inventory_recon.guard_test_case() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from inventory_recon.reports where id=new.report_id and (is_test or deleted_at is not null)) then
  raise exception 'Test or deleted reports cannot create employee recovery cases';
 end if;
 return new;
end $$;
revoke all on function inventory_recon.guard_test_case() from public,anon,authenticated;
create trigger inventory_no_test_debt before insert or update of report_id on inventory_recon.charge_cases for each row execute function inventory_recon.guard_test_case();
notify pgrst,'reload schema';
