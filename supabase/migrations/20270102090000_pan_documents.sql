-- Review only. No writes to PAN, payroll, personnel, contracts or delivery queues.
create table private.pan_documents(
 id uuid primary key default gen_random_uuid(), pan_id uuid not null,
 author uuid not null, reviewer uuid not null check(author<>reviewer),
 snapshot jsonb not null, digest text not null, created timestamptz not null default clock_timestamp(),
 copy_id uuid unique references private.doc_copies, authorized_digest text, routed timestamptz, reviewed timestamptz, withdrawn timestamptz
);
create unique index pan_one_current_document on private.pan_documents(pan_id) where withdrawn is null;
alter table private.pan_documents enable row level security;
revoke all on private.pan_documents from public,anon,authenticated,service_role;

create function private.pan_render(p public.pans, opts jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare
 a jsonb:=p.action_taken; f jsonb:=p.particulars->'from'; t jsonb:=p.particulars->'to';
 fs jsonb:=f->'salary'; ts jsonb:=t->'salary';
 r private.doc_people; h public.hris_users; dest uuid; oldunit text; newunit text;
 job text:=trim(t->>'position'); oldjob text:=trim(f->>'position');
 duties text:=trim(opts->>'duties'); ref text:=trim(opts->>'reference');
 basis text; oldpay numeric; newpay numeric; title text; kind text; doc text; change text; fld text;
 move boolean; promo boolean; material boolean:=opts->'material' is not distinct from 'true'::jsonb;
begin
 if p.status::text is distinct from 'Draft' or p.applied_at is not null or p.approval_completed_at is not null or p.signed_at is not null then
  return jsonb_build_object('hold','Only unsigned, unapplied PAN drafts qualify.'); end if;
 select * into r from private.doc_people where id=p.employee_id;
 if not found or not r.unique_number or not r.confirmed or r.state<>'Confirmed' then
  return jsonb_build_object('hold','Confirm the employee number and legal employer in the registry first.'); end if;
 select * into strict h from public.hris_users where id=p.employee_id;
 if p.business_unit_id is distinct from h.business_unit_id or f->>'businessUnitId' is distinct from h.business_unit_id::text
   or t->>'businessUnitId' is null or coalesce(f->'otherBusinessUnits','[]')<>'[]'
   or coalesce(t->'otherBusinessUnits','[]')<>'[]' then
  return jsonb_build_object('hold','Check the home unit and refer any additional company or affiliate for separate review.'); end if;
 select b.name into oldunit from public.business_units b where b.id=h.business_unit_id;
 select b.name,m.entity into newunit,dest from public.business_units b join private.employer_units m on m.unit_id=b.id
 where b.id::text=t->>'businessUnitId';
 if dest is distinct from r.entity or oldunit is null or newunit is null or f->>'businessUnit' is distinct from oldunit or t->>'businessUnit' is distinct from newunit then
  return jsonb_build_object('hold','Employer or unit mismatch. Review the engagement separately before any reassignment.'); end if;
 if nullif(trim(t->>'department'),'') is null or nullif(trim(f->>'department'),'') is null or
    (t->>'department') ~ '[[:cntrl:]]' or (f->>'department') ~ '[[:cntrl:]]' or
    nullif(trim(f->>'employmentStatus'),'') is null then
   return jsonb_build_object('hold','Check department and employment status before review.'); end if;
 if coalesce(a->>'changeOfStatus','false')<>'false' or nullif(trim(a->>'others'),'') is not null
   or f->>'employmentStatus' is distinct from t->>'employmentStatus' or f->>'employmentStatus' is distinct from h.employment_status::text
   or f->>'department' is distinct from h.department or oldjob is distinct from trim(h.position)
   or coalesce(length(job),0) not between 2 and 160 or coalesce(length(oldjob),0)<2 or job ~ '[[:cntrl:]]'
   or p.effective_date is null or not isfinite(p.effective_date) then
  return jsonb_build_object('hold','Check current profile, status, effective date and other employment changes with HR.'); end if;
 if coalesce(fs->>'payBasis','')<>'gross' or coalesce(ts->>'payBasis','')<>'gross' or
    p.salary_from is distinct from fs or coalesce(lower(h.rate_type::text),'') not in ('daily','monthly') then
  return jsonb_build_object('hold','Finance must reconcile the pay basis, original salary or rate period.'); end if;
 foreach fld in array array['basic','deminimis','reimbursable'] loop
  if coalesce(fs->>fld,'') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$' or coalesce(ts->>fld,'') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$' then
   return jsonb_build_object('hold','Supply complete PHP figures with at most two decimal places.'); end if;
  if (fs->>fld)::numeric is distinct from (case fld when 'basic' then h.salary_basic when 'deminimis' then coalesce(h.salary_deminimis,0) else coalesce(h.salary_reimbursable,0) end)
    or (ts->>fld)::numeric<(fs->>fld)::numeric or (fld<>'basic' and (ts->>fld)::numeric<>(fs->>fld)::numeric) then
   return jsonb_build_object('hold','Reconcile profile discrepancies, reductions or benefit changes with Finance and counsel.'); end if;
 end loop;
 oldpay:=(fs->>'basic')::numeric; newpay:=(ts->>'basic')::numeric;
 basis:=lower(h.rate_type::text);
 move:=f->>'businessUnitId'<>t->>'businessUnitId' or f->>'department' is distinct from t->>'department';
 promo:=a->>'promotion'='true';
 if oldpay<=0 or (newpay>oldpay) is distinct from (coalesce(a->>'salaryIncrease','false')='true')
   or move is distinct from (coalesce(a->>'transfer','false')='true')
   or (job<>oldjob and not coalesce(promo,false) and coalesce(a->>'changeOfJobTitle','false')<>'true')
   or (job=oldjob and (coalesce(promo,false) or a->>'changeOfJobTitle'='true'))
   or (move and (newpay<>oldpay or job<>oldjob or material)) then
  return jsonb_build_object('hold','Resolve inconsistent action flags or split a combined transfer for review.'); end if;
 if opts->>'risk'='review' then return jsonb_build_object('hold','Refer demotion, reduced benefits or other adverse changes to counsel.'); end if;
 if opts->>'risk'='statutory' and (newpay<=oldpay or move or job<>oldjob or material) then
  return jsonb_build_object('hold','Separate the statutory wage adjustment from other actions.'); end if;
 if move then
  kind:='assignment';title:='Assignment memorandum';
  change:=format('Assignment changes from %s (%s) to %s (%s). Position and basic pay remain unchanged.',oldunit,f->>'department',newunit,t->>'department');
 elsif job<>oldjob or material then
  kind:='promotion_addendum';title:=case when promo then 'Promotion addendum' else 'Position and duties addendum' end;
  change:=format('Position before the change: %s. Position after the change: %s. The duties in Annex A form part of this addendum.',oldjob,job);
 elsif newpay>oldpay then
  if opts->>'form'='agreement' and opts->>'risk'='ordinary' then kind:='salary_addendum';title:='Salary addendum';
  else kind:='salary_notice';title:='Salary adjustment notice';end if;
  change:=format('The position remains %s.',job);
 else return jsonb_build_object('hold','No supported change detected.'); end if;
 if opts->>'risk' is null or opts->>'risk' not in ('ordinary','statutory') then
  return jsonb_build_object('kind',kind,'hold','Confirm the nature of the change before generating a document.');end if;
 if kind like '%addendum' and (coalesce(length(ref),0) not between 4 and 140 or ref ~ '[[:cntrl:]]') then
  return jsonb_build_object('kind',kind,'hold','Enter the signed original contract reference.');end if;
 if kind='promotion_addendum' and coalesce(length(duties),0) not between 20 and 4000 then
  return jsonb_build_object('kind',kind,'hold','Include the updated job description in Annex A (20 to 4,000 characters).'); end if;
 doc:=concat_ws(E'\n\n',upper(title),format('Employer: %s%sEmployee: %s (%s)%sEffective date: %s',r.employer,chr(10),r.name,r.number,chr(10),to_char(p.effective_date,'DD FMMonth YYYY')),
  case when kind like '%addendum' then 'The parties agree to amend the employment contract identified as '||ref||' as follows.' end,
  change,
  format('Gross %s basic pay before the change: PHP %s. Gross %s basic pay after the change: PHP %s.',basis,oldpay::numeric(14,2),basis,newpay::numeric(14,2)),
  'The legal employer, original hiring date, continuous service and accrued rights remain unchanged. All other lawful terms continue to apply.',
  case when kind like '%addendum' then 'I have reviewed this addendum and any attached annex, had the opportunity to ask questions and voluntarily accept these terms.'
  when opts->>'risk'='statutory' then 'This wage adjustment applies on its required effective date regardless of acknowledgment. Any signature confirms receipt only.'
  else 'Any signature confirms receipt only.' end,
  case when kind='promotion_addendum' then 'ANNEX A — UPDATED JOB DESCRIPTION'||E'\n'||duties end);
 return jsonb_build_object('kind',kind,'title',title,'body',doc,'employer',r.employer,'rev',r.rev,'entity',r.entity,
 'response',case when kind like '%addendum' then 'Agreement and email OTP' else 'Receipt only' end,
 'pan',p.id,'person',p.employee_id,'source',encode(sha256(convert_to(to_jsonb(p)::text,'UTF8')),'hex'));
end $$;
revoke all on function private.pan_render(public.pans,jsonb) from public,anon,authenticated,service_role;

create function public.pan_document_review(action text,args jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me uuid:=public.current_hris_user_id(); p public.pans; d private.pan_documents;
 b uuid; tpl uuid; cid uuid; person private.doc_people; v jsonb; opts jsonb:=args->'options'; stamp text; other uuid;
begin
 if me is null or not exists(select from private.doc_staff where id=me and auth_user_id=auth.uid()) then raise insufficient_privilege;end if;
 if action='queue' then
  return (select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'title',x.snapshot#>>'{document,title}','employer',x.snapshot#>>'{document,employer}',
    'created',x.created,'reviewed',x.reviewed,'owner',x.author=me) order by x.created desc),'[]')
    from private.pan_documents x where me in(x.author,x.reviewer) and x.withdrawn is null and x.routed is null);
 end if;
 if action in ('open','review','withdraw') then
  select * into d from private.pan_documents where id=(args->>'id')::uuid and me in(author,reviewer) and withdrawn is null and routed is null for update;
  if not found then raise insufficient_privilege;end if;
  if action='withdraw' and me=d.author then
   if d.copy_id is not null then
    perform from private.doc_batches where id=(select batch from private.doc_copies where id=d.copy_id) for update;
    if exists(select from private.doc_sign_requests where copy_id=d.copy_id and state<>'Cancelled') then
     raise exception 'Resolve the signing request before withdrawal.'; end if;
    update private.doc_batches set archived=true where id=(select batch from private.doc_copies where id=d.copy_id);
   end if;
   update private.pan_documents set withdrawn=clock_timestamp() where id=d.id;return 'true';end if;
  if not exists(select from private.doc_staff where id=d.author) or not exists(select from private.doc_staff where id=d.reviewer) then
   raise exception 'Document access changed. Recheck the preparer and reviewer.';end if;
  select * into p from public.pans where id=d.pan_id and created_by_user_id=d.author for share;
  if not found or d.snapshot->'document' is distinct from private.pan_render(p,d.snapshot->'options') then
   raise exception 'Source changed. Withdraw the held document and prepare a new version.';end if;
  if action='open' then return d.snapshot->'document'||jsonb_build_object('digest',d.digest);end if;
  if action='review' and me=d.reviewer and d.reviewed is null and args->>'digest'=d.digest and args->'checked'='true'::jsonb then
   v:=d.snapshot->'document';
   select * into strict person from private.doc_people where id=p.employee_id;
   insert into private.doc_batches(owner_id,reviewer,entity,title,document_type,mode)
    values(d.author,d.reviewer,person.entity,(v->>'title')||' / PAN '||left(p.id::text,8),
    case when v->>'kind' like '%addendum' then v->>'kind' else 'memo' end,
    case when v->>'kind' like '%addendum' then 'agreement' else 'receipt' end) returning id into b;
   -- Keep employee-specific text out of reusable templates.
   insert into private.doc_templates(owner_id,entity,title,body)
    values(d.author,person.entity,v->>'title','Generate from the reviewed PAN in Personnel Action Notices.') returning id into tpl;
   insert into private.doc_copies(batch,person,employee_no,employee_name,employer_name,roster_rev,body,template)
    values(b,p.employee_id,person.number,person.name,person.employer,person.rev,v->>'body',tpl) returning id into cid;
   update private.pan_documents set copy_id=cid,reviewed=clock_timestamp() where id=d.id;return 'true';end if;
  raise insufficient_privilege;
 end if;
 if action is null or action not in ('preview','hold') or private.pan_actor_can_create() is not true then raise insufficient_privilege; end if;
 select * into p from public.pans where id=(args->>'pan')::uuid and created_by_user_id=me and employee_id<>me for update;
 if not found then raise insufficient_privilege;end if;
 opts:=jsonb_build_object('risk',opts->>'risk','material',opts->'material','form',opts->>'form','reference',opts->>'reference','duties',opts->>'duties');
 v:=private.pan_render(p,opts);
 if v?'hold' then return v;end if;
 if v->>'kind'<>'promotion_addendum' then opts:=opts-'duties';end if;
 if v->>'kind' not in ('promotion_addendum','salary_addendum') then opts:=opts-'reference';end if;
 stamp:=encode(sha256(convert_to(jsonb_build_array(v,opts)::text,'UTF8')),'hex');
 if action='preview' then
  return v||jsonb_build_object('digest',stamp,'reviewers',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]') from private.doc_staff where id not in(me,p.employee_id) and auth_user_id<>auth.uid()));
 end if;
 other:=(args->>'reviewer')::uuid;
 if action is distinct from 'hold' or args->>'digest' is distinct from stamp or args->'checked' is distinct from 'true'::jsonb then
  raise exception 'Preview the current PAN again before saving.';end if;
 if not exists(select from private.doc_staff where id=other and id not in(me,p.employee_id) and auth_user_id<>auth.uid()) then raise insufficient_privilege; end if;
 if exists(select from private.pan_documents where pan_id=p.id and withdrawn is null) then raise exception 'A draft is already held. Check Documents & Signatures.';end if;
 insert into private.pan_documents(pan_id,author,reviewer,snapshot,digest)
 values(p.id,me,other,jsonb_build_object('document',v,'options',opts),stamp) returning * into d;
 return jsonb_build_object('id',d.id);
