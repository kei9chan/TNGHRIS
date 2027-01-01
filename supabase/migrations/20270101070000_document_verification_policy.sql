-- The registry is server-owned. The batch pins its mode and verification before any review.
-- This release targets the empty private workspace. Never classify older records by guessing.
lock table private.doc_batches in access exclusive mode;
do $$ begin
 if exists(select from private.doc_batches) then raise exception 'Classify existing batches before migrating.'; end if;
end $$;
create table private.doc_policy (
 id text primary key, label text not null, mode text not null check(mode in ('agreement','receipt','view')),
 priority integer unique not null, unique(id,mode)
);
alter table private.doc_policy enable row level security;
revoke all on private.doc_policy from public,anon,authenticated,service_role;
insert into private.doc_policy values
 ('employment_contract','Employment contract','agreement',1),
 ('renewal','Contract renewal','agreement',2),
 ('salary_addendum','Salary addendum','agreement',3),
 ('promotion_addendum','Promotion addendum','agreement',4),
 ('nda','NDA or confidentiality agreement','agreement',5),
 ('loan','Company loan agreement','agreement',6),
 ('settlement','Settlement agreement','agreement',7),
 ('quitclaim','Quitclaim','agreement',8),
 ('other_agreement','Other agreement','agreement',9),
 ('separation','Separation notice','receipt',10),
 ('nte','Notice to explain (NTE)','receipt',11),
 ('handbook','Handbook acknowledgment','receipt',12),
 ('memo','Memo or policy','receipt',13),
 ('payslip','Payslip','view',14),
 ('coe','Certificate of employment (COE)','view',15);

alter table private.doc_batches
 add column document_type text not null,
 add column mode text not null,
 add column extra_otp boolean not null default false,
 add constraint doc_type_policy foreign key(document_type,mode) references private.doc_policy(id,mode),
 add constraint doc_extra_receipt check(not extra_otp or mode='receipt');
alter table private.doc_batches add column otp_required boolean generated always as (mode='agreement' or extra_otp) stored;
alter table private.doc_sign_requests
 drop constraint doc_sign_requests_mode_check,drop constraint doc_sign_requests_state_check,
 add column otp_required boolean not null,
 add constraint doc_sign_requests_mode_check check(
  (mode='agreement' and otp_required) or mode='receipt' or (mode='view' and not otp_required)),
 add constraint doc_sign_requests_state_check check(state in ('Draft','Reviewed','Cancelled')
   or (mode='view' and state='Available')
   or (mode<>'view' and state in ('Signing','Question','Declined','Complete')));
alter table private.doc_sign_steps add column acknowledged timestamptz,
 add constraint doc_one_response check(acknowledged is null or (signed is null and typed is null and ink is null));

