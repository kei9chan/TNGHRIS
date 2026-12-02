-- Phase 2: sequential HR then BOTH BOD decisions; manual, evidenced recovery.
-- No live payroll activation, automatic salary deductions, or employee transactions are seeded.
set local lock_timeout='5s';
alter table inventory_recon.routing add column hr_id uuid references public.hris_users(id),add column kay_id uuid references public.hris_users(id);
update inventory_recon.routing set
 hr_id=(select min(id::text)::uuid from public.hris_users where employee_id='TNG-117' and lower(status)='active' and auth_user_id is not null and private.workflow_user_has_role(id,'HR Manager') having count(*)=1),
 kay_id=(select min(id::text)::uuid from public.hris_users where employee_id='TNG-001' and lower(status)='active' and auth_user_id is not null and private.workflow_user_has_role(id,'Board of Director') having count(*)=1);
alter table inventory_recon.reports add column hr_id uuid references public.hris_users(id),add column hr_at timestamptz,add column kay_id uuid references public.hris_users(id),add column kay_at timestamptz;
alter table inventory_recon.reports drop constraint reports_charge_status_check;
alter table inventory_recon.reports add constraint reports_charge_status_check check(charge_status in('Not proposed','Proposed','Awaiting Regine','Awaiting HR','Awaiting final approvals','Approved','Rejected'));
-- Existing proposals must complete the newly required approval route. Old decisions remain in audit snapshots.
update inventory_recon.reports set charge_status='Awaiting HR',bod_id=null,bod_at=null,version=version+1 where status='Finance verified' and proposed>0 and charge_status in('Approved','Awaiting Regine');
create or replace function inventory_recon.capability(u uuid,k text) returns boolean language plpgsql stable security definer set search_path='' as $$
declare a uuid:=inventory_recon.actor(); manager boolean; finance boolean; bod boolean; oversight boolean;hr boolean;kay boolean;begin
 manager:=operations_private.role_unit(a,u,array['Business Unit Manager','GeneralManager','Operations Director']);
 oversight:=operations_private.role_unit(a,u,array['Admin','Board of Director']);
 finance:=exists(select 1 from inventory_recon.routing where unit=u and finance_id=a) and private.workflow_user_has_role(a,'Finance Staff');
 bod:=exists(select 1 from inventory_recon.routing where unit=u and bod_id=a) and private.workflow_user_has_role(a,'Board of Director');
 hr:=exists(select 1 from inventory_recon.routing where unit=u and hr_id=a) and private.workflow_user_has_role(a,'HR Manager');
 kay:=exists(select 1 from inventory_recon.routing where unit=u and kay_id=a) and private.workflow_user_has_role(a,'Board of Director');
 return case k when 'finance' then finance when 'hr' then hr when 'kay' then kay when 'regine' then bod when 'bod' then bod or kay when 'manage' then oversight
 when 'case_manage' then hr or kay or bod or operations_private.role_unit(a,u,array['Admin']) when 'case_view' then hr or kay or bod or finance or operations_private.role_unit(a,u,array['Admin']) when 'review' then manager or oversight when 'view' then manager or oversight or finance or bod or hr or kay
 when 'upload' then manager or oversight or exists(select 1 from inventory_recon.upload_grants g where g.unit=u and g.user_id=a and operations_private.member(a,u))
 else false end;
end $$;
create or replace function inventory_recon.access() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform inventory_recon.actor();
 return jsonb_build_object('units',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,
 'upload',inventory_recon.capability(b.id,'upload'),'review',inventory_recon.capability(b.id,'review'),'finance',inventory_recon.capability(b.id,'finance'),
 'bod',inventory_recon.capability(b.id,'bod'),'hr',inventory_recon.capability(b.id,'hr'),'case_manage',inventory_recon.capability(b.id,'case_manage'),'case_view',inventory_recon.capability(b.id,'case_view'),'manage',inventory_recon.capability(b.id,'manage'),
 'finance_name',f.full_name,'bod_name',d.full_name,'hr_name',h.full_name,'kay_name',k.full_name,
 'routing_ready',h.id is not null and k.id is not null and h.id<>k.id and k.id<>d.id and lower(h.status)='active' and lower(k.status)='active' and private.workflow_user_has_role(h.id,'HR Manager') and private.workflow_user_has_role(k.id,'Board of Director') and f.id is not null and d.id is not null and lower(f.status)='active' and lower(d.status)='active' and private.workflow_user_has_role(f.id,'Finance Staff') and private.workflow_user_has_role(d.id,'Board of Director')) order by b.name)
 from public.business_units b left join inventory_recon.routing rt on rt.unit=b.id left join public.hris_users f on f.id=rt.finance_id left join public.hris_users d on d.id=rt.bod_id left join public.hris_users h on h.id=rt.hr_id left join public.hris_users k on k.id=rt.kay_id
 where inventory_recon.capability(b.id,'view') or inventory_recon.capability(b.id,'upload')),'[]'));
end $$;
create or replace function inventory_recon.detail(p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r inventory_recon.reports;begin
 if not inventory_recon.read_report(p_id) then raise exception 'Report unavailable' using errcode='42501';end if;
 select * into strict r from inventory_recon.reports where id=p_id;
 return to_jsonb(r)||jsonb_build_object('can_edit',inventory_recon.edit_report(r.id),'can_review',inventory_recon.capability(r.unit,'review'),
 'can_hr',inventory_recon.capability(r.unit,'hr'),'can_kay',inventory_recon.capability(r.unit,'kay'),'can_regine',inventory_recon.capability(r.unit,'regine'),'can_case_manage',inventory_recon.capability(r.unit,'case_manage'),'can_finance',inventory_recon.capability(r.unit,'finance'),'can_bod',inventory_recon.capability(r.unit,'bod'),
 'evidence',coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at) from inventory_recon.evidence e where e.report_id=r.id and e.state='ready'),'[]'),
 'history',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'action',e.action,'reason',e.reason,'at',e.created_at,'actor',h.full_name,'snapshot',e.snapshot) order by e.id desc)
 from inventory_recon.events e join public.hris_users h on h.id=e.actor where e.report_id=r.id),'[]'));
