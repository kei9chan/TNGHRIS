create table private.nod_memo_comments(
  resolution_id uuid not null references public.resolutions(id) on delete cascade,
  approver text not null, recorded_at timestamptz not null, comment text not null,
  primary key(resolution_id,approver,recorded_at)
);
alter table private.nod_memo_comments enable row level security;
revoke all on private.nod_memo_comments from public,anon,authenticated;

-- Immutable employee copies and annex files are separate from the editable draft.
insert into storage.buckets(id,name,public) values('nod-memos','nod-memos',false)
on conflict(id) do nothing;

create function private.nod_signers(p_nte_id uuid) returns table(id uuid,name text,title text)
language sql stable set search_path='' as $$
  select u.id,u.full_name,coalesce(nullif(u.position,''),u.role) from public.hris_users u
  join public.ntes n on n.id=p_nte_id join public.resolutions d on d.nte_id=n.id
  where u.id<>n.recipient_employee_id and lower(u.status)='active' and (
    exists(select 1 from public.user_roles ur where ur.user_id=u.id and ur.is_active and ur.role_id in ('HR Manager','Board of Director'))
    or exists(select 1 from jsonb_array_elements(d.approver_steps) s where s->>'userId'=u.id::text)
  ) order by u.full_name
$$;
revoke all on function private.nod_signers(uuid) from public,anon,authenticated;

create function public.nod_memo_context(p_nte_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare n public.ntes; u public.hris_users; ir public.incident_reports; receipt private.nte_receipts; issued timestamptz; unit text;
begin
  if auth.uid() is null or not private.can_view_nte(p_nte_id) or not private.can_issue_nte() then raise exception 'HR case access required' using errcode='42501';end if;
  select * into strict n from public.ntes where id=p_nte_id;
  if n.recipient_employee_id=public.current_hris_user_id() then raise exception 'HR case access required' using errcode='42501';end if;
  select * into u from public.hris_users where id=n.recipient_employee_id;
  select * into ir from public.incident_reports where id=n.incident_report_id;
  select * into receipt from private.nte_receipts where nte_id=n.id;
  select max((h->>'timestamp')::timestamptz) into issued from jsonb_array_elements(n.workflow_history) h where h->>'newStatus'='Issued';
  select coalesce(issued,(select created_at from private.nte_email_deliveries where event_key=n.id||':issued:'||coalesce(n.approval_version,1))) into issued;
  select coalesce((select name from public.business_units where id=u.business_unit_id),u.business_unit) into unit;
  return jsonb_build_object('actorId',public.current_hris_user_id(),'name',coalesce(n.recipient_name_snapshot,u.full_name),'position',u.position,'unit',unit,
    'number',n.nte_number,'irNumber',ir.case_number,'category',ir.category,'details',n.details,'issued',issued,
    'service',receipt.received_at,'method',receipt.method,'response',n.employee_response,'responded',n.response_date,
    'nonSubmission',case when receipt.closed_at>=receipt.deadline_exclusive and now()>=receipt.deadline_exclusive
      and n.response_date is null and nullif(trim(n.employee_response),'') is null then receipt.non_submission_notice end,
    'deadline',receipt.deadline_exclusive,'responseFile',receipt.response_attachment,'body',n.body,
    'logo',(select logo_url from public.feedback_templates where id=n.template_id),
    'reviewNotes',coalesce((select jsonb_agg(jsonb_build_object('at',a.recorded_at,'text',a.comment) order by a.recorded_at desc)
      from private.nod_memo_comments a join public.resolutions r on r.id=a.resolution_id where r.nte_id=n.id),'[]'),
    'signers',coalesce((select jsonb_agg(to_jsonb(s)) from private.nod_signers(n.id) s),'[]'),
    'prior',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'ref',coalesce(d.document_reference,p.nte_number),'date',d.decision_date,'outcome',d.resolution_type) order by d.decision_date desc)
      from public.resolutions d join public.ntes p on p.id=d.nte_id where d.employee_id=n.recipient_employee_id and d.nte_id<>n.id
      and d.status in ('Issued','Pending Acknowledgement','Acknowledged') and d.resolution_type not in ('CaseDismissed','Undetermined') and d.decision_date<=now() and private.can_view_nte(d.nte_id)),'[]'));
end $$;

create function public.nod_memo_object_allowed(p_name text,p_write boolean) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare nid uuid; n public.ntes; d public.resolutions; employee boolean;
begin
  if auth.uid() is null or p_name !~ '^[0-9a-f-]{36}/(annex|copy)/[0-9a-f-]{36}\.(pdf|png|jpg)$' then return false;end if;
  begin nid:=split_part(p_name,'/',1)::uuid;exception when invalid_text_representation then return false;end;
  if not private.can_view_nte(nid) then return false;end if;
  select * into n from public.ntes where id=nid;
  select * into d from public.resolutions where nte_id=nid;
  if d.id is null then return false;end if;
  employee:=n.recipient_employee_id=public.current_hris_user_id();
  if p_write then return not employee and private.can_issue_nte() and d.status in ('Draft','Rejected');end if;
  if not employee and private.can_issue_nte() then return true;end if;
  return p_name=d.review_fields->>'employeePdf' and
    (d.status in ('Issued','Pending Acknowledgement','Acknowledged') or (not employee and d.status='Pending Approval'
    and exists(select 1 from jsonb_array_elements(d.approver_steps) a where a->>'userId'=public.current_hris_user_id()::text)));