create or replace function public.document_center(action text,args jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=public.current_hris_user_id(); org uuid:=(args->>'entity')::uuid;
 target uuid:=(args->>'batch')::uuid; other uuid:=(args->>'reviewer')::uuid;
 b private.doc_batches; p private.doc_people; item private.doc_checks; tpl private.doc_templates;
 title_in text:=trim(args->>'title'); raw bytea; content text; result_id uuid; token uuid;
begin
 if me is null or public.file_review_access() is not true or not exists(
  select 1 from private.doc_staff where id=me and auth_user_id=auth.uid()
 ) then raise insufficient_privilege; end if;

 if action='list' then
  return jsonb_build_object('viewer',me,
   'policies',(select jsonb_agg(to_jsonb(pol) order by priority) from private.doc_policy pol),
   'companies',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]') from private.employer_entities),
   'reviewers',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]') from private.doc_staff where auth_user_id<>auth.uid()),
   'templates',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created desc),'[]') from private.doc_templates t where owner_id=me),
   'batches',(select coalesce(jsonb_agg(to_jsonb(x) order by x.created desc),'[]') from (
     select d.*,(select label from private.doc_policy where id=d.document_type) as category,e.name as employer,h.full_name as reviewer_name from private.doc_batches d
     join private.employer_entities e on e.id=d.entity left join public.hris_users h on h.id=d.reviewer
     where me in (d.owner_id,d.reviewer)) x));
 elsif action='template' then
  if nullif(trim(args->>'body'),'') is null or
    regexp_replace(args->>'body','\{\{(name|number|employer)\}\}','','g') ~ '\{\{|\}\}' then
    raise exception 'Use only name, number and employer fields'; end if;
  insert into private.doc_templates(owner_id,entity,title,body) values(me,org,title_in,args->>'body') returning id into result_id;
  return to_jsonb(result_id);
 elsif action='create' then
  if not exists(select 1 from private.doc_staff where id=other and auth_user_id<>auth.uid()) then
   raise exception 'Select a different authorized reviewer'; end if;
  insert into private.doc_batches(owner_id,reviewer,entity,title,document_type,mode,extra_otp)
   select me,other,org,title_in,pol.id,pol.mode,coalesce((args->>'extra_otp')::boolean,false)
   from private.doc_policy pol where pol.id=args->>'document_type'
    and (pol.mode='receipt' or not coalesce((args->>'extra_otp')::boolean,false))
   returning id into result_id;
  if not found then raise exception 'Choose a valid document type and verification option.';end if;
  return to_jsonb(result_id);
 end if;

 select * into b from private.doc_batches where id=target and me in (owner_id,reviewer) for update;
 if not found then raise insufficient_privilege; end if;
 if action='detail' then
  return jsonb_build_object('batch',b.id,'archived',b.archived,
   'people',(select coalesce(jsonb_agg(to_jsonb(d) order by d.name),'[]') from private.doc_people d
     where b.owner_id=me and not b.archived and d.entity=b.entity and d.id not in (b.owner_id,b.reviewer)),
   'copies',(select coalesce(jsonb_agg(to_jsonb(d) order by d.name),'[]') from private.doc_checks d where d.batch=b.id));
 end if;
 if b.archived then raise exception 'This batch is archived'; end if;
 if action='archive' and me=b.owner_id then
  update private.doc_batches set archived=true where id=b.id; return 'true';
 elsif action='add' and me=b.owner_id then
  select * into p from private.doc_people where id=(args->>'person')::uuid;
  if not found or p.id in (me,b.reviewer) or p.entity is distinct from b.entity or not p.unique_number
    or p.state not in ('Payroll match','Review','Confirmed') or p.rev is distinct from (args->>'rev')::bigint
    or (p.name,p.number,p.employer) is distinct from (args->>'name',args->>'number',args->>'employer') then
   raise exception 'Recipient or employer mismatch. Refresh the batch'; end if;
  if args->>'template' is not null and args->>'pdf' is null then
   select * into tpl from private.doc_templates where id=(args->>'template')::uuid and owner_id=me and entity=b.entity;
   if not found then raise insufficient_privilege; end if;
   content:=replace(replace(replace(tpl.body,'{{name}}',p.name),'{{number}}',p.number),'{{employer}}',p.employer);
  elsif args->>'pdf' is not null and args->>'template' is null then
   if lower(args->>'filename') is distinct from lower(trim(p.number)||'.pdf') then
    raise exception 'Filename must match the employee number'; end if;
   if length(args->>'pdf')>6990508 then raise exception 'PDF exceeds 5 MB'; end if;
   raw:=decode(args->>'pdf','base64');
   if octet_length(raw) not between 40 and 5242880 or substring(raw from 1 for 5)<>convert_to('%PDF-','UTF8')
    or position(convert_to('%%EOF','UTF8') in substring(raw from greatest(octet_length(raw)-1024,1)))=0 then
    raise exception 'Provide a complete PDF up to 5 MB'; end if;
  else raise exception 'Choose one PDF or template'; end if;
  insert into private.doc_copies(batch,person,employee_name,employee_no,employer_name,roster_rev,pdf,body,template)
   values(b.id,p.id,p.name,p.number,p.employer,p.rev,raw,content,tpl.id) returning id into result_id;
  return to_jsonb(result_id);
 end if;
 select * into item from private.doc_checks where batch=b.id and id=(args->>'copy')::uuid;
 if not found then raise insufficient_privilege; end if;
 if action='retire' and me=b.owner_id then
  update private.doc_copies set retired=now(),preview_key=null where id=item.id; return 'true';
 elsif action='preview' then
  if me=b.reviewer and item.status='Needs review' then
    token:=gen_random_uuid();
    update private.doc_copies set preview_key=token,preview_rev=item.rev where id=item.id;
  end if;
  return (select jsonb_build_object('item',to_jsonb(item),'token',token,'body',c.body,
    'pdf',encode(c.pdf,'base64')) from private.doc_copies c where id=item.id);
 elsif action='review' and me=b.reviewer then
  if item.status<>'Needs review' or item.rev is distinct from (args->>'rev')::bigint
    or args->>'checked' is distinct from 'true' then raise exception 'Check this copy and its confirmed employer again'; end if;
  update private.doc_copies set reviewed_by=me,reviewed_at=now(),reviewed_rev=item.rev,preview_key=null
   where id=item.id and preview_rev=item.rev and preview_key=(args->>'token')::uuid;
  if not found then raise exception 'Reopen the latest preview'; end if;
  return 'true';
 end if;
 raise insufficient_privilege;
exception when unique_violation then raise exception 'Duplicate recipient or PDF in this batch';
end $$;

