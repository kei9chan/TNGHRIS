-- Inventory staff recommend; the scoped Business Unit Manager submits the allocation.
alter table inventory_recon.reports
 add column recommendation_charges jsonb not null default '[]',
 add column recommendation_company_absorbed numeric(16,2) not null default 0,
 add column allocation_submitted_by uuid references public.hris_users(id),
 add column allocation_submitted_at timestamptz,
 add column allocation_reason text;
-- Preserve current proposals as recommendations. Completed historical approvals remain intact.
update inventory_recon.reports set recommendation_charges=charges,recommendation_company_absorbed=company_absorbed;
update inventory_recon.reports set charges='[]',proposed=0,company_absorbed=0,charge_status='Not proposed'
 where status in ('Draft','Returned','Submitted');
CREATE OR REPLACE FUNCTION inventory_recon.detail(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r inventory_recon.reports;begin
 if not inventory_recon.read_report(p_id) then raise exception 'Report unavailable' using errcode='42501';end if;
 select * into strict r from inventory_recon.reports where id=p_id;
 return to_jsonb(r)||jsonb_build_object('can_allocate',operations_private.role_unit(inventory_recon.actor(),r.unit,array['Business Unit Manager']),'allocation_submitted_name',(select full_name from public.hris_users where id=r.allocation_submitted_by),'can_delete_test',inventory_recon.test_owner() and r.is_test and r.created_by=inventory_recon.actor() and not exists(select 1 from inventory_recon.charge_cases where report_id=r.id),'can_edit',inventory_recon.edit_report(r.id),'can_review',inventory_recon.capability(r.unit,'review'),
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
   items=v->'items',recommendation_charges=v->'charges',recommendation_company_absorbed=inventory_recon.money(coalesce(p_payload->>'company_absorbed','0')),charges='[]'::jsonb,allocation_submitted_by=null,allocation_submitted_at=null,allocation_reason=null,reported=(v->>'reported')::numeric,corrections=(v->>'corrections')::numeric,confirmed=(v->>'confirmed')::numeric,overages=(v->>'overages')::numeric,proposed=0,
   company_absorbed=0,explanation=left(coalesce(p_payload->>'explanation',''),10000),status='Draft',charge_status='Not proposed',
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
  if not operations_private.role_unit(a,u,array['Business Unit Manager']) or r.status<>'Submitted' then raise exception 'The assigned Business Unit Manager must submit the proposed allocation' using errcode='42501';end if;
  if length(reason)<10 or not (p_payload ? 'charges' and p_payload ? 'company_absorbed') then raise exception 'Complete the allocation and explain the Business Unit Manager recommendation';end if;
  v:=inventory_recon.validate_lines(r.items,p_payload->'charges',u);
  if inventory_recon.money(p_payload->>'company_absorbed')+(v->>'proposed')::numeric<>r.confirmed then raise exception 'Allocate the full loss between employee charges and company absorption';end if;
  update inventory_recon.reports set charges=v->'charges',proposed=(v->>'proposed')::numeric,company_absorbed=inventory_recon.money(p_payload->>'company_absorbed'),
   allocation_submitted_by=a,allocation_submitted_at=now(),allocation_reason=reason,
   charge_status=case when (v->>'proposed')::numeric>0 then 'Proposed' else 'Not proposed' end,status='Operations reviewed' where id=p_id;
 elsif p_action='finance_verify' then
  if not inventory_recon.capability(u,'finance') or r.status<>'Operations reviewed' or a=r.created_by or a=r.prepared_by or a=r.submitted_by or a=r.allocation_submitted_by then raise exception 'Independent assigned Finance verification is required' using errcode='42501';end if;
  if length(reason)<10 or length(btrim(coalesce(p_payload->>'reference','')))<3 or coalesce((p_payload->>'checked')::boolean,false) is not true then raise exception 'Confirm the count, valuation and evidence; record the Finance verification reference';end if;
  update inventory_recon.reports set status='Finance verified',finance_id=a,finance_at=now(),finance_reference=btrim(p_payload->>'reference'),charge_status=case when proposed>0 or exists(select 1 from inventory_recon.charge_cases where report_id=p_id) then 'Awaiting HR' else 'Not proposed' end where id=p_id;
 elsif p_action in ('hr_approve_charges','hr_reject_charges','approve_charges','reject_charges') then
  if r.status<>'Finance verified' or a=r.created_by or a=r.prepared_by or a=r.submitted_by or a=r.allocation_submitted_by or a=r.finance_id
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
  update inventory_recon.reports set status='Returned',allocation_submitted_by=null,allocation_submitted_at=null,allocation_reason=null,returned_reason=reason,finance_id=null,finance_at=null,finance_reference=null,bod_id=null,bod_at=null,hr_id=null,hr_at=null,kay_id=null,kay_at=null where id=p_id;
 elsif p_action='revise' then
  if not inventory_recon.edit_report(p_id) or r.status<>'Finance verified' or length(reason)<10 then raise exception 'An authorized revision reason is required';end if;
  update inventory_recon.reports set status='Draft',allocation_submitted_by=null,allocation_submitted_at=null,allocation_reason=null,charge_status=case when proposed>0 then 'Proposed' else 'Not proposed' end,finance_id=null,finance_at=null,finance_reference=null,bod_id=null,bod_at=null,hr_id=null,hr_at=null,kay_id=null,kay_at=null where id=p_id;
 elsif p_action='export' then
  if not inventory_recon.capability(u,'view') then raise exception 'Report export access required' using errcode='42501';end if;
 else raise exception 'Unknown inventory action';end if;
 if p_action not in ('reserve_file','finish_file','cancel_file','export') then
  update inventory_recon.reports set version=case when r.id is null then 1 else version+1 end,updated_at=now() where id=p_id;
 end if;
 select to_jsonb(x) into snapshot from inventory_recon.reports x where id=p_id;
 result:=coalesce(result,jsonb_build_object('id',p_id,'version',snapshot->'version'));
 insert into inventory_recon.events(report_id,actor,action,reason,request_id,request_payload,result,snapshot)
 values(p_id,a,p_action,coalesce(nullif(reason,''),p_action),p_request,request_payload,result,case when p_action in ('delete_test','submit','operations_review','finance_verify','hr_approve_charges','hr_reject_charges','approve_charges','reject_charges','revise') then snapshot else null end);
 return result;
end $function$;