end $$;
create or replace function inventory_recon.mutate(p_action text,p_id uuid,p_version integer,p_request uuid,p_payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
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
 values(p_id,a,p_action,coalesce(nullif(reason,''),p_action),p_request,request_payload,result,case when p_action in ('submit','finance_verify','hr_approve_charges','hr_reject_charges','approve_charges','reject_charges','revise') then snapshot else null end);
 return result;
end $$;

-- Canonical debt stays in payroll_debts; inventory owns provenance, authority and settlement events.
alter table public.payroll_debts drop constraint payroll_debts_debt_kind_check;
alter table public.payroll_debts add constraint payroll_debts_debt_kind_check check(debt_kind in('existing_loan','previous_debt','external_nte_deduction','nte_deduction','inventory_charge'));
alter table public.payroll_debts drop constraint payroll_debts_nte_shape;
alter table public.payroll_debts add constraint payroll_debts_nte_shape check(
 (debt_kind in('existing_loan','inventory_charge') and resolution_id is null and workflow_status is null and current_atd_version is null)
 or (debt_kind='nte_deduction' and resolution_id is not null and workflow_status in('Decision Issued — ATD Pending','ATD Generated — Awaiting Employee Signature','Signed — Awaiting HR Verification','HR Verified — Awaiting Finance Approval','Approved for Payroll','Blocked','Rejected','Completed') and current_atd_version is not null));
create table inventory_recon.charge_cases(
 id uuid primary key,report_id uuid not null references inventory_recon.reports(id),report_revision integer not null,
 unit uuid not null references public.business_units(id),entity text not null,employee_id uuid not null references public.hris_users(id),employee_name text not null,
 debt_id uuid not null unique references public.payroll_debts(id) deferrable initially deferred,
 initial_amount numeric(20,2) not null check(initial_amount>0),approved_amount numeric(20,2) not null check(approved_amount>=0),allocations jsonb not null,
 created_by uuid not null references public.hris_users(id),created_at timestamptz not null default now(),version integer not null default 1,
 authority_version integer not null default 0,authority_status text not null default 'Missing' check(authority_status in('Missing','Awaiting HR','Awaiting Finance','Approved','Rejected')),
 authority_reference text,signed_on date,authority_basis text,authority_terms jsonb not null default '[]',
 authority_prepared_by uuid references public.hris_users(id),authority_hr uuid references public.hris_users(id),authority_hr_at timestamptz,
 authority_finance uuid references public.hris_users(id),authority_finance_at timestamptz,
 disputed boolean not null default false,employee_response text,employee_responded_at timestamptz,
 unique(report_id,employee_id)
);
alter table public.payroll_debts add column inventory_case_id uuid unique references inventory_recon.charge_cases(id);
create table inventory_recon.recovery_claims(
 id uuid primary key,case_id uuid not null references inventory_recon.charge_cases(id),employee_id uuid not null references public.hris_users(id),
 method text not null check(method in('External payroll','Direct payment','Refund')),
 amount numeric(20,2) not null check(amount>0),paid_on date not null,cutoff date,reference text not null,line_reference text not null,
 status text not null default 'Draft' check(status in('Draft','Submitted','Returned','Rejected','Verified')),
 created_by uuid not null references public.hris_users(id),created_at timestamptz not null default now(),submitted_by uuid references public.hris_users(id),submitted_at timestamptz,
 verified_by uuid references public.hris_users(id),verified_at timestamptz,reason text,version integer not null default 1,revision integer not null default 1
);
create unique index inventory_recovery_reference on inventory_recon.recovery_claims(employee_id,method,lower(btrim(reference)),lower(btrim(line_reference))) where status not in('Rejected');
create table inventory_recon.charge_files(
 id uuid primary key default gen_random_uuid(),case_id uuid not null references inventory_recon.charge_cases(id),claim_id uuid references inventory_recon.recovery_claims(id),
 purpose text not null check(purpose in('Notice','Signed authority','Employee response','Payroll deduction line','Payroll settlement','Payment receipt','Payment settlement','Adjustment evidence')),
 revision integer not null,name text not null,path text not null unique,sha256 text not null,mime text not null,bytes integer not null,
 state text not null default 'pending' check(state in('pending','ready')),uploaded_by uuid not null references public.hris_users(id),created_at timestamptz not null default now()
);
create unique index inventory_charge_file_duplicate on inventory_recon.charge_files(case_id,coalesce(claim_id,'00000000-0000-0000-0000-000000000000'::uuid),revision,purpose,sha256);
create table inventory_recon.proof_uses(employee_id uuid not null,sha256 text not null,claim_id uuid not null references inventory_recon.recovery_claims(id),primary key(employee_id,sha256));
create table inventory_recon.charge_events(
 id uuid primary key default gen_random_uuid(),case_id uuid not null references inventory_recon.charge_cases(id),claim_id uuid unique references inventory_recon.recovery_claims(id),
 kind text not null check(kind in('Recovery','Refund','Reversal','Write-off','Waiver','Reinstate write-off','Principal revision')),
 amount numeric(20,2) not null check(amount>=0),effective_on date not null,reference text not null,actor uuid not null references public.hris_users(id),
 reverses_id uuid references inventory_recon.charge_events(id),created_at timestamptz not null default now()
);
create table inventory_recon.adjustments(
 id uuid primary key,case_id uuid not null references inventory_recon.charge_cases(id),kind text not null check(kind in('Write-off','Waiver','Reversal')),
 amount numeric(20,2) not null check(amount>0),reason text not null,target_event uuid references inventory_recon.charge_events(id),
 created_by uuid not null references public.hris_users(id),created_at timestamptz not null default now(),status text not null default 'Awaiting HR' check(status in('Awaiting HR','Awaiting final approvals','Awaiting Finance','Approved','Rejected')),
 hr_by uuid references public.hris_users(id),kay_by uuid references public.hris_users(id),regine_by uuid references public.hris_users(id),event_id uuid unique references inventory_recon.charge_events(id)
);
create table inventory_recon.accounting_postings(
 id uuid primary key default gen_random_uuid(),case_id uuid not null references inventory_recon.charge_cases(id),event_id uuid references inventory_recon.charge_events(id),
 report_revision integer not null,posting_on date not null,reference text not null,line_reference text not null,amount numeric(20,2) not null check(amount>=0),reason text not null,
 confirmed_by uuid not null references public.hris_users(id),confirmed_at timestamptz not null default now(),supersedes uuid references inventory_recon.accounting_postings(id)
);
create table inventory_recon.case_audit(
 id bigint generated always as identity primary key,case_id uuid not null references inventory_recon.charge_cases(id),actor uuid not null references public.hris_users(id),
 action text not null,reason text not null,request_id uuid not null unique,payload jsonb not null,result jsonb not null,snapshot jsonb,created_at timestamptz not null default now()
);
create index inventory_cases_scope on inventory_recon.charge_cases(unit,created_at desc);
create index inventory_cases_employee on inventory_recon.charge_cases(employee_id);
create index inventory_claims_case on inventory_recon.recovery_claims(case_id,status);
create index inventory_files_case on inventory_recon.charge_files(case_id,claim_id,revision);
create index inventory_events_case on inventory_recon.charge_events(case_id,effective_on);
create index inventory_adjustments_case on inventory_recon.adjustments(case_id,status);
create index inventory_accounting_case on inventory_recon.accounting_postings(case_id);
create unique index inventory_accounting_reference on inventory_recon.accounting_postings(lower(btrim(reference)),lower(btrim(line_reference)));
create index inventory_case_audit_case on inventory_recon.case_audit(case_id,id);

create function inventory_recon.case_read(p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from inventory_recon.charge_cases c where c.id=p_id and (c.employee_id=inventory_recon.actor() or inventory_recon.capability(c.unit,'case_view')))
$$;
create function inventory_recon.case_current(p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from inventory_recon.charge_cases c join inventory_recon.reports r on r.id=c.report_id where c.id=p_id and c.report_revision=r.submission and r.status='Finance verified' and r.charge_status='Approved' and r.hr_at is not null and r.kay_at is not null and r.bod_at is not null)
$$;
create function inventory_recon.case_totals(p_id uuid,p_asof date default null) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('recovered',coalesce(sum(case when e.kind='Recovery' then e.amount when e.kind in('Refund','Reversal') then -e.amount else 0 end),0),
 'writeoffs',coalesce(sum(case when e.kind in('Write-off','Waiver') then e.amount when e.kind='Reinstate write-off' then -e.amount else 0 end),0),
 'refunds',coalesce(sum(case when e.kind='Refund' then e.amount else 0 end),0),
 'reserved',(select coalesce(sum(amount),0) from inventory_recon.recovery_claims where case_id=p_id and status='Submitted' and method<>'Refund'),
 'refund_reserved',(select coalesce(sum(amount),0) from inventory_recon.recovery_claims where case_id=p_id and status='Submitted' and method='Refund'))
 from inventory_recon.charge_events e where e.case_id=p_id and (p_asof is null or e.effective_on<=p_asof)
$$;
create function inventory_recon.sync_case_debt(p_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare c inventory_recon.charge_cases;t jsonb;balance numeric;begin
 select * into strict c from inventory_recon.charge_cases where id=p_id for update;t:=inventory_recon.case_totals(p_id);balance:=greatest(c.approved_amount-(t->>'recovered')::numeric-(t->>'writeoffs')::numeric,0);
 update public.payroll_debts set current_balance=balance,original_amount=greatest(c.initial_amount,c.approved_amount),status=case when balance=0 then 'Completed' else 'Paused' end,
 amount_already_paid=greatest((t->>'recovered')::numeric,0),updated_by=inventory_recon.actor(),updated_at=now() where id=c.debt_id;
 update public.payroll_debt_schedule s set actual_amount=q.actual,status=case when s.status='Excluded' then s.status when q.actual>=s.scheduled_amount then 'Posted' when q.actual>0 then 'Adjusted' else 'Scheduled' end,posted_at=case when q.actual>0 then now() else null end
 from (select s.id,greatest(coalesce(sum(case when e.kind='Recovery' then e.amount when e.kind='Reversal' then -e.amount else 0 end),0),0) actual
 from public.payroll_debt_schedule s left join inventory_recon.recovery_claims x on x.case_id=p_id and x.cutoff=s.payroll_date left join inventory_recon.charge_events e on e.claim_id=x.id or (e.kind='Reversal' and e.reverses_id in(select id from inventory_recon.charge_events where claim_id=x.id)) where s.debt_id=c.debt_id group by s.id) q where s.id=q.id;
end $$;
create function inventory_recon.guard_debt() returns trigger language plpgsql security definer set search_path='' as $$
declare c inventory_recon.charge_cases;t jsonb;begin
 if tg_op='DELETE' then if old.inventory_case_id is not null then raise exception 'Inventory debts retain their audit trail';end if;return old;end if;
 if tg_op='UPDATE' and old.inventory_case_id is not null and new.inventory_case_id is distinct from old.inventory_case_id then raise exception 'Inventory provenance cannot be removed';end if;
 if new.inventory_case_id is null then if new.debt_kind='inventory_charge' then raise exception 'Inventory charge provenance is required';end if;return new;end if;
 select * into strict c from inventory_recon.charge_cases where id=new.inventory_case_id;t:=inventory_recon.case_totals(c.id);
 if new.id<>c.debt_id or new.employee_id<>c.employee_id or not exists(select 1 from public.payroll_access_scopes s where s.id=new.scope_id and s.business_unit_id=c.unit)
 or new.current_balance<>greatest(c.approved_amount-(t->>'recovered')::numeric-(t->>'writeoffs')::numeric,0)
 or new.status<>(case when new.current_balance=0 then 'Completed' else 'Paused' end)
 or new.original_amount<>greatest(c.initial_amount,c.approved_amount)
 then raise exception 'Inventory debt is controlled by verified recovery and approved adjustments; payroll activation and mark-paid shortcuts are blocked';end if;
 return new;
end $$;
create trigger inventory_canonical_debt_guard before insert or update or delete on public.payroll_debts for each row execute function inventory_recon.guard_debt();

create function inventory_recon.case_detail(p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c inventory_recon.charge_cases;d public.payroll_debts;t jsonb;own boolean;begin
 if not inventory_recon.case_read(p_id) then raise exception 'Charge unavailable' using errcode='42501';end if;
 select * into strict c from inventory_recon.charge_cases where id=p_id;select * into strict d from public.payroll_debts where id=c.debt_id;t:=inventory_recon.case_totals(p_id);own:=c.employee_id=inventory_recon.actor();
 return to_jsonb(c)||t||jsonb_build_object('record_number',d.record_number,'balance',d.current_balance,'refund_due',greatest((t->>'recovered')::numeric-c.approved_amount,0),
 'unit_name',(select name from public.business_units where id=c.unit),'current',inventory_recon.case_current(p_id),'employee_active',(select lower(status)='active' from public.hris_users where id=c.employee_id),
 'own',own,'can_manage',inventory_recon.capability(c.unit,'case_manage') and not own,'can_hr',inventory_recon.capability(c.unit,'hr') and not own,
 'can_finance',inventory_recon.capability(c.unit,'finance') and not own,'can_kay',inventory_recon.capability(c.unit,'kay') and not own,'can_regine',inventory_recon.capability(c.unit,'regine') and not own,
 'schedule',coalesce((select jsonb_agg(to_jsonb(s) order by s.sequence_no) from public.payroll_debt_schedule s where s.debt_id=c.debt_id),'[]'),
 'files',coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at) from inventory_recon.charge_files f where f.case_id=p_id and f.state='ready'),'[]'),
 'claims',coalesce((select jsonb_agg(to_jsonb(x)||jsonb_build_object('submitted_name',h.full_name,'verified_name',v.full_name) order by x.created_at desc) from inventory_recon.recovery_claims x left join public.hris_users h on h.id=x.submitted_by left join public.hris_users v on v.id=x.verified_by where x.case_id=p_id),'[]'),
 'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc) from inventory_recon.charge_events e where e.case_id=p_id),'[]'),
 'adjustments',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from inventory_recon.adjustments x where x.case_id=p_id),'[]'),
 'accounting',case when own then '[]'::jsonb else coalesce((select jsonb_agg(to_jsonb(x) order by x.confirmed_at desc) from inventory_recon.accounting_postings x where x.case_id=p_id),'[]') end,
 'history',coalesce((select jsonb_agg(jsonb_build_object('action',a.action,'reason',a.reason,'at',a.created_at,'actor',h.full_name) order by a.id desc) from inventory_recon.case_audit a join public.hris_users h on h.id=a.actor where a.case_id=p_id),'[]'));