create or replace function public.doc_handover(action text,args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=public.current_hris_user_id(); b private.doc_batches; c private.doc_checks;
 s private.doc_service; r private.doc_releases; channel bigint; status_text text; allowed boolean;
 raw bytea; moment timestamptz; receipt_time timestamptz; outcome_in text:=args->>'outcome';
 w1 text:=nullif(trim(args->>'witness1'),''); w2 text:=nullif(trim(args->>'witness2'),'');
 note text:=nullif(trim(args->>'notes'),''); job_id uuid;
begin
 if public.file_review_access() is not true or not exists(select 1 from private.doc_staff where id=me and auth_user_id=auth.uid()) then
  raise insufficient_privilege;
 end if;
 select * into b from private.doc_batches where id=(args->>'batch')::uuid and me in (owner_id,reviewer) for update;
 if not found or b.archived then raise insufficient_privilege; end if;
 if action='summary' then
  return (select coalesce(jsonb_agg(jsonb_build_object('copy',d.id,'mode',b.mode,'outcome',a.outcome,'released',l.released,
   'delivery',case when l.copy_id is null then 'Held' when l.job is null then 'Unlinked' else coalesce(j.state,'Check history') end,
   'opened',l.opened,'acknowledged',l.acknowledged)),'[]')
   from private.doc_checks d
   left join lateral (select outcome from private.doc_service where copy_id=d.id order by seq desc limit 1) a on true
   left join private.doc_releases l on l.copy_id=d.id left join telegram_private.jobs j on j.id=l.job
   where d.batch=b.id and a.outcome is not null);
 end if;
 select * into c from private.doc_checks where id=(args->>'copy')::uuid and batch=b.id;
 if not found then raise insufficient_privilege; end if;
 select * into s from private.doc_service where copy_id=c.id order by seq desc limit 1;
 select * into r from private.doc_releases where copy_id=c.id;
 if action='evidence' then
  select scan into raw from private.doc_service where copy_id=c.id and id=(args->>'attempt')::uuid;
  if raw is null then raise insufficient_privilege; end if;
  return to_jsonb(encode(raw,'base64'));
 end if;
 select a.chat_id into channel from telegram_private.accounts a where a.user_id=c.person and a.chat_id>0
  and not exists(select 1 from telegram_private.accounts x where x.chat_id=a.chat_id and x.user_id<>c.person);
 allowed:=b.owner_id=me and c.status='Reviewed' and r.copy_id is null and (s.outcome='signed' or (s.outcome='unsigned' and not b.otp_required))
  and exists(select from private.doc_permits g where g.attempt=s.id and g.expires>clock_timestamp());
 if action='read' then
  select state into status_text from telegram_private.jobs where id=r.job;
  return jsonb_build_object('mode',b.mode,'otp_required',b.otp_required,'item',to_jsonb(c),'linked',channel is not null,'allowed',allowed is true,
    'released',r.released,'opened',r.opened,'acknowledged',r.acknowledged,'delivery',case when r.copy_id is null then 'Held'
    when r.job is null then 'Unlinked' else coalesce(status_text,'Check history') end,
    'history',(select coalesce(jsonb_agg(jsonb_build_object('id',h.id,'outcome',h.outcome,'occurred',h.occurred,'received',h.received,
     'place',h.place,'representative',h.representative,'witness1',h.witness1,'witness2',h.witness2,'notes',h.notes,
     'scan',h.scan is not null,'recorded',h.recorded,'actor',u.full_name) order by h.seq desc),'[]')
     from private.doc_service h left join public.hris_users u on u.id=h.actor where h.copy_id=c.id));
 end if;
 if me<>b.owner_id or c.status<>'Reviewed' or r.copy_id is not null or
  s.id is distinct from (args->>'previous')::uuid or c.rev is distinct from (args->>'rev')::bigint then
  raise exception 'Refresh the record. Only the preparer can act on a current reviewed copy.';
 end if;
 if action='record' then
  moment:=(args->>'occurred')::timestamptz; receipt_time:=(args->>'received')::timestamptz;
  if moment is null or moment>clock_timestamp() or nullif(trim(args->>'place'),'') is null
   or nullif(trim(args->>'representative'),'') is null or outcome_in is null or outcome_in not in ('signed','unsigned','refused','absent')
   or (outcome_in in ('signed','unsigned'))<>(receipt_time is not null) or receipt_time>clock_timestamp() or receipt_time<moment
   or (outcome_in<>'signed' and note is null) or (s.id is not null and note is null)
   or (outcome_in in ('refused','unsigned') and w1 is null)
   or (w2 is not null and (w1 is null or lower(w1)=lower(w2))) then raise exception 'Check service details, times, witnesses and notes'; end if;
  if args->>'scan' is not null then
   if length(args->>'scan')>6990508 then raise exception 'Scan exceeds 5 MB'; end if;
   raw:=decode(args->>'scan','base64');
   if octet_length(raw) not between 40 and 5242880 or substring(raw from 1 for 5)<>convert_to('%PDF-','UTF8')
    or position(convert_to('%%EOF','UTF8') in substring(raw from greatest(octet_length(raw)-1024,1)))=0 then
    raise exception 'Attach a complete PDF scan'; end if;
  end if;
  if outcome_in='signed' and raw is null then raise exception 'Attach the signed receipt'; end if;
  insert into private.doc_service(copy_id,actor,outcome,occurred,received,place,representative,witness1,witness2,notes,scan)
   values(c.id,me,outcome_in,moment,receipt_time,trim(args->>'place'),trim(args->>'representative'),w1,w2,note,raw);
  return 'true';
 elsif action='release' then
  if allowed is not true or args->>'confirm' is distinct from 'RELEASE ONE' then raise exception 'Employee delivery is locked'; end if;
  delete from private.doc_permits where attempt=s.id and expires>clock_timestamp();
  if not found then raise exception 'Employee delivery is locked'; end if;
  if channel is not null then
   insert into telegram_private.jobs(user_id,chat_id,kind,category,entity_id,event_key,path,payload)
    values(c.person,channel,'notification','document_copy',c.id,'doc-copy:'||c.id,'/my-documents?copy='||c.id,
      jsonb_build_object('employer',c.employer)) returning id into job_id;
  end if;
  insert into private.doc_releases(copy_id,attempt,actor,job) values(c.id,s.id,me,job_id);
  return 'true';
 end if;
 raise insufficient_privilege;
end $$;

create or replace function public.my_private_documents(action text,args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_hris_user_id(); cid uuid:=(args->>'copy')::uuid; result jsonb; label text;
 receipt_text constant text:='I confirm receipt of this document only. This does not indicate agreement, resignation, waiver, quitclaim or confirmation of payment.';
begin
 if me is null or not exists(select 1 from public.hris_users where id=me and auth_user_id=auth.uid()
  and status='Active' and not coalesce(is_duplicate,false) and coalesce(registration_status,'Approved')='Approved') then
  raise insufficient_privilege; end if;
 if action='sample' then
  select e.name into label from private.doc_test_targets t join private.employer_entities e on e.id=t.entity
   join private.doc_staff d on d.id=t.viewer and d.auth_user_id=auth.uid()
   where t.job=(args->>'sample')::uuid and t.viewer=me and t.expires>now();
  if not found then raise insufficient_privilege; end if;
  return jsonb_build_object('employer',label,'sample',true);
 elsif action='list' then
  return (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'employer',c.employer_name,'title',b.title,
   'released',r.released,'opened',r.opened) order by r.released desc),'[]')
   from private.doc_releases r join private.doc_copies c on c.id=r.copy_id join private.doc_batches b on b.id=c.batch
   where c.person=me);
 elsif action='open' then
  update private.doc_releases r set opened=coalesce(r.opened,now())
   from private.doc_copies c, private.doc_batches b, private.doc_service s
   where r.copy_id=cid and c.id=cid and b.id=c.batch and c.person=me and s.id=r.attempt
   returning jsonb_build_object('id',cid,'title',b.title,'employer',c.employer_name,'released',r.released,
   'mode',b.mode,'outcome',s.outcome,'acknowledged',r.acknowledged,'statement',receipt_text,'pdf',encode(c.pdf,'base64'),'body',c.body) into result;
 elsif action='acknowledge' and args->>'statement'=receipt_text then
  update private.doc_releases r set acknowledged=coalesce(acknowledged,now()),receipt=receipt_text
   from private.doc_copies c,private.doc_service s where r.copy_id=cid and c.id=cid and c.person=me and s.id=r.attempt
   and s.outcome='unsigned' and exists(select from private.doc_batches b
    where b.id=c.batch and b.mode='receipt' and not b.otp_required) and r.opened is not null returning to_jsonb(r.acknowledged) into result;
 end if;
 if result is null then raise insufficient_privilege; end if;
 return result;