end $$;
revoke all on function public.pan_document_review(text,jsonb) from public,anon,service_role;
grant execute on function public.pan_document_review(text,jsonb) to authenticated;

-- All routes converge on pans. Only a separate privileged decision may
-- authorize an exact reviewed version. No release permissions are seeded.
create function private.pan_document_hold() returns trigger language plpgsql security definer set search_path='' as $$
declare d private.pan_documents; src public.pans; v jsonb; starting boolean;
begin
 if tg_op='INSERT' then
  if new.status::text is distinct from 'Draft' or new.approval_completed_at is not null
    or new.signed_at is not null or new.applied_at is not null or new.accepted_at is not null then
   raise exception 'Create an unsigned draft first.'; end if;
  return new;
 end if;
 select * into d from private.pan_documents where pan_id=old.id and withdrawn is null for update;
 if tg_op='DELETE' then
  if d.id is not null then raise exception 'Withdraw the PAN document before deletion.';end if;
  return old;
 end if;
 if new.id<>old.id then raise exception 'PAN identity cannot change.';end if;
 -- Already approved cases retain their acknowledgment path, never a new approval.
 if old.approval_completed_at is not null or old.status::text in ('Pending Employee','Completed') then
  if new.approval_completed_at is distinct from old.approval_completed_at or
   (new.employee_id,new.business_unit_id,new.action_taken,new.particulars,new.salary_from,new.effective_date)
   is distinct from (old.employee_id,old.business_unit_id,old.action_taken,old.particulars,old.salary_from,old.effective_date)
   or new.status::text in ('Draft','Pending Approval') then raise exception 'Approved terms are locked.';end if;
  return new;
 end if;
 if new.signed_at is not null or new.applied_at is not null or new.accepted_at is not null or new.status::text='Completed' then
  raise exception 'Cannot apply a PAN before final approval.';end if;
 if new.status::text in ('Declined','Returned for Edits','Cancelled') and new.approval_completed_at is null then
  if d.id is not null then update private.pan_documents set withdrawn=clock_timestamp() where id=d.id;end if;
  return new;
 end if;
 if new.status::text='Draft' and new.approval_completed_at is null then
  if d.id is not null then raise exception 'Withdraw the private draft before editing.';end if;
  return new;
 end if;
 starting:=old.status::text='Draft' and new.status::text='Pending Approval';
 if not starting and old.status::text='Pending Approval' and new.status::text='Pending Approval'
    and d.id is null and new.approval_completed_at is null and
    (to_jsonb(new)-'routing_steps'-'updated_at')=(to_jsonb(old)-'routing_steps'-'updated_at') then return new;end if;
 if d.id is null or d.reviewed is null or d.copy_id is null then
  raise exception 'Return this PAN to draft for independent document review before approval.';end if;
 if d.authorized_digest is distinct from d.digest then raise exception 'Private review only. Release is disabled.';end if;
 if not (starting or (old.status::text='Pending Approval' and d.routed is not null and new.status::text in ('Pending Approval','Pending Employee')))
    or (new.status::text='Pending Employee') is distinct from (new.approval_completed_at is not null)
    or (new.employee_id,new.business_unit_id,new.created_by_user_id,new.action_taken,new.particulars,new.salary_from,new.effective_date,new.notes)
     is distinct from (old.employee_id,old.business_unit_id,old.created_by_user_id,old.action_taken,old.particulars,old.salary_from,old.effective_date,old.notes) then
  raise exception 'Invalid approval transition or changed PAN terms.';end if;
 src:=old;src.status:='Draft';
 v:=private.pan_render(src,d.snapshot->'options');
 if (v-'source') is distinct from ((d.snapshot->'document')-'source') or
    (starting and v is distinct from d.snapshot->'document') or
    not exists(select from private.doc_staff where id=d.author) or not exists(select from private.doc_staff where id=d.reviewer)
    or not exists(select from private.doc_copies c join private.doc_batches b on b.id=c.batch
     where c.id=d.copy_id and c.person=old.employee_id and not b.archived and c.retired is null
      and b.entity=(v->>'entity')::uuid and c.body=v->>'body' and c.roster_rev=(v->>'rev')::bigint) then
  raise exception 'Document or employer changed. Return for review.';end if;
 if starting then update private.pan_documents set routed=clock_timestamp() where id=d.id;end if;
 if new.approval_completed_at is not null and d.snapshot#>>'{options,risk}' is distinct from 'statutory' and not exists(
  select from private.doc_sign_requests r join private.doc_sign_steps e on e.request=r.id
   where r.copy_id=d.copy_id and r.state='Complete' and r.completed is not null and r.final_pdf is not null
   and r.fingerprint=encode(sha256(convert_to(v->>'body','UTF8')),'hex')
   and e.person=old.employee_id and e.signed is not null
   and (case when v->>'kind' like '%addendum' then r.mode='agreement' and r.otp_required and exists(
     select from private.contract_mandates m join private.doc_sign_steps s on s.request=m.request and s.person=m.person
     where m.request=r.id and s.signed is not null and s.person<>old.employee_id)
    else r.mode='receipt' end)
 ) then raise exception 'Complete the exact reviewed document before final approval and payroll.';end if;
 return new;
end $$;
revoke all on function private.pan_document_hold() from public,anon,authenticated,service_role;
create trigger aa_pan_document_hold before insert or update or delete on public.pans for each row execute function private.pan_document_hold();