end $$;
create policy nod_memo_insert on storage.objects for insert to authenticated with check(bucket_id='nod-memos' and public.nod_memo_object_allowed(name,true));
create policy nod_memo_read on storage.objects for select to authenticated using(bucket_id='nod-memos' and public.nod_memo_object_allowed(name,false));

create function public.save_nod_memo(p_nte_id uuid,p_action text,p_expected timestamptz,p_data jsonb) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare d public.resolutions; n public.ntes; m jsonb:=p_data->'memo'; f jsonb; signer record;
begin
  if p_action not in ('save','submit') or auth.uid() is null or not private.can_view_nte(p_nte_id) or not private.can_issue_nte()
    then raise exception 'Draft access required' using errcode='42501';end if;
  select * into strict n from public.ntes where id=p_nte_id for update;
  select * into strict d from public.resolutions where nte_id=n.id for update;
  if n.recipient_employee_id=public.current_hris_user_id() or d.status not in ('Draft','Rejected') then raise exception 'This decision cannot be edited';end if;
  if d.updated_at is distinct from p_expected then raise exception 'Another reviewer changed this draft. Reopen it before saving.';end if;
  if m->>'version' is distinct from '1' or m->>'caseId' is distinct from n.id::text then raise exception 'Memo does not belong to this NTE';end if;
  if nullif(m#>>'{signer,id}','') is not null then
    select * into signer from private.nod_signers(n.id) s where s.id::text=m#>>'{signer,id}';
    if signer.id is null or signer.name is distinct from m#>>'{signer,name}' then raise exception 'Choose an active authorized signatory';end if;
  end if;
  if nullif(m->>'signature','') is not null and
    ((m->>'signature') !~ '^data:image/png;base64,' or length(m->>'signature')>1000000 or
    ((m->>'signature' is distinct from d.review_fields#>>'{memo,signature}' or m#>>'{signer,id}' is distinct from d.review_fields#>>'{memo,signer,id}')
      and m#>>'{signer,id}' is distinct from public.current_hris_user_id()::text)) then raise exception 'Only the selected signatory may apply their signature';end if;
  if nullif(m->>'priorId','') is not null and not exists(select 1 from public.resolutions r where r.id::text=m->>'priorId' and r.nte_id<>n.id and r.employee_id=n.recipient_employee_id and r.status in ('Issued','Pending Acknowledgement','Acknowledged') and r.resolution_type not in ('CaseDismissed','Undetermined') and r.decision_date<=now() and private.can_view_nte(r.nte_id)) then raise exception 'Select a finalized decision for this employee';end if;
  for f in select value from jsonb_array_elements(m->'annexes') loop
    if split_part(f->>'path','/',1) is distinct from n.id::text or split_part(f->>'path','/',2)<>'annex'
      or not exists(select 1 from storage.objects where bucket_id='nod-memos' and name=f->>'path') then raise exception 'Annex unavailable for this case';end if;
  end loop;
  if p_action='submit' and (nullif(trim(m->>'company'),'') is null or nullif(m#>>'{signer,id}','') is null
    or nullif(p_data->>'decision','') is null or split_part(coalesce(p_data->>'employeePdf',''),'/',1)<>n.id::text
    or split_part(p_data->>'employeePdf','/',2)<>'copy' or not exists(select 1 from storage.objects where bucket_id='nod-memos' and name=p_data->>'employeePdf')) then
    raise exception 'Verify the employer, signatory, outcome and employee copy before submitting';end if;
  perform set_config('app.nod_memo_write','on',true);
  perform public.act_on_nod(n.id,p_action,p_data);
  perform set_config('app.nod_memo_write','off',true);
  return (select updated_at from public.resolutions where id=d.id);
end $$;
revoke all on function public.nod_memo_context(uuid),public.nod_memo_object_allowed(text,boolean),public.save_nod_memo(uuid,text,timestamptz,jsonb) from public,anon;
grant execute on function public.nod_memo_context(uuid),public.nod_memo_object_allowed(text,boolean),public.save_nod_memo(uuid,text,timestamptz,jsonb) to authenticated;

-- Approval comments for the new employee-copy format live outside employee-readable rows.
create function private.guard_nod_memo_update() returns trigger language plpgsql security definer set search_path='' as $$
declare s jsonb;
begin
  if (old.review_fields ? 'memo' or new.review_fields ? 'memo') and (new.review_fields is distinct from old.review_fields or (old.status in ('Draft','Rejected') and new.status='Pending Approval'))
    and current_setting('app.nod_memo_write',true) is distinct from 'on' then raise exception 'Reopen the memo editor before changing this draft';end if;
  if new.review_fields ? 'memo' and (new.approver_steps is distinct from old.approver_steps or not coalesce(old.review_fields ? 'memo',false)) then
    for s in select value from jsonb_array_elements(new.approver_steps) where nullif(trim(value->>'comments'),'') is not null loop
      insert into private.nod_memo_comments values(new.id,s->>'userId',coalesce((s->>'timestamp')::timestamptz,now()),s->>'comments') on conflict do nothing;
    end loop;
    select coalesce(jsonb_agg(value-'comments'-'rejectionReason' order by ord),'[]') into new.approver_steps from jsonb_array_elements(new.approver_steps) with ordinality x(value,ord);
  end if;
  return new;
end $$;
revoke all on function private.guard_nod_memo_update() from public,anon,authenticated;
create trigger guard_nod_memo_update before update on public.resolutions for each row execute function private.guard_nod_memo_update();