end $$;

create or replace function public.doc_signing(action text,args jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_hris_user_id(); staff boolean; manager boolean;
 b private.doc_batches; c private.doc_copies; r private.doc_sign_requests; s private.doc_sign_steps; pin private.doc_sign_codes;
 cid uuid:=(args->>'copy')::uuid; rid uuid:=(args->>'request')::uuid; signer_id uuid; idx int:=0;
 msg text:=trim(args->>'message'); intent text:=args->>'mode'; can_act boolean; member boolean; current_copy boolean;
 stamp timestamptz:=clock_timestamp(); mark jsonb:=args->'ink'; line jsonb; total int:=0; point jsonb;
begin
 if me is null or not exists(select from public.hris_users where id=me and auth_user_id=auth.uid() and status='Active'
  and not coalesce(is_duplicate,false) and coalesce(registration_status,'Approved')='Approved') then raise insufficient_privilege;end if;
 staff:=public.file_review_access() is true and exists(select from private.doc_staff where id=me and auth_user_id=auth.uid());
 if action='access' then return to_jsonb(staff);end if;
 if action='inbox' then
  return (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'title',d.title,'employer',p.employer_name,'state',a.state,
   'mode',a.mode,'otp_required',a.otp_required,'signed',t.signed,'acknowledged',t.acknowledged,'position',t.position) order by a.activated desc),'[]')
   from private.doc_sign_steps t join private.doc_sign_requests a on a.id=t.request
   join private.doc_copies p on p.id=a.copy_id join private.doc_batches d on d.id=p.batch
   where t.person=me and t.identity_id=auth.uid() and (t.position=1 or staff) and a.activated is not null
   and not exists(select from private.doc_sign_steps prior where prior.request=a.id and prior.position<t.position and prior.signed is null));
 end if;
 if action='overview' and staff then
  return (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'batch',d.id,'title',d.title,'employer',p.employer_name,
   'name',p.employee_name,'mode',a.mode,'otp_required',a.otp_required,'state',a.state) order by (a.state='Question') desc,a.created desc),'[]')
   from private.doc_sign_requests a join private.doc_copies p on p.id=a.copy_id join private.doc_batches d on d.id=p.batch
   where me in (d.owner_id,d.reviewer) and a.state<>'Cancelled');
 end if;
 if action='summary' and staff then
  return (select coalesce(jsonb_agg(jsonb_build_object('copy',a.copy_id,'id',a.id,'state',a.state,'mode',a.mode,'otp_required',a.otp_required)),'[]')
   from private.doc_sign_requests a join private.doc_copies p on p.id=a.copy_id join private.doc_batches d on d.id=p.batch
   where d.id=(args->>'batch')::uuid and me in (d.owner_id,d.reviewer) and a.state<>'Cancelled');
 end if;
 if rid is not null then select copy_id into cid from private.doc_sign_requests where id=rid;end if;
 select * into b from private.doc_batches where id=(select batch from private.doc_copies where id=cid) for update;
 if not found then raise insufficient_privilege;end if;
 manager:=staff and me in (b.owner_id,b.reviewer);
 select * into c from private.doc_copies where id=cid and retired is null;
 if not found then raise insufficient_privilege;end if;
 select * into r from private.doc_sign_requests where copy_id=cid and state<>'Cancelled' for update;
 if rid is not null and r.id is distinct from rid then raise insufficient_privilege;end if;
 current_copy:=not b.archived and (r.id is null or r.roster_rev=c.reviewed_rev) and exists(select from private.doc_checks where id=cid and status='Reviewed' and rev=c.reviewed_rev)
   and not exists(select from private.doc_service where copy_id=cid) and not exists(select from private.doc_releases where copy_id=cid);
 if action='prepare' and manager and me=b.owner_id and current_copy and r.id is null then
  if intent is distinct from b.mode or (args ? 'otp_required' and (args->>'otp_required')::boolean is distinct from b.otp_required)
    or (intent<>'agreement' and args->'counters' is distinct from '[]'::jsonb) or jsonb_typeof(args->'counters') is distinct from 'array'
    or jsonb_array_length(args->'counters')>2 or (intent='agreement' and jsonb_array_length(args->'counters')=0)
    or c.reviewed_rev is distinct from (args->>'rev')::bigint then raise exception 'Check the mode, review and countersigners.';end if;
  insert into private.doc_sign_requests(copy_id,mode,otp_required,roster_rev,fingerprint)
   values(cid,b.mode,b.otp_required,c.reviewed_rev,encode(sha256(coalesce(c.pdf,convert_to(c.body,'UTF8'))),'hex')) returning * into r;
  for signer_id in select unnest(array[c.person]||array(select value::uuid from jsonb_array_elements_text(args->'counters'))) loop
   idx:=idx+1;
   if idx>1 and not exists(select from private.doc_staff where id=signer_id) then raise insufficient_privilege;end if;
   insert into private.doc_sign_steps(request,position,person,identity_id,signer,statement)
    select r.id,idx,h.id,h.auth_user_id,trim(h.full_name),
    case when intent='view' then 'Private copy. No response required.'
         when idx>1 then 'I am authorized to countersign this agreement for the named employer and accept its terms on its behalf.'
         when intent='receipt' then 'I confirm receipt only. This does not mean agreement, resignation, waiver, quitclaim or confirmation of payment.'
         else 'I have reviewed this agreement and voluntarily agree to its terms.' end
    from public.hris_users h where h.id=signer_id and h.auth_user_id is not null and h.status='Active'
     and not coalesce(h.is_duplicate,false) and coalesce(h.registration_status,'Approved')='Approved'
     and (not r.otp_required or private.signing_email(h.id,h.auth_user_id) is not null);
   if not found and not r.otp_required then raise exception 'An active HRIS account is required.';end if;
   if not found then raise exception 'Each signer needs a verified email matching their active HRIS account.';end if;
  end loop;
  return to_jsonb(r.id);
 end if;
 if r.id is null or rid is null then raise insufficient_privilege;end if;
 select * into s from private.doc_sign_steps where request=rid and signed is null and acknowledged is null order by position limit 1;
 member:=r.activated is not null and exists(select from private.doc_sign_steps t where t.request=rid and t.person=me
  and t.identity_id=auth.uid() and (t.position=1 or staff) and (t.signed is not null or t.acknowledged is not null or t.position=s.position));
 if not manager and not member then raise insufficient_privilege;end if;
 can_act:=member and r.state='Signing' and s.person=me and s.identity_id=auth.uid() and current_copy;
 if action='read' then
  if can_act or (member and r.state='Available') then update private.doc_sign_steps set viewed=coalesce(viewed,stamp) where request=rid and person=me;end if;
  return jsonb_build_object('id',rid,'mode',r.mode,'otp_required',r.otp_required,
   'category',(select label from private.doc_policy where id=b.document_type),'state',r.state,'employer',c.employer_name,'title',b.title,
   'person',c.employee_name,'pdf',encode(c.pdf,'base64'),'body',c.body,'fingerprint',r.fingerprint,'valid',current_copy,
   'canAnswer',manager and r.state='Question' and me<>s.person and current_copy,
   'signedByMe',exists(select from private.doc_sign_steps where request=rid and person=me and signed is not null),
   'owner',manager and me=b.owner_id,'reviewer',manager and me=b.reviewer,'canAct',can_act,'signer',s.signer,'statement',s.statement,
   'allowed',manager and me=b.owner_id and current_copy and r.state='Reviewed' and exists(select from private.doc_sign_permits where request=rid and expires>stamp and used is null),
   'steps',(select jsonb_agg(jsonb_build_object('name',signer,'position',position,'signed',signed,'acknowledged',acknowledged,'statement',statement) order by position) from private.doc_sign_steps where request=rid),
   'notes',(select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'message',body,'at',recorded) order by seq),'[]') from private.doc_sign_notes where request=rid));
 elsif action='packet' and r.state='Complete' then
  if r.final_pdf is not null then return jsonb_build_object('final',encode(r.final_pdf,'base64'));end if;
  return jsonb_build_object('id',rid,'employer',c.employer_name,'title',b.title,'mode',r.mode,'otp_required',r.otp_required,
   'category',(select label from private.doc_policy where id=b.document_type),'fingerprint',r.fingerprint,
   'body',c.body,'pdf',encode(c.pdf,'base64'),'steps',(select jsonb_agg(jsonb_build_object('name',coalesce(typed,signer),'position',position,
   'statement',statement,'signed',coalesce(signed,acknowledged),'ink',ink) order by position) from private.doc_sign_steps where request=rid));
 elsif action='cancel' and manager and me=b.owner_id and r.activated is null then
  update private.doc_sign_requests set state='Cancelled' where id=rid;return 'true';
 end if;
 if not current_copy then raise exception 'This review is no longer current. Contact HR.';end if;
 if action='review' and manager and me=b.reviewer and r.state='Draft' and args->>'checked'='yes' then
  update private.doc_sign_requests set state='Reviewed',approved=stamp where id=rid;return 'true';
 elsif action='activate' and manager and me=b.owner_id and r.state='Reviewed' and args->>'confirm'='ISSUE ONE' then
  if exists(select from private.doc_sign_steps t where t.request=rid and (
    not exists(select from public.hris_users h where h.id=t.person and h.auth_user_id=t.identity_id and h.status='Active'
     and not coalesce(h.is_duplicate,false) and coalesce(h.registration_status,'Approved')='Approved') or
    (r.otp_required and private.signing_email(t.person,t.identity_id) is null) or
    t.position>1 and not exists(select from private.doc_staff d where d.id=t.person))) then raise insufficient_privilege;end if;
  update private.doc_sign_permits set used=stamp where request=rid and used is null and expires>clock_timestamp();
  if not found then raise exception 'Employee access is locked.';end if;
  update private.doc_sign_requests set state=case when r.mode='view' then 'Available' else 'Signing' end,activated=stamp where id=rid;return 'true';
 elsif action='answer' and manager and r.state='Question' and me<>s.person and nullif(msg,'') is not null then
  insert into private.doc_sign_notes(request,actor,kind,body) values(rid,me,action,msg);
  update private.doc_sign_requests set state='Signing' where id=rid;return 'true';
 end if;
 if can_act is not true or s.viewed is null then raise insufficient_privilege;end if;
 if action in ('question','decline') and nullif(msg,'') is not null then
  insert into private.doc_sign_notes(request,actor,kind,body) values(rid,me,action,msg);
  update private.doc_sign_requests set state=case when action='question' then 'Question' else 'Declined' end where id=rid;
  update private.doc_sign_codes set remaining=0,digest=null where person=me and request=rid;
  return 'true';
 elsif action='acknowledge' and r.mode='receipt' and not r.otp_required
  and args->>'statement'=s.statement and args->>'fingerprint'=r.fingerprint then
  update private.doc_sign_steps set acknowledged=stamp where request=rid and person=me;
  update private.doc_sign_requests set state='Complete',completed=stamp where id=rid;
  return 'true';
 elsif action='challenge' and r.otp_required and private.signing_email(me,auth.uid()) is not null then
  return to_jsonb(me);
 elsif action='sign' and r.otp_required and args->>'statement'=s.statement and args->>'consent'='yes'
  and trim(args->>'typed')=s.signer and args->>'fingerprint'=r.fingerprint then
  if mark is not null then
   if jsonb_typeof(mark)<>'array' or jsonb_array_length(mark) not between 1 and 60 then raise insufficient_privilege;end if;
   for line in select value from jsonb_array_elements(mark) loop
    if jsonb_typeof(line)<>'array' or jsonb_array_length(line)<2 then raise insufficient_privilege;end if;
    total:=total+jsonb_array_length(line);if total>2500 then raise insufficient_privilege;end if;
    for point in select value from jsonb_array_elements(line) loop
     if point::text !~ '^\[[0-9]{1,3}, [0-9]{1,3}\]$' or (point->>0)::int>480 or (point->>1)::int>140 then raise insufficient_privilege;end if;
    end loop;
   end loop;
  end if;
  select * into pin from private.doc_sign_codes where person=me and request=rid and issued>clock_timestamp()-interval '10 minutes'
    and remaining>0 and address=private.signing_email(me,auth.uid()) for update;
  if not found then return 'false';end if;
  if pin.digest is null or pin.digest is distinct from sha256(convert_to(pin.salt::text||(args->>'code'),'UTF8')) then
   update private.doc_sign_codes set remaining=remaining-1 where person=me;return 'false';
  end if;
  update private.doc_sign_codes set digest=null,remaining=0 where person=me;
  update private.doc_sign_steps set signed=clock_timestamp(),typed=s.signer,ink=mark where request=rid and person=me;
  if not exists(select from private.doc_sign_steps where request=rid and signed is null) then
   update private.doc_sign_requests set state='Complete',completed=clock_timestamp() where id=rid;
  end if;
  return 'true';
 end if;
 raise insufficient_privilege;