end $$;
create function inventory_recon.charge_workspace(p_unit uuid,p_own boolean,p_from date,p_to date) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a uuid:=inventory_recon.actor();begin
 if p_from is null or p_to is null or p_to<p_from or p_to-p_from>366 then raise exception 'Choose a recovery date range of up to one year';end if;
 return jsonb_build_object('cases',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'report_id',c.report_id,'employee_name',c.employee_name,'unit',c.unit,'entity',c.entity,'approved_amount',c.approved_amount,'balance',d.current_balance,
 'accounting_status',case when exists(select 1 from inventory_recon.accounting_postings p where p.case_id=c.id and p.event_id is null and p.report_revision=c.report_revision) then 'Charge posted' else 'Awaiting accounting confirmation' end,'authority_status',c.authority_status,'disputed',c.disputed,'current',inventory_recon.case_current(c.id),'record_number',d.record_number,'created_at',c.created_at)||inventory_recon.case_totals(c.id) order by c.created_at desc)
 from inventory_recon.charge_cases c join public.payroll_debts d on d.id=c.debt_id where (p_unit is null or c.unit=p_unit) and inventory_recon.case_read(c.id) and (not p_own or c.employee_id=a)),'[]'),
 'period',jsonb_build_object('from',p_from,'to',p_to,'verified_recovery',coalesce((select sum(case when e.kind='Recovery' then e.amount when e.kind in('Reversal','Refund') then -e.amount else 0 end) from inventory_recon.charge_events e join inventory_recon.charge_cases c on c.id=e.case_id where inventory_recon.case_read(c.id) and (p_unit is null or c.unit=p_unit) and (not p_own or c.employee_id=a) and e.effective_on between p_from and p_to),0)),
 'eligible',case when p_own then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('report_id',r.id,'location',r.location,'unit',r.unit,'employee_id',x.employee_id,'employee_name',h.full_name,'amount',x.amount))
 from inventory_recon.reports r cross join lateral (select (z->>'employee_id')::uuid employee_id,sum((z->>'amount')::numeric) amount from jsonb_array_elements(r.charges) z group by z->>'employee_id') x join public.hris_users h on h.id=x.employee_id
 where r.status='Finance verified' and r.charge_status='Approved' and r.hr_at is not null and r.kay_at is not null and r.bod_at is not null and (p_unit is null or r.unit=p_unit) and inventory_recon.capability(r.unit,'case_manage')
 and not exists(select 1 from inventory_recon.charge_cases c where c.report_id=r.id and c.employee_id=x.employee_id)),'[]') end);
end $$;

create function inventory_recon.charge_file_allowed(p_path text,p_write boolean) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from inventory_recon.charge_files f join inventory_recon.charge_cases c on c.id=f.case_id where f.path=p_path and inventory_recon.case_read(c.id) and
 case when p_write then f.state='pending' and f.uploaded_by=inventory_recon.actor() and
 ((f.claim_id is null and (f.purpose in('Notice','Employee response','Adjustment evidence') or f.revision=c.authority_version and c.authority_status in('Missing','Awaiting HR','Rejected')))
 or exists(select 1 from inventory_recon.recovery_claims x where x.id=f.claim_id and x.status in('Draft','Returned') and x.revision=f.revision))
 else f.state='ready' end)
$$;