end $$;

create or replace function public.doc_issue_code(p_request uuid,p_person uuid,p_code text) returns text
language plpgsql security definer set search_path='' as $$
declare dest text; nonce uuid:=gen_random_uuid(); stamp timestamptz:=clock_timestamp();
begin
 if p_code is null or p_code !~ '^[0-9]{6}$' then raise insufficient_privilege;end if;
 select private.signing_email(t.person,t.identity_id) into dest from private.doc_sign_requests r
 join private.doc_sign_steps t on t.request=r.id join private.doc_checks c on c.id=r.copy_id
 join private.doc_batches b on b.id=c.batch
 where r.id=p_request and r.otp_required and r.state='Signing' and not b.archived and c.status='Reviewed' and r.roster_rev=c.rev
 and t.person=p_person and t.signed is null and t.viewed is not null
 and (t.position=1 or exists(select from private.doc_staff where id=t.person))
 and not exists(select from private.doc_sign_steps u where u.request=r.id and u.position<t.position and u.signed is null)
 for update of r;
 if dest is null then raise insufficient_privilege;end if;
 insert into private.doc_sign_codes as prev values(p_person,p_request,nonce,sha256(convert_to(nonce::text||p_code,'UTF8')),dest,stamp,5,stamp,1)
 on conflict(person) do update set request=p_request,salt=nonce,digest=excluded.digest,address=dest,issued=stamp,remaining=5,
 window_start=case when prev.window_start<=stamp-interval '1 hour' then stamp else prev.window_start end,
 sends=case when prev.window_start<=stamp-interval '1 hour' then 1 else prev.sends+1 end
 where prev.issued<=stamp-interval '90 seconds' and (prev.sends<5 or prev.window_start<=stamp-interval '1 hour');
 if not found then raise exception 'Please wait before requesting another code.';end if;
 return dest;