create function inventory_recon.check_claim(p_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare x inventory_recon.recovery_claims;c inventory_recon.charge_cases;d public.payroll_debts;t jsonb;reserved numeric;limit_amount numeric;begin
 select * into strict x from inventory_recon.recovery_claims where id=p_id;select * into strict c from inventory_recon.charge_cases where id=x.case_id;select * into strict d from public.payroll_debts where id=c.debt_id;t:=inventory_recon.case_totals(c.id);
 if x.paid_on>(now() at time zone 'Asia/Manila')::date then raise exception 'Future payments cannot be verified';end if;
 select coalesce(sum(amount),0) into reserved from inventory_recon.recovery_claims where case_id=c.id and status='Submitted' and id<>x.id and (method='Refund')=(x.method='Refund');
 if x.method='Refund' then limit_amount:=greatest((t->>'recovered')::numeric-c.approved_amount,0);
 else
  if not inventory_recon.case_current(c.id) or c.authority_status<>'Approved' or c.disputed or c.signed_on is null or x.paid_on<c.signed_on then raise exception 'Current final approvals and verified signed authority are required; disputed charges are on hold';end if;
  limit_amount:=d.current_balance;
  if x.method='External payroll' then
   if not exists(select 1 from public.hris_users where id=c.employee_id and lower(status)='active') then raise exception 'Exited employees require an independently evidenced direct settlement; no automatic final pay';end if;
   if x.cutoff is null or not exists(select 1 from public.payroll_debt_schedule where debt_id=c.debt_id and payroll_date=x.cutoff and status<>'Excluded' and scheduled_amount-coalesce(actual_amount,0)>=x.amount) then raise exception 'Choose an agreed cutoff with sufficient scheduled balance';end if;
   if (select coalesce(sum(amount),0) from inventory_recon.recovery_claims where case_id=c.id and cutoff=x.cutoff and status='Submitted' and id<>x.id)+x.amount>(select scheduled_amount-coalesce(actual_amount,0) from public.payroll_debt_schedule where debt_id=c.debt_id and payroll_date=x.cutoff) then raise exception 'This cutoff already has pending recovery proof';end if;
  end if;
 end if;
 if x.amount>limit_amount-reserved then raise exception 'Amount exceeds remaining balance after pending proof reservations';end if;
 if not exists(select 1 from inventory_recon.charge_files where claim_id=x.id and revision=x.revision and state='ready' and purpose=case when x.method='External payroll' then 'Payroll deduction line' else 'Payment receipt' end)
 or not exists(select 1 from inventory_recon.charge_files where claim_id=x.id and revision=x.revision and state='ready' and purpose=case when x.method='External payroll' then 'Payroll settlement' else 'Payment settlement' end) then raise exception 'Attach both the employee line or receipt and separate settlement evidence';end if;
 if (select count(distinct sha256) from inventory_recon.charge_files where claim_id=x.id and revision=x.revision and state='ready')<2 then raise exception 'Use separate transaction and settlement evidence';end if;
end $$;

create function inventory_recon.charge_action(p_action text,p_id uuid,p_version integer,p_request uuid,p_payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
#variable_conflict use_variable
declare a uuid:=inventory_recon.actor();c inventory_recon.charge_cases;r inventory_recon.reports;d public.payroll_debts;x inventory_recon.recovery_claims;f inventory_recon.charge_files;j inventory_recon.adjustments;ev inventory_recon.charge_events;prev inventory_recon.case_audit;
 t jsonb;alloc jsonb;term jsonb;result jsonb;request_payload jsonb:=jsonb_build_object('version',p_version,'payload',p_payload);reason text:=btrim(coalesce(p_payload->>'reason',''));n numeric;emp uuid;scope uuid;did uuid;rid uuid;num integer;dt date;lastdate date;remaining numeric;manager boolean;finance boolean;own boolean;begin
 if p_request is null or p_id is null or jsonb_typeof(p_payload) is distinct from 'object' or length(p_payload::text)>200000 then raise exception 'Invalid request';end if;
 perform pg_advisory_xact_lock(hashtextextended('inventory-charge-request:'||p_request,0));
 select * into prev from inventory_recon.case_audit where request_id=p_request;
 if found then
  if prev.actor<>a or prev.action<>p_action or prev.case_id<>p_id or prev.payload is distinct from request_payload then raise exception 'Request ID was reused with different data';end if;
  if not inventory_recon.case_read(p_id) then raise exception 'Charge unavailable';end if;return prev.result;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('inventory-charge:'||p_id,0));
 select * into c from inventory_recon.charge_cases where id=p_id for update;
 if p_action='create_case' then
  if c.id is not null or p_version<>0 then raise exception 'Charge already exists';end if;
  select * into strict r from inventory_recon.reports where id=(p_payload->>'report_id')::uuid for update;
  emp:=(p_payload->>'employee_id')::uuid;
  if not inventory_recon.capability(r.unit,'case_manage') or a=emp or r.status<>'Finance verified' or r.charge_status<>'Approved' or r.hr_at is null or r.kay_at is null or r.bod_at is null then raise exception 'Jed and both final approvals are required before HR opens the charge';end if;
  select jsonb_agg(z),sum((z->>'amount')::numeric) into alloc,n from jsonb_array_elements(r.charges) z where z->>'employee_id'=emp::text;
  if n is null or n<=0 then raise exception 'No approved allocation for this employee';end if;
  select id into strict scope from public.payroll_access_scopes where business_unit_id=r.unit and kind='business_unit';
  did:=coalesce(nullif(p_payload->>'existing_debt_id','')::uuid,gen_random_uuid());
  if nullif(p_payload->>'existing_debt_id','') is not null then
   select * into strict d from public.payroll_debts where id=did for update;
   if d.inventory_case_id is not null or d.employee_id<>emp or d.scope_id<>scope or d.original_amount<>n or d.current_balance<>n or d.amount_already_paid<>0 or d.debt_kind<>'nte_deduction'
   or exists(select 1 from public.payroll_debt_postings where debt_id=did) then raise exception 'Link only the same uncollected NTE obligation, employee, entity and amount; historical recoveries require reconciliation before linking';end if;
  elsif exists(select 1 from public.payroll_debts where employee_id=emp and scope_id=scope and debt_kind='nte_deduction' and status not in('Rejected','Cancelled','Completed','Paid or closed')) then
   raise exception 'An existing NTE debt must be reviewed and linked instead of creating a duplicate obligation';
  end if;
  insert into inventory_recon.charge_cases(id,report_id,report_revision,unit,entity,employee_id,employee_name,debt_id,initial_amount,approved_amount,allocations,created_by)
  values(p_id,r.id,r.submission,r.unit,r.entity,emp,(select full_name from public.hris_users where id=emp),did,n,n,alloc,a);
  if d.id is null then
   insert into public.payroll_debts(id,scope_id,employee_id,debt_kind,debt_source,original_amount,opening_balance,current_balance,issued_on,repayment_method,term_count,cutoff_count,installment,first_deduction_date,expected_final_date,status,created_by,updated_by,approved_by,approved_at,inventory_case_id)
   values(did,scope,emp,'inventory_charge','Inventory '||r.reference,n,n,n,(now() at time zone 'Asia/Manila')::date,'cutoffs',1,1,n,(now() at time zone 'Asia/Manila')::date,(now() at time zone 'Asia/Manila')::date,'Paused',a,a,case when r.kay_at>r.bod_at then r.kay_id else r.bod_id end,greatest(r.kay_at,r.bod_at),p_id);
  else update public.payroll_debts set inventory_case_id=p_id,status='Paused',approved_by=coalesce(approved_by,r.kay_id),approved_at=coalesce(approved_at,r.kay_at),updated_by=a,updated_at=now() where id=did;
  end if;
 else
  if c.id is null or not inventory_recon.case_read(p_id) then raise exception 'Charge unavailable' using errcode='42501';end if;
  if p_version is distinct from c.version then raise exception 'Charge changed. Refresh before retrying';end if;
  -- Serialize report corrections with recoveries, as well as claims within a case.
  perform 1 from inventory_recon.reports where id=c.report_id for share;
  select * into strict d from public.payroll_debts where id=c.debt_id for update;
  own:=c.employee_id=a;manager:=inventory_recon.capability(c.unit,'case_manage') and not own;finance:=inventory_recon.capability(c.unit,'finance') and not own;
  t:=inventory_recon.case_totals(p_id);
  if p_action='terms' then
   if not manager or not inventory_recon.case_current(p_id) or c.disputed then raise exception 'HR management and current final approvals required';end if;
   if exists(select 1 from inventory_recon.recovery_claims where case_id=p_id and status='Submitted') then raise exception 'Resolve pending recovery proof before changing terms';end if;
   if length(btrim(coalesce(p_payload->>'reference','')))<3 or length(btrim(coalesce(p_payload->>'basis','')))<10 or (p_payload->>'signed_on')::date>(now() at time zone 'Asia/Manila')::date or nullif(p_payload->>'signed_on','') is null then raise exception 'Record the signed date, reference and authority basis';end if;
   if jsonb_typeof(p_payload->'terms') is distinct from 'array' or jsonb_array_length(p_payload->'terms') not between 1 and 120 then raise exception 'Provide 1 to 120 agreed installments';end if;
   n:=0;lastdate:=null;
   for term in select * from jsonb_array_elements(p_payload->'terms') loop
    dt:=(term->>'date')::date;remaining:=(term->>'amount')::numeric;
    if dt is null or dt<(p_payload->>'signed_on')::date or remaining is null or remaining<=0 or remaining<>round(remaining,2) or (lastdate is not null and dt<=lastdate) then raise exception 'Use increasing dates and positive two-decimal amounts';end if;
    if exists(select 1 from public.payroll_debt_schedule where debt_id=c.debt_id and payroll_date=dt and coalesce(actual_amount,0)>0) then raise exception 'Retain posted cutoffs and schedule remaining amounts on new dates';end if;
    n:=n+remaining;lastdate:=dt;
   end loop;
   if n<>d.current_balance then raise exception 'Agreed installments must equal the current remaining balance';end if;
   update inventory_recon.charge_cases set authority_version=authority_version+1,authority_status='Missing',authority_reference=btrim(p_payload->>'reference'),signed_on=(p_payload->>'signed_on')::date,authority_basis=btrim(p_payload->>'basis'),authority_terms=p_payload->'terms',authority_prepared_by=a,authority_hr=null,authority_hr_at=null,authority_finance=null,authority_finance_at=null where id=p_id;
   delete from public.payroll_debt_schedule where debt_id=c.debt_id and coalesce(actual_amount,0)=0;
   select coalesce(max(sequence_no),0) into num from public.payroll_debt_schedule where debt_id=c.debt_id;remaining:=d.current_balance;
   for term in select * from jsonb_array_elements(p_payload->'terms') loop
    num:=num+1;remaining:=remaining-(term->>'amount')::numeric;
    insert into public.payroll_debt_schedule(debt_id,sequence_no,payroll_date,scheduled_amount,balance_after,status) values(c.debt_id,num,(term->>'date')::date,(term->>'amount')::numeric,remaining,'Scheduled');
   end loop;
   update public.payroll_debts set authority_reference=btrim(p_payload->>'reference'),signed_on=(p_payload->>'signed_on')::date,schedule_version=schedule_version+1,first_deduction_date=(p_payload->'terms'->0->>'date')::date,expected_final_date=lastdate,installment=(p_payload->'terms'->0->>'amount')::numeric,updated_by=a,updated_at=now() where id=c.debt_id;
  elsif p_action in('authority_submit','authority_hr','authority_finance','authority_return') then
   if not inventory_recon.case_current(p_id) or c.disputed or length(reason)<10 then raise exception 'Current charge approval and a review reason are required';end if;
   if p_action='authority_submit' then
    if not manager or c.authority_status not in('Missing','Rejected') or c.authority_version=0 then raise exception 'Prepare signed authority and terms first';end if;
    if not exists(select 1 from inventory_recon.charge_files where case_id=p_id and claim_id is null and purpose='Signed authority' and revision=c.authority_version and state='ready') or not exists(select 1 from inventory_recon.charge_files where case_id=p_id and purpose='Notice' and state='ready') then raise exception 'Attach the employee notice and signed authority';end if;
    update inventory_recon.charge_cases set authority_status='Awaiting HR' where id=p_id;
   elsif p_action='authority_hr' then
    if own or not inventory_recon.capability(c.unit,'hr') or c.authority_status<>'Awaiting HR' or coalesce((p_payload->>'checked')::boolean,false) is not true then raise exception 'Jed must verify the basis, employee response, signed authority and agreed schedule';end if;
    update inventory_recon.charge_cases set authority_status='Awaiting Finance',authority_hr=a,authority_hr_at=now() where id=p_id;
   elsif p_action='authority_finance' then
    if not finance or c.authority_status<>'Awaiting Finance' or a=c.authority_prepared_by or a=c.authority_hr or coalesce((p_payload->>'checked')::boolean,false) is not true or exists(select 1 from inventory_recon.charge_files where case_id=p_id and revision=c.authority_version and purpose='Signed authority' and uploaded_by=a) then raise exception 'Independent assigned Finance must review signed authority and terms';end if;
    update inventory_recon.charge_cases set authority_status='Approved',authority_finance=a,authority_finance_at=now() where id=p_id;
   else
    if not finance and not (inventory_recon.capability(c.unit,'hr') and not own) then raise exception 'Assigned reviewer required';end if;
    if c.authority_status not in('Awaiting HR','Awaiting Finance') then raise exception 'Only pending authority can be returned';end if;
    update inventory_recon.charge_cases set authority_status='Rejected',authority_hr=null,authority_hr_at=null,authority_finance=null,authority_finance_at=null where id=p_id;
   end if;
  elsif p_action in('respond','resolve_dispute') then
   if length(reason)<10 or length(reason)>5000 then raise exception 'Describe the employee response or resolution';end if;
   if p_action='respond' then
    if not own then raise exception 'Employees submit their own response';end if;
    update inventory_recon.charge_cases set employee_response=reason,employee_responded_at=now(),disputed=disputed or coalesce((p_payload->>'disputed')::boolean,false) where id=p_id;
   else
    if own or not inventory_recon.capability(c.unit,'hr') or not c.disputed then raise exception 'Jed must review the open dispute';end if;
    update inventory_recon.charge_cases set disputed=false,authority_status='Missing',authority_version=authority_version+1,authority_hr=null,authority_hr_at=null,authority_finance=null,authority_finance_at=null where id=p_id;
   end if;
  elsif p_action='reserve_file' then
   if not (own or manager or finance) then raise exception 'Document access required';end if;
   rid:=nullif(p_payload->>'claim_id','')::uuid;
   if rid is not null then
    select * into strict x from inventory_recon.recovery_claims where id=rid and case_id=p_id;
    if x.status not in('Draft','Returned') or (own and x.created_by<>a) or p_payload->>'purpose' not in('Payroll deduction line','Payroll settlement','Payment receipt','Payment settlement') then raise exception 'Only editable claim evidence may be uploaded';end if;num:=x.revision;
   else
    if p_payload->>'purpose' not in('Notice','Signed authority','Employee response','Adjustment evidence') or (own and p_payload->>'purpose' not in('Signed authority','Employee response')) then raise exception 'Document purpose is not allowed';end if;
    if p_payload->>'purpose'='Signed authority' and (c.authority_version=0 or c.authority_status not in('Missing','Rejected')) then raise exception 'Prepare editable authority terms first';end if;num:=c.authority_version;
   end if;
   if coalesce(p_payload->>'sha256','') !~ '^[a-f0-9]{64}$' or coalesce(p_payload->>'name','') !~* '\.(pdf|png|jpe?g|csv|xlsx)$' or length(p_payload->>'name')>180 or coalesce((p_payload->>'bytes')::integer,0) not between 1 and 10485760 or coalesce(p_payload->>'mime','') not in('application/pdf','image/png','image/jpeg','text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') then raise exception 'Use a supported document of at most 10 MB';end if;
   select * into f from inventory_recon.charge_files where case_id=p_id and claim_id is not distinct from rid and revision=num and purpose=p_payload->>'purpose' and sha256=p_payload->>'sha256';
   if f.id is not null and f.state='ready' then raise exception 'This evidence is already attached';end if;
   if f.id is null then
    insert into inventory_recon.charge_files(case_id,claim_id,purpose,revision,name,path,sha256,mime,bytes,uploaded_by) values(p_id,rid,p_payload->>'purpose',num,p_payload->>'name',c.unit||'/'||p_id||'/'||gen_random_uuid(),p_payload->>'sha256',p_payload->>'mime',(p_payload->>'bytes')::integer,a) returning * into f;
   end if;result:=jsonb_build_object('id',f.id,'path',f.path,'version',c.version);
  elsif p_action='finish_file' then
   select * into strict f from inventory_recon.charge_files where id=(p_payload->>'file_id')::uuid and case_id=p_id;
   if not inventory_recon.charge_file_allowed(f.path,true) then raise exception 'Document is no longer editable';end if;
   if not exists(select 1 from storage.objects where bucket_id='inventory-charge-private' and name=f.path and (metadata->>'size')::bigint=f.bytes) then raise exception 'Uploaded document is missing or incomplete';end if;
   update inventory_recon.charge_files set state='ready' where id=f.id;
  elsif p_action='claim_save' then
   if not (own or manager or finance) then raise exception 'Charge case access required';end if;
   rid:=(p_payload->>'claim_id')::uuid;select * into x from inventory_recon.recovery_claims where id=rid for update;
   if x.id is not null and (x.case_id<>p_id or x.status not in('Draft','Returned') or (own and x.created_by<>a)) then raise exception 'Verified or submitted claims cannot be edited';end if;
   n:=(p_payload->>'amount')::numeric;dt:=(p_payload->>'paid_on')::date;
   if rid is null or n is null or n<=0 or n<>round(n,2) or n>999999999 or dt is null or dt>(now() at time zone 'Asia/Manila')::date or length(btrim(coalesce(p_payload->>'reference','')))<3 or length(btrim(coalesce(p_payload->>'line_reference','')))<1 or p_payload->>'method' not in('External payroll','Direct payment','Refund') then raise exception 'Enter the actual amount, date, transaction reference and employee line reference';end if;
   insert into inventory_recon.recovery_claims(id,case_id,employee_id,method,amount,paid_on,cutoff,reference,line_reference,created_by)
   values(rid,p_id,c.employee_id,p_payload->>'method',n,dt,case when p_payload->>'method'='External payroll' then nullif(p_payload->>'cutoff','')::date else null end,btrim(p_payload->>'reference'),btrim(p_payload->>'line_reference'),a)
   on conflict(id) do update set method=excluded.method,amount=excluded.amount,paid_on=excluded.paid_on,cutoff=excluded.cutoff,reference=excluded.reference,line_reference=excluded.line_reference,status='Draft',revision=inventory_recon.recovery_claims.revision+1,version=inventory_recon.recovery_claims.version+1;
   result:=jsonb_build_object('claim_id',rid);
  elsif p_action in('claim_submit','claim_verify','claim_return','claim_reject') then
   select * into strict x from inventory_recon.recovery_claims where id=(p_payload->>'claim_id')::uuid and case_id=p_id for update;
   if p_action='claim_submit' then
    if x.status not in('Draft','Returned') or not (manager or finance or (own and x.created_by=a)) then raise exception 'Only editable claims can be submitted';end if;
    perform inventory_recon.check_claim(x.id);
    insert into inventory_recon.proof_uses(employee_id,sha256,claim_id) select c.employee_id,sha256,x.id from inventory_recon.charge_files where claim_id=x.id and revision=x.revision and state='ready' and purpose in('Payroll deduction line','Payment receipt');
    update inventory_recon.recovery_claims set status='Submitted',submitted_by=a,submitted_at=now(),reason=null where id=x.id;
   else
    if not finance or x.status<>'Submitted' or length(reason)<10 then raise exception 'Assigned Finance must review submitted proof with a reason';end if;
    if p_action='claim_verify' then
     if a=x.created_by or a=x.submitted_by or exists(select 1 from inventory_recon.charge_files where claim_id=x.id and revision=x.revision and uploaded_by=a) or coalesce((p_payload->>'checked')::boolean,false) is not true then raise exception 'Finance verifier must be independent of the proof preparer and confirm actual settlement';end if;
     perform inventory_recon.check_claim(x.id);
     insert into inventory_recon.charge_events(case_id,claim_id,kind,amount,effective_on,reference,actor) values(p_id,x.id,case when x.method='Refund' then 'Refund' else 'Recovery' end,x.amount,x.paid_on,x.reference||' / '||x.line_reference,a);
     update inventory_recon.recovery_claims set status='Verified',verified_by=a,verified_at=now(),reason=reason where id=x.id;
     perform inventory_recon.sync_case_debt(p_id);
    else
     update inventory_recon.recovery_claims set status=case when p_action='claim_return' then 'Returned' else 'Rejected' end,reason=reason where id=x.id;
     delete from inventory_recon.proof_uses where claim_id=x.id;
    end if;
   end if;
  elsif p_action='accounting_confirm' then
   if not finance or length(reason)<10 or length(btrim(coalesce(p_payload->>'reference','')))<3 or length(btrim(coalesce(p_payload->>'line_reference','')))<1 or nullif(p_payload->>'posting_on','') is null or (p_payload->>'posting_on')::date>(now() at time zone 'Asia/Manila')::date or coalesce((p_payload->>'checked')::boolean,false) is not true then raise exception 'Finance must confirm the accounting entry, date, reference and employee line';end if;
   rid:=nullif(p_payload->>'event_id','')::uuid;
   if rid is not null then select * into strict ev from inventory_recon.charge_events where id=rid and case_id=p_id;n:=ev.amount;
   else if not inventory_recon.case_current(p_id) then raise exception 'Current approved liability required';end if;n:=c.approved_amount;end if;
   if exists(select 1 from inventory_recon.accounting_postings where lower(reference)=lower(btrim(p_payload->>'reference')) and lower(line_reference)=lower(btrim(p_payload->>'line_reference'))) then raise exception 'This accounting reference and line are already recorded';end if;
   select id into did from inventory_recon.accounting_postings where case_id=p_id and event_id is not distinct from rid and report_revision=c.report_revision order by confirmed_at desc limit 1;
   insert into inventory_recon.accounting_postings(case_id,event_id,report_revision,posting_on,reference,line_reference,amount,reason,confirmed_by,supersedes) values(p_id,rid,c.report_revision,(p_payload->>'posting_on')::date,btrim(p_payload->>'reference'),btrim(p_payload->>'line_reference'),n,reason,a,did);
  elsif p_action='request_adjustment' then
   if not (manager or finance) or length(reason)<10 then raise exception 'A documented adjustment reason is required';end if;
   n:=(p_payload->>'amount')::numeric;
   if n is null or n<=0 or n<>round(n,2) or p_payload->>'kind' not in('Write-off','Waiver','Reversal') then raise exception 'Choose a positive adjustment amount and kind';end if;
   if not exists(select 1 from inventory_recon.charge_files where case_id=p_id and purpose='Adjustment evidence' and state='ready') then raise exception 'Attach adjustment evidence first';end if;
   rid:=nullif(p_payload->>'target_event','')::uuid;
   if p_payload->>'kind'='Reversal' then select * into strict ev from inventory_recon.charge_events where id=rid and case_id=p_id and kind='Recovery';if n>ev.amount then raise exception 'Reversal exceeds the recovery';end if;
   elsif n>d.current_balance-(t->>'reserved')::numeric or not inventory_recon.case_current(p_id) then raise exception 'Adjustment exceeds unreserved balance or needs current approvals';end if;
   insert into inventory_recon.adjustments(id,case_id,kind,amount,reason,target_event,created_by,status) values(gen_random_uuid(),p_id,p_payload->>'kind',n,reason,rid,a,case when p_payload->>'kind'='Reversal' then 'Awaiting Finance' else 'Awaiting HR' end);
  elsif p_action in('adjustment_hr','adjustment_final','adjustment_finance','adjustment_reject') then
   select * into strict j from inventory_recon.adjustments where id=(p_payload->>'adjustment_id')::uuid and case_id=p_id for update;
   if own or length(reason)<10 or j.status in('Approved','Rejected') then raise exception 'A pending adjustment and decision reason are required';end if;
   if p_action='adjustment_reject' then
    if not (finance or inventory_recon.capability(c.unit,'hr') or inventory_recon.capability(c.unit,'bod')) then raise exception 'Assigned approver required';end if;
    update inventory_recon.adjustments set status='Rejected' where id=j.id;
   elsif p_action='adjustment_hr' then
    if not inventory_recon.capability(c.unit,'hr') or j.status<>'Awaiting HR' then raise exception 'Jed approves adjustments first';end if;
    update inventory_recon.adjustments set hr_by=a,status='Awaiting final approvals' where id=j.id;
   elsif p_action='adjustment_final' then
    if not inventory_recon.capability(c.unit,'bod') or j.status<>'Awaiting final approvals' or a=j.created_by or a=j.hr_by or not inventory_recon.case_current(p_id) then raise exception 'Independent Kay and Regine approvals are required';end if;
    if (inventory_recon.capability(c.unit,'kay') and j.kay_by is not null) or (inventory_recon.capability(c.unit,'regine') and j.regine_by is not null) then raise exception 'Your decision is already recorded';end if;
    update inventory_recon.adjustments set kay_by=case when inventory_recon.capability(c.unit,'kay') then a else kay_by end,regine_by=case when inventory_recon.capability(c.unit,'regine') then a else regine_by end where id=j.id returning * into j;
    if j.kay_by is not null and j.regine_by is not null then
     if j.amount>d.current_balance-(t->>'reserved')::numeric then raise exception 'Adjustment exceeds the unreserved balance';end if;
     insert into inventory_recon.charge_events(case_id,kind,amount,effective_on,reference,actor) values(p_id,j.kind,j.amount,(now() at time zone 'Asia/Manila')::date,j.reason,a) returning id into rid;
     update inventory_recon.adjustments set status='Approved',event_id=rid where id=j.id;perform inventory_recon.sync_case_debt(p_id);
    end if;
   else
    if not finance or j.status<>'Awaiting Finance' or j.kind<>'Reversal' or a=j.created_by then raise exception 'Independent Finance must approve a recovery reversal';end if;
    select * into strict ev from inventory_recon.charge_events where id=j.target_event and case_id=p_id and kind='Recovery';
    if j.amount>ev.amount-(select coalesce(sum(amount),0) from inventory_recon.charge_events where reverses_id=ev.id) or j.amount>(t->>'recovered')::numeric then raise exception 'Reversal exceeds unreversed recovered money';end if;
    insert into inventory_recon.charge_events(case_id,kind,amount,effective_on,reference,actor,reverses_id) values(p_id,'Reversal',j.amount,(now() at time zone 'Asia/Manila')::date,reason,a,ev.id) returning id into rid;
    update inventory_recon.adjustments set status='Approved',event_id=rid where id=j.id;perform inventory_recon.sync_case_debt(p_id);
   end if;
  elsif p_action='adopt_revision' then
   select * into strict r from inventory_recon.reports where id=c.report_id;
   if not manager or r.submission<=c.report_revision or r.status<>'Finance verified' or r.charge_status not in('Approved','Not proposed') or (r.proposed>0 and (r.hr_at is null or r.kay_at is null or r.bod_at is null)) or length(reason)<10 then raise exception 'A newly approved corrected report and reconciliation reason are required';end if;
   select coalesce(jsonb_agg(z),'[]'),coalesce(sum((z->>'amount')::numeric),0) into alloc,n from jsonb_array_elements(r.charges) z where z->>'employee_id'=c.employee_id::text;
   -- Reductions to zero still require all three charge decision makers, never automatic write-offs.
   if r.hr_at is null or r.kay_at is null or r.bod_at is null then raise exception 'A corrected charge allocation must be approved by Jed, Kay and Regine, including removal of liability';end if;
   update inventory_recon.recovery_claims set status='Returned',reason='Corrected report requires updated authority and proof review' where case_id=p_id and status='Submitted';
   delete from inventory_recon.proof_uses where claim_id in(select id from inventory_recon.recovery_claims where case_id=p_id and status='Returned');
   update inventory_recon.charge_cases set report_revision=r.submission,approved_amount=n,allocations=alloc,authority_status='Missing',authority_version=authority_version+1,authority_hr=null,authority_hr_at=null,authority_finance=null,authority_finance_at=null where id=p_id;
   insert into inventory_recon.charge_events(case_id,kind,amount,effective_on,reference,actor) values(p_id,'Principal revision',n,(now() at time zone 'Asia/Manila')::date,reason,a);
   remaining:=greatest((t->>'writeoffs')::numeric-greatest(n-(t->>'recovered')::numeric,0),0);
   if remaining>0 then insert into inventory_recon.charge_events(case_id,kind,amount,effective_on,reference,actor) values(p_id,'Reinstate write-off',remaining,(now() at time zone 'Asia/Manila')::date,'Reconcile approved principal revision',a);end if;
   perform inventory_recon.sync_case_debt(p_id);
  elsif p_action='defer_cutoff' then
   if not manager or length(reason)<10 then raise exception 'HR records the reason for a skipped or deferred installment';end if;
   dt:=(p_payload->>'cutoff')::date;
   if exists(select 1 from inventory_recon.recovery_claims where case_id=p_id and cutoff=dt and status='Submitted') then raise exception 'Resolve pending cutoff evidence first';end if;
   update public.payroll_debt_schedule set status='Excluded',excluded_reason=reason where debt_id=c.debt_id and payroll_date=dt and coalesce(actual_amount,0)=0 and status<>'Excluded';
   if not found then raise exception 'Only an uncollected cutoff may be deferred';end if;
   update inventory_recon.charge_cases set authority_status='Missing',authority_version=authority_version+1,authority_hr=null,authority_hr_at=null,authority_finance=null,authority_finance_at=null where id=p_id;
  else raise exception 'Unknown charge action';end if;
 end if;
 if p_action not in('reserve_file','finish_file','create_case') then update inventory_recon.charge_cases set version=version+1 where id=p_id;end if;
 select * into strict c from inventory_recon.charge_cases where id=p_id;
 result:=coalesce(result,'{}')||jsonb_build_object('id',coalesce(result->>'id',p_id::text),'version',c.version);
 insert into inventory_recon.case_audit(case_id,actor,action,reason,request_id,payload,result,snapshot) values(p_id,a,p_action,coalesce(nullif(reason,''),p_action),p_request,request_payload,result,to_jsonb(c)||inventory_recon.case_totals(p_id));
 return result;
end $$;

-- Old payroll and NTE actions cannot rewrite an inventory obligation or its schedule.
alter function public.act_on_payroll_debt(uuid,text,text,jsonb) rename to inventory_legacy_act_on_payroll_debt;
revoke all on function public.inventory_legacy_act_on_payroll_debt(uuid,text,text,jsonb) from public,anon,authenticated;
create function public.act_on_payroll_debt(p_id uuid,p_action text,p_reason text,p_payload jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$begin
 if exists(select 1 from public.payroll_debts where id=p_id and inventory_case_id is not null) then raise exception 'Use Inventory Recon for manual recovery, authority and adjustments. Mark paid and automatic payroll are disabled';end if;
 return public.inventory_legacy_act_on_payroll_debt(p_id,p_action,p_reason,p_payload);end $$;
alter function public.generate_nte_authority_to_deduct(uuid,text,integer,date,text) rename to inventory_legacy_generate_nte_atd;
revoke all on function public.inventory_legacy_generate_nte_atd(uuid,text,integer,date,text) from public,anon,authenticated;
create function public.generate_nte_authority_to_deduct(p_nte_id uuid,p_method text,p_term integer,p_first date,p_reason text) returns jsonb language plpgsql security definer set search_path='' as $$begin
 if exists(select 1 from public.payroll_debts d join public.resolutions r on r.id=d.resolution_id where r.nte_id=p_nte_id and d.inventory_case_id is not null) then raise exception 'This NTE debt is linked to Inventory Recon. Use its signed authority and manual recovery workflow';end if;
 return public.inventory_legacy_generate_nte_atd(p_nte_id,p_method,p_term,p_first,p_reason);end $$;
alter function public.act_on_nte_deduction(uuid,text,text,jsonb) rename to inventory_legacy_act_on_nte_deduction;
revoke all on function public.inventory_legacy_act_on_nte_deduction(uuid,text,text,jsonb) from public,anon,authenticated;
create function public.act_on_nte_deduction(p_nte_id uuid,p_action text,p_reason text default null,p_payload jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$begin
 if exists(select 1 from public.payroll_debts d join public.resolutions r on r.id=d.resolution_id where r.nte_id=p_nte_id and d.inventory_case_id is not null) then raise exception 'This NTE debt uses Inventory Recon manual recovery';end if;
 return public.inventory_legacy_act_on_nte_deduction(p_nte_id,p_action,p_reason,p_payload);end $$;
alter function private.payroll_debt_view(uuid) rename to inventory_legacy_debt_view;
create function private.payroll_debt_view(p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v jsonb;c uuid;begin
 v:=private.inventory_legacy_debt_view(p_id);c:=nullif(v->>'inventory_case_id','')::uuid;
 if c is not null then
  -- The legacy Loans register retains its existing scope rules; detailed employee evidence stays in the restricted case.
  v:=v||jsonb_build_object('totalPaid',inventory_recon.case_totals(c)->'recovered','inventoryWriteoffs',inventory_recon.case_totals(c)->'writeoffs','manualRecovery',true,'nextDeductionDate',null,'documents','[]'::jsonb);
 end if;return v;
end $$;
revoke all on function public.act_on_payroll_debt(uuid,text,text,jsonb),public.generate_nte_authority_to_deduct(uuid,text,integer,date,text),public.act_on_nte_deduction(uuid,text,text,jsonb),private.payroll_debt_view(uuid) from public,anon;
grant execute on function public.act_on_payroll_debt(uuid,text,text,jsonb),public.generate_nte_authority_to_deduct(uuid,text,integer,date,text),public.act_on_nte_deduction(uuid,text,text,jsonb) to authenticated;

create or replace function inventory_recon.inbox() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a uuid:=inventory_recon.actor();v jsonb;w jsonb;begin
 select coalesce(jsonb_agg(to_jsonb(q) order by q.updated_at),'[]') into v from (
 select r.id,r.unit,b.name unit_name,r.location,r.period_start,r.period_end,r.status,r.charge_status,r.proposed,r.confirmed,r.updated_at
 from inventory_recon.reports r join public.business_units b on b.id=r.unit where
 (r.status='Submitted' and inventory_recon.capability(r.unit,'review')) or (r.status='Operations reviewed' and inventory_recon.capability(r.unit,'finance'))
 or (r.charge_status='Awaiting HR' and inventory_recon.capability(r.unit,'hr'))
 or (r.charge_status='Awaiting final approvals' and ((r.kay_at is null and inventory_recon.capability(r.unit,'kay')) or (r.bod_at is null and inventory_recon.capability(r.unit,'regine'))))
 ) q;
 select coalesce(jsonb_agg(to_jsonb(q)),'[]') into w from (
 select c.id,c.unit,c.employee_name,d.record_number,c.authority_status,d.current_balance balance,
 case when c.authority_status='Awaiting HR' then 'Review signed authority · HR' when c.authority_status='Awaiting Finance' then 'Verify signed authority · Finance' else 'Recovery / accounting / adjustment review' end task
 from inventory_recon.charge_cases c join public.payroll_debts d on d.id=c.debt_id where c.employee_id<>a and inventory_recon.case_read(c.id) and (
 (c.authority_status='Awaiting HR' and inventory_recon.capability(c.unit,'hr')) or (c.authority_status='Awaiting Finance' and inventory_recon.capability(c.unit,'finance'))
 or (inventory_recon.capability(c.unit,'finance') and (exists(select 1 from inventory_recon.recovery_claims x where x.case_id=c.id and x.status='Submitted') or (inventory_recon.case_current(c.id) and not exists(select 1 from inventory_recon.accounting_postings p where p.case_id=c.id and p.event_id is null and p.report_revision=c.report_revision)) or exists(select 1 from inventory_recon.charge_events e where e.case_id=c.id and not exists(select 1 from inventory_recon.accounting_postings p where p.event_id=e.id))))
 or exists(select 1 from inventory_recon.adjustments x where x.case_id=c.id and ((x.status='Awaiting HR' and inventory_recon.capability(c.unit,'hr')) or (x.status='Awaiting Finance' and inventory_recon.capability(c.unit,'finance')) or (x.status='Awaiting final approvals' and ((x.kay_by is null and inventory_recon.capability(c.unit,'kay')) or (x.regine_by is null and inventory_recon.capability(c.unit,'regine')))))))
 ) q;
 return jsonb_build_object('reports',v,'charges',w,'total',jsonb_array_length(v)+jsonb_array_length(w));
end $$;

create trigger inventory_charge_events_immutable before update or delete on inventory_recon.charge_events for each row execute function inventory_recon.immutable();
create trigger inventory_case_audit_immutable before update or delete on inventory_recon.case_audit for each row execute function inventory_recon.immutable();
create trigger inventory_accounting_immutable before update or delete on inventory_recon.accounting_postings for each row execute function inventory_recon.immutable();
alter table inventory_recon.charge_cases enable row level security;
alter table inventory_recon.recovery_claims enable row level security;
alter table inventory_recon.charge_files enable row level security;
alter table inventory_recon.proof_uses enable row level security;
alter table inventory_recon.charge_events enable row level security;
alter table inventory_recon.adjustments enable row level security;
alter table inventory_recon.accounting_postings enable row level security;
alter table inventory_recon.case_audit enable row level security;
revoke all on all tables in schema inventory_recon from public,anon,authenticated;
revoke all on all sequences in schema inventory_recon from public,anon,authenticated;
revoke all on all functions in schema inventory_recon from public,anon,authenticated;
grant execute on function inventory_recon.access(),inventory_recon.inbox(),inventory_recon.workspace(uuid,date,date),inventory_recon.detail(uuid),inventory_recon.mutate(text,uuid,integer,uuid,jsonb),inventory_recon.file_allowed(text,boolean),inventory_recon.charge_file_allowed(text,boolean),inventory_recon.charge_workspace(uuid,boolean,date,date),inventory_recon.case_detail(uuid),inventory_recon.charge_action(text,uuid,integer,uuid,jsonb) to authenticated;
create function public.inventory_charge_workspace(p_unit uuid,p_own boolean,p_from date,p_to date) returns jsonb language sql stable security invoker set search_path='' as $$select inventory_recon.charge_workspace(p_unit,p_own,p_from,p_to)$$;
create function public.inventory_charge_detail(p_id uuid) returns jsonb language sql stable security invoker set search_path='' as $$select inventory_recon.case_detail(p_id)$$;
create function public.inventory_charge_action(p_action text,p_id uuid,p_version integer,p_request uuid,p_payload jsonb) returns jsonb language sql security invoker set search_path='' as $$select inventory_recon.charge_action(p_action,p_id,p_version,p_request,p_payload)$$;
revoke all on function public.inventory_charge_workspace(uuid,boolean,date,date),public.inventory_charge_detail(uuid),public.inventory_charge_action(text,uuid,integer,uuid,jsonb) from public,anon;
grant execute on function public.inventory_charge_workspace(uuid,boolean,date,date),public.inventory_charge_detail(uuid),public.inventory_charge_action(text,uuid,integer,uuid,jsonb) to authenticated;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('inventory-charge-private','inventory-charge-private',false,10485760,array['application/pdf','image/png','image/jpeg','text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
create policy inventory_charge_boundary_read on storage.objects as restrictive for select to public using(bucket_id<>'inventory-charge-private' or (auth.uid() is not null and inventory_recon.charge_file_allowed(name,false)));
create policy inventory_charge_boundary_insert on storage.objects as restrictive for insert to public with check(bucket_id<>'inventory-charge-private' or (auth.uid() is not null and inventory_recon.charge_file_allowed(name,true)));
create policy inventory_charge_boundary_update on storage.objects as restrictive for update to public using(bucket_id<>'inventory-charge-private') with check(bucket_id<>'inventory-charge-private');
create policy inventory_charge_boundary_delete on storage.objects as restrictive for delete to public using(bucket_id<>'inventory-charge-private');
create policy inventory_charge_read on storage.objects for select to authenticated using(bucket_id='inventory-charge-private' and inventory_recon.charge_file_allowed(name,false));
create policy inventory_charge_insert on storage.objects for insert to authenticated with check(bucket_id='inventory-charge-private' and inventory_recon.charge_file_allowed(name,true));

notify pgrst, 'reload schema';