end $$;

create or replace function private.doc_capture() returns trigger language plpgsql security definer set search_path='' as $$
declare cid uuid; actor uuid; label text; info jsonb:='{}';
begin
 if auth.uid() is not null then actor:=public.current_hris_user_id(); end if;
 if tg_table_name='doc_batches' then
  for cid in select id from private.doc_copies where batch=new.id order by id loop
   perform private.doc_log(cid,'Batch archived',actor);
  end loop;return new;
 elsif tg_table_name='doc_copies' then
  cid:=new.id;
  if tg_op='INSERT' then label:='Copy prepared';
  elsif new.retired is distinct from old.retired then label:='Copy retired';
  elsif new.reviewed_at is distinct from old.reviewed_at then label:='Independent review recorded';
  else return new;end if;
 elsif tg_table_name='doc_service' then
  cid:=new.copy_id;label:='Service recorded';info:=jsonb_build_object('attempt',new.id,'outcome',new.outcome);
 elsif tg_table_name='doc_releases' then
  cid:=new.copy_id;
  if tg_op='INSERT' then label:='Private copy released';
  elsif new.acknowledged is distinct from old.acknowledged then label:='Receipt confirmed';
  elsif new.opened is distinct from old.opened then label:='Private copy opened';
  else return new;end if;
 elsif tg_table_name='doc_sign_requests' then
  cid:=new.copy_id;label:=case when new.final_pdf is not null then 'Final PDF archived' when new.mode='view' then 'Private copy · '||new.state
   when not new.otp_required then 'Receipt · '||new.state else 'Signature request · '||new.state end;
  info:=jsonb_build_object('request',new.id,'mode',new.mode,'otp_required',new.otp_required);
 elsif tg_table_name in ('doc_sign_steps','doc_sign_notes') then
  select copy_id into cid from private.doc_sign_requests where id=new.request;
  if tg_table_name='doc_sign_notes' then label:='Signing · '||new.kind;info:=jsonb_build_object('entry',new.seq);
  else
   if tg_op='INSERT' then label:='Recipient assigned';
   elsif new.acknowledged is distinct from old.acknowledged then label:='Receipt confirmed in HRIS';
   elsif new.signed is distinct from old.signed then label:='Signed with email verification';
   elsif new.viewed is distinct from old.viewed then label:='Document viewed';
   else return new;end if;
   info:=jsonb_build_object('step',new.position,'signer',new.person);
  end if;
 elsif tg_table_name='jobs' then
  select copy_id into cid from private.doc_releases where job=new.id;
  if cid is null then return new;end if;
  label:='Telegram · '||new.state;info:=jsonb_build_object('attempt',new.attempts);
 end if;
 perform private.doc_log(cid,label,actor,info);
 return new;
end $$;

create or replace view private.doc_case_index as
 select c.id,c.person,c.employee_no as number,c.employee_name as name,c.employer_name as employer,b.title,
 b.owner_id,b.reviewer,b.archived,c.created,c.retired,ss.outcome,l.released,l.opened,l.acknowledged,
 r.state,r.mode,r.activated,r.final_pdf is not null as final_ready,step.signer,step.position,
 case when c.retired is not null then 'Retired' when r.mode='receipt' and not r.otp_required and r.state='Complete' then 'Receipt confirmed'
 when r.state='Signing' and not r.otp_required then 'Awaiting receipt' when r.state is not null then r.state
 when l.acknowledged is not null then 'Receipt confirmed' when l.released is not null then 'Released'
 when ss.outcome is not null then 'Paper · '||ss.outcome when c.reviewed_at is not null then 'Reviewed' else 'Draft' end status,
 case when b.archived or c.retired is not null then null
 when r.state='Signing' and r.activated is not null and step.person is not null and exists(select from public.hris_users h
  where h.id=step.person and h.auth_user_id=step.identity_id and h.status='Active' and not coalesce(h.is_duplicate,false)
   and coalesce(h.registration_status,'Approved')='Approved')
 and (not r.otp_required or private.signing_email(step.person,step.identity_id) is not null)
 and exists(select from private.doc_checks dc where dc.id=c.id and dc.status='Reviewed' and dc.rev=r.roster_rev)
 then case when not r.otp_required then 'Receipt requested' when step.position=1 then 'Signature requested' else 'Countersignature requested' end
 when b.mode='receipt' and not b.otp_required and ss.outcome='unsigned' and l.released is not null and l.acknowledged is null then 'Receipt requested' end reminder
 from private.doc_copies c join private.doc_batches b on b.id=c.batch
 left join lateral(select outcome from private.doc_service where copy_id=c.id order by seq desc limit 1) ss on true
 left join private.doc_releases l on l.copy_id=c.id
 left join private.doc_sign_requests r on r.copy_id=c.id and r.state<>'Cancelled'
 left join lateral(select * from private.doc_sign_steps where request=r.id and signed is null and acknowledged is null and r.mode<>'view' order by position limit 1) step on true;

create or replace function public.document_evidence(action text,args jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=public.current_hris_user_id(); cid uuid:=(args->>'copy')::uuid; subject_id uuid:=(args->>'person')::uuid;
 item private.doc_case_index; valid boolean; result jsonb; data bytea;
begin
 if me is null or public.file_review_access() is not true or not exists(select from private.doc_staff where id=me and auth_user_id=auth.uid()) then raise insufficient_privilege;end if;
 if action in ('index','file') then
  if action='file' and (subject_id is null or subject_id=me or not exists(select from private.file_review_roster where emp=subject_id)) then raise insufficient_privilege;end if;
  return (select coalesce(jsonb_agg((to_jsonb(i)-array['owner_id','reviewer']) order by created desc),'[]') from private.doc_case_index i
   where me in (owner_id,reviewer) and person<>me and (action='index' or (person=subject_id and retired is null and
    (outcome is not null or released is not null or state in ('Complete','Declined','Available')))));
 end if;
 perform pg_advisory_xact_lock(hashtextextended(cid::text,1543));
 select * into item from private.doc_case_index where id=cid and me in(owner_id,reviewer) and person<>me;
 if not found then raise insufficient_privilege;end if;
 valid:=private.doc_integrity(cid) is true;
 if action='part' and valid then
  if args->>'key'='original' then select coalesce(pdf,convert_to(body,'UTF8')) into data from private.doc_copies where id=cid;
  elsif args->>'key'='signed' then select final_pdf into data from private.doc_sign_requests where copy_id=cid and state='Complete';
  elsif args->>'key'='scan' then select scan into data from private.doc_service where copy_id=cid and id=(args->>'attempt')::uuid;
  end if;
  if data is null then raise insufficient_privilege;end if;
  return to_jsonb(encode(data,'base64'));
 end if;
 if action='export' then
  if item.state='Complete' and not item.final_ready then raise exception 'Generate the final PDF first.';end if;
  if not valid then raise exception 'Evidence verification failed. Export blocked.';end if;
  perform private.doc_log(cid,'Evidence export requested',me);
 elsif action<>'history' then raise insufficient_privilege;end if;
 select jsonb_build_object('valid',valid,'snapshot',private.doc_snapshot(cid)::text,'events',
  coalesce((select jsonb_agg(jsonb_build_object('payload',e.payload,'digest',e.digest,'actor',h.full_name) order by e.seq)
   from private.doc_events e left join public.hris_users h on h.id=(e.payload::jsonb->>'actor')::uuid where e.copy_id=cid),'[]'),
  'exitAccess',exists(select from private.doc_exit_permits x join offboarding_access.grants g
   on g.checklist_id=x.checklist_id and g.token_hash=x.token_hash where x.copy_id=cid and g.employee_id=item.person and x.revoked is null
    and x.expires>now() and g.revoked_at is null and g.expires_at>now())) into result;
 return result;
end $$;
